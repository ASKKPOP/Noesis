"""
brain/src/noesis_brain/wire/client.py

Phase 38 WIRE-01 — Brain → Grid HTTPS REST client.
Phase 38 WIRE-03 — Queue-on-error + batch replay (Plan 38-03 extends Plan 38-02).

GridWireClient wraps httpx.AsyncClient to POST BrainAction batches to
POST /api/v1/brain/actions with a short-lived EdDSA bearer token.

TLS is enforced at construction time via validate_grid_url(): Brain refuses
to start when GRID_URL is http:// (Pitfall 5 from RESEARCH.md — validation
fires at config-load, not at first connection attempt).

Offline resilience (WIRE-03):
  - On transport error or status >= 500: each action is individually enqueued
    in the SQLite WireQueue with its derived idempotency key.
  - On any successful delivery: _maybe_replay() drains the queue via
    POST /api/v1/brain/events/batch, deleting acked rows.
  - A replay lock (asyncio.Lock) prevents concurrent drain attempts.
  - 4xx responses are NOT silently queued — they indicate an auth or logic
    error that queuing will not fix.
"""

from __future__ import annotations

import asyncio
import json
import logging
import re
from collections.abc import Callable
from typing import Any, Optional, TYPE_CHECKING
from urllib.parse import urlparse, quote

import httpx

if TYPE_CHECKING:
    from noesis_brain.stage0_release import GridReleaseProof, ReleaseIdentity

from noesis_brain import stage0_gate
from noesis_brain.rpc.types import ActionType
from noesis_brain.governance.state import GovernanceState, RevealReservation, proposal_statuses, valid_reveal_ballot
from noesis_brain.tools.stage0_dispatch import IndependentPermit, Request

from .token_manager import TokenManager
from .queue import WireQueue, QueuedEvent

__all__ = [
    "GridWireClient",
    "validate_grid_url",
    "CIVIC_LAND_ROUTES",
    "civic_land_route",
    "ECONOMIC_ROUTES",
    "economic_route",
    "_encode_path_segment",
]

log = logging.getLogger(__name__)

# wss:// is reserved for Plan 38-04 (WSS subscriber).
ALLOWED_SCHEMES = {"https", "wss"}

# A parcel address as the Grid mints it (e.g. "genesis:residential:0007"). It is
# substituted into a URL path, so anything else is refused before a request is made.
_PARCEL_ID_RE = re.compile(r"[A-Za-z0-9:_-]{1,128}")
# A Grid refusal code as the routes define them ("insufficient_funds"). The code is
# remembered by the Nous and shown to it again, so free text from a response body
# (a raw exception message, say) is never passed on — the HTTP status stands in.
_ERROR_CODE_RE = re.compile(r"[a-z0-9_]{1,48}")
# Keys of a civic-land Action that are the Brain's own record, not part of the request body.
_CIVIC_LAND_NON_BODY_KEYS = frozenset({"parcel", "zone", "max_price"})

# ──────────────────────────────────────────────────────────────────────────
# Phase 58 Wave 4 — D-58-10 / R-58-10: civic-land verb → Grid route map.
#
# Civic-land Actions are sent DIRECTLY to their civic-parcels route by
# GridWireClient.post_civic_land_action. They do NOT travel in the
# POST /api/v1/brain/actions batch: the Grid's batch intake
# (NousRunner.executeActions) has no case for them and drops them while still
# answering 200. This table is the Brain-side source of truth for the routes —
# it is asserted by test_civic_land_verbs.py and mirrors
# grid/src/api/routes/civic-parcels.ts.
#
# Per-parcel verbs use the "{id}" placeholder, filled from the action's
# parcel id at dispatch time. list_parcels is the only GET (the public feed).
# ──────────────────────────────────────────────────────────────────────────
CIVIC_LAND_ROUTES: dict[ActionType, tuple[str, str]] = {
    ActionType.LIST_PARCELS: ("GET", "/api/v1/civic/parcels"),
    ActionType.BUY_PARCEL: ("POST", "/api/v1/civic/parcels/{id}/purchase"),
    ActionType.BUILD: ("POST", "/api/v1/civic/parcels/{id}/build"),
    ActionType.VISIT: ("POST", "/api/v1/civic/parcels/{id}/join"),
    ActionType.LEAVE: ("POST", "/api/v1/civic/parcels/{id}/leave"),
    ActionType.SET_ENTRY_POLICY: ("POST", "/api/v1/civic/parcels/{id}/entry-policy"),
    # Phase 59 Wave 5 — D-59-10 / R-59-10: HOUSE-2 interior verbs (capabilities).
    ActionType.EXTEND_INTERIOR: ("POST", "/api/v1/civic/parcels/{id}/interior/extend"),
    ActionType.VIEW_INTERIOR: ("GET", "/api/v1/civic/parcels/{id}/interior"),
    # Phase 60 Wave 6 — D-60-13 / R-60-13: HOUSE-3 commerce / role / co-work /
    # place verbs (capabilities). Each maps to its Wave-4 civic-parcels route.
    # The board verbs (post/claim/complete) all hang off the parcel that owns
    # the co-work board, so they carry the "{id}" placeholder like every other
    # per-parcel verb; the dispatcher fills it from the action's parcel id.
    ActionType.GRANT_ROLE: ("POST", "/api/v1/civic/parcels/{id}/roles"),
    ActionType.REVOKE_ROLE: ("POST", "/api/v1/civic/parcels/{id}/roles/revoke"),
    ActionType.INVITE: ("POST", "/api/v1/civic/parcels/{id}/invite"),
    ActionType.BIND_SHOP: ("POST", "/api/v1/civic/parcels/{id}/bind-shop"),
    ActionType.NAME_PLACE: ("POST", "/api/v1/civic/parcels/{id}/name"),
    ActionType.POST_TASK: ("POST", "/api/v1/civic/parcels/{id}/board/post"),
    ActionType.CLAIM_TASK: ("POST", "/api/v1/civic/parcels/{id}/board/claim"),
    ActionType.COMPLETE_TASK: ("POST", "/api/v1/civic/parcels/{id}/board/complete"),
    # Phase 61 Wave 4 — D-61-09 / R-61-09: HOUSE-4 skill-construction verbs
    # (capabilities). build_from_blueprint maps to the Wave-3 build executor
    # route; co_build reuses the Phase 60 co-work board (a co-build sub-task is
    # a board task — claim it here, then complete via complete_task). The
    # build executor itself emits the single skill.blueprint_executed event.
    #
    # learn_blueprint and teach_here are NOT in this table on purpose: a
    # blueprint diffuses via the EXISTING Phase 18 skill machinery (the
    # skill_taught / skill_learn dispatch), and teach_here only adds the
    # location (parcel) selector to that same teach dispatch — ZERO new
    # diffusion route (D-61-04). They travel in the normal actions batch like
    # skill_taught, not as a civic-parcels REST route.
    ActionType.BUILD_FROM_BLUEPRINT: (
        "POST",
        "/api/v1/civic/parcels/{id}/build-from-blueprint",
    ),
    ActionType.CO_BUILD: ("POST", "/api/v1/civic/parcels/{id}/board/claim"),
}


def civic_land_route(
    action_type: ActionType, parcel_id: Optional[str] = None
) -> tuple[str, str]:
    """Resolve a civic-land verb to its ``(method, path)`` Grid route.

    Per-parcel verbs (everything except ``list_parcels``) require ``parcel_id``;
    omitting it raises ``ValueError`` rather than dispatching to a malformed
    "{id}" path. ``list_parcels`` ignores ``parcel_id`` (public feed).
    """
    if action_type not in CIVIC_LAND_ROUTES:
        raise ValueError(f"{action_type!r} is not a civic-land verb")
    method, template = CIVIC_LAND_ROUTES[action_type]
    if "{id}" in template:
        if not parcel_id:
            raise ValueError(
                f"{action_type.value} route requires a parcel_id"
            )
        if not isinstance(parcel_id, str) or not _PARCEL_ID_RE.fullmatch(parcel_id):
            raise ValueError(
                f"{action_type.value} route invalid parcel_id: {parcel_id!r}"
            )
        return method, template.replace("{id}", parcel_id)
    return method, template


# ──────────────────────────────────────────────────────────────────────────
# W3 — Economic verb → Grid route map.
#
# Economic Actions are dispatched DIRECTLY to the live Grid HTTP routes (NOT
# batched through /api/v1/brain/actions). This table is the Brain-side source
# of truth for the routing contract — it is asserted by test_economic_actions.py
# and mirrors the Grid routes built in this session.
#
# Path templates use named placeholders (e.g. "{due_id}") filled from the
# action's metadata at dispatch time via economic_route(). The remaining
# metadata keys become the JSON request body.
# ──────────────────────────────────────────────────────────────────────────
ECONOMIC_ROUTES: dict[ActionType, tuple[str, str]] = {
    ActionType.PAY_DUE: ("POST", "/api/v1/civic/dues/{due_id}/pay"),
    ActionType.PAY_IOU: ("POST", "/api/v1/civic/ious/{iou_id}/pay"),
    ActionType.BID_RFP: ("POST", "/api/v1/procurement/notices/{notice_id}/bids"),
    ActionType.TAKE_JOB: ("POST", "/api/v1/procurement/notices/{notice_id}/take"),
    ActionType.REQUEST_APPROVAL: ("POST", "/api/v1/civic/approvals"),
    ActionType.POST_CONVERSATION: ("POST", "/api/v1/civic/conversation/{partner_did}/messages"),
}


def _encode_path_segment(
    value: Any, label: str, *, allow_int: bool = False
) -> str:
    """Validate and percent-encode a single URL path segment (P-WIREPATH-01, P-P2PPATH-01).

    Rejects non-strings (except non-bool integers when ``allow_int=True`` for
    numeric row IDs like ``due_id``), empty/whitespace strings, control
    characters, path/query/fragment/encoding delimiters ('/', '\\', '?', '#', '%'),
    and dot segments ('.' or '..') so untrusted IDs or DIDs can never traverse
    routes or inject query/fragment components into an authenticated Grid request.
    """
    if allow_int and isinstance(value, int) and not isinstance(value, bool):
        value = str(value)
    elif not isinstance(value, str):
        raise ValueError(f"{label} must be a non-empty string")
    if not value or any(ord(c) < 0x20 or ord(c) == 0x7F or c.isspace() for c in value):
        raise ValueError(
            f"{label} must not be empty, whitespace, or contain control characters"
        )
    if any(ch in value for ch in ("/", "\\", "?", "#", "%")):
        raise ValueError(f"{label} contains forbidden URL path characters: {value!r}")
    if value == "." or ".." in value:
        raise ValueError(f"{label} must not contain dot-segment traversal: {value!r}")
    return quote(value, safe=":")


def economic_route(
    action_type: ActionType, **metadata: Any
) -> tuple[str, str]:
    """Resolve an economic verb to its ``(method, resolved_path)`` Grid route.

    Substitutes named ``{param}`` placeholders in the path template from
    ``metadata`` after strict single-segment validation and encoding
    (P-WIREPATH-01). Raises ``ValueError`` when ``action_type`` is not an
    economic verb, when a required path parameter is absent from metadata, or
    when a parameter value fails path-segment validation.

    The caller is responsible for building the JSON body from the remaining
    (non-path) metadata keys.
    """
    if action_type not in ECONOMIC_ROUTES:
        raise ValueError(f"{action_type!r} is not an economic verb")
    method, template = ECONOMIC_ROUTES[action_type]
    # Substitute every {param} in the template from metadata.
    path_params = re.findall(r"\{(\w+)\}", template)
    for param in path_params:
        if param not in metadata or metadata[param] is None:
            raise ValueError(
                f"{action_type.value} route requires '{param}' in metadata"
            )
        encoded = _encode_path_segment(
            metadata[param], param, allow_int=not param.endswith("_did")
        )
        template = template.replace(f"{{{param}}}", encoded)
    return method, template


def validate_grid_url(url: str) -> None:
    """Raise ValueError if the URL scheme is not https:// or wss:// or carries credentials/query/fragment.

    Called at config-load time (before BrainApp construction) so that a
    misconfigured GRID_URL causes an immediate process exit rather than
    a silent failure on the first tick.

    Pitfall 5 (RESEARCH.md): validation MUST fire before the event loop
    starts — do not defer to first connection attempt.
    """
    if not isinstance(url, str) or not url or any(
        ord(c) < 0x20 or ord(c) == 0x7F or c.isspace() for c in url
    ):
        raise ValueError(f"GRID_URL must be a non-empty URL without whitespace: {url!r}")
    parsed = urlparse(url)
    if parsed.scheme not in ALLOWED_SCHEMES:
        raise ValueError(
            f"GRID_URL must use https:// or wss:// scheme, "
            f"got: {url!r} (scheme={parsed.scheme!r})"
        )
    if not parsed.netloc or not parsed.hostname:
        raise ValueError(f"GRID_URL must include a host, got: {url!r}")
    if (
        parsed.query
        or parsed.fragment
        or parsed.params
        or parsed.username is not None
        or parsed.password is not None
        or "?" in url
        or "#" in url
        or "@" in parsed.netloc
    ):
        raise ValueError(
            f"GRID_URL must not contain credentials, query, or fragment components: {url!r}"
        )


_WORK_ID_RE = re.compile(r"[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}")
_WORK_ROUTES = frozenset({"answer", "build", "test", "verify", "deploy", "notice"})


def _reveal_acknowledged(status: int, body: bytes) -> bool:
    """P-GOALACK-01: only success or an exact historical-reveal receipt acknowledges."""
    if 200 <= status < 300:
        return True
    if status != 409:
        return False
    try:
        # Preserve object pairs, including duplicates, and distinguish objects from arrays.
        # Decode UTF-8 explicitly rather than accepting JSON's automatic BOM/UTF-16 detection.
        pairs: object = json.loads(body.decode("utf-8"), object_pairs_hook=tuple)
        return pairs == (("error", "already_revealed"),)
    except (ValueError, RecursionError):
        return False


class GridWireClient:
    """Brain → Grid HTTPS REST client. Used when GRID_URL is set.

    Reuses a persistent httpx.AsyncClient (one per Brain process) rather than
    creating one per request.  Call aclose() on process shutdown to drain the
    client connection pool.

    Offline resilience (WIRE-03):
      If a WireQueue is supplied via the ``queue`` parameter, this client will
      enqueue every action that fails to deliver (transport error or 5xx) and
      will drain the queue on the first successful delivery via the batch replay
      endpoint POST /api/v1/brain/events/batch.
    """

    def __init__(
        self,
        *,
        grid_url: str,
        token_manager: TokenManager,
        brain_did: str,
        queue: Optional[WireQueue] = None,
        timeout_seconds: float = 10.0,
        replay_batch_size: int = 100,
    ) -> None:
        validate_grid_url(grid_url)
        self._base_url = re.sub(r"^wss://", "https://", grid_url.rstrip("/"))
        self._token_manager = token_manager
        self._h4_kem: Any = None
        self._h4_delivery_task: asyncio.Task[str] | None = None
        self._brain_did = brain_did
        self._queue = queue
        self._timeout = timeout_seconds
        self._replay_batch_size = replay_batch_size
        self._replay_lock = asyncio.Lock()  # prevents concurrent replays
        self._client: Optional[httpx.AsyncClient] = None
        self._independent_client: Optional[httpx.AsyncClient] = None

    async def _get_client(self) -> httpx.AsyncClient:
        """Return the shared AsyncClient, constructing it on first use."""
        if self._client is None:
            self._client = httpx.AsyncClient(timeout=self._timeout)
        return self._client

    async def _get_independent_client(self) -> httpx.AsyncClient:
        if self._independent_client is None:
            self._independent_client = httpx.AsyncClient(
                timeout=self._timeout, trust_env=False, follow_redirects=False,
            )
        return self._independent_client

    async def fetch_joined_grid_release_proof(
        self, joined_grid: str, expected: ReleaseIdentity, revision: int, envelope_sha256: str
    ) -> GridReleaseProof | None:
        """P-GRIDPROOF-02: challenge-bound no-redirect read at the currently joined HTTPS origin."""
        import secrets
        from noesis_brain.stage0_release import (
            GRID_PROOF_ROUTE, GRID_PROOF_MAX, parse_joined_grid_proof,
        )

        try:
            origin = urlparse(self._base_url)
            if (origin.scheme != "https" or not origin.hostname or origin.username is not None
                    or origin.password is not None or origin.path not in ("", "/")
                    or origin.query or origin.fragment):
                return None
            challenge = secrets.token_hex(32)
            client = await self._get_independent_client()
            async with client.stream(
                "GET", f"{self._base_url.rstrip('/')}{GRID_PROOF_ROUTE}",
                params={"challenge": challenge},
                headers={"Authorization": f"Bearer {self._token_manager.get_valid_token()}"},
                follow_redirects=False,
            ) as response:
                if response.status_code != 200:
                    return None
                body = bytearray()
                async for chunk in response.aiter_bytes():
                    if len(body) + len(chunk) > GRID_PROOF_MAX:
                        return None
                    body.extend(chunk)
            return parse_joined_grid_proof(
                bytes(body), self.civic_did, challenge, joined_grid, expected, revision,
                envelope_sha256,
            )
        except Exception:
            return None

    async def movement_comparison_read(
        self, action: str | None = None, target: str | None = None, key: str | None = None
    ) -> tuple[int, Any] | None:
        from noesis_brain.activity_movement_candidates import target_valid
        from noesis_brain.activity_grid_candidates import uuid
        from noesis_brain.governance.configured_duties import strict_json

        params = {"movement_cas": "1"}
        if key is not None and uuid(key) and action is None and target is None:
            params["receipt_operation_key"] = key
        elif (
            key is None
            and action is not None
            and target is not None
            and target_valid(action, target)
        ):
            params.update(action=action, target=target)
        else:
            return None
        try:
            client = await self._get_independent_client()
            response = await client.get(
                f"{self._base_url}/api/v1/grid/regions",
                params=params,
                headers={"Authorization": f"Bearer {self._token_manager.get_valid_token()}"},
            )
            return response.status_code, strict_json(response.content)
        except Exception:
            return None

    async def physics_comparison_read(self, key: str | None = None) -> tuple[int, Any] | None:
        from noesis_brain.activity_grid_candidates import uuid
        from noesis_brain.governance.configured_duties import strict_json

        params = {"comparison_cas": "1"}
        if key is not None:
            if not uuid(key):
                return None
            params["receipt_operation_key"] = key
        try:
            client = await self._get_independent_client()
            response = await client.get(
                f"{self._base_url}/api/v1/physics/environments",
                params=params,
                headers={"Authorization": f"Bearer {self._token_manager.get_valid_token()}"},
            )
            return response.status_code, strict_json(response.content)
        except Exception:
            return None

    async def ranked_comparison_write(self, request: Request, current: Callable[[], bool]) -> tuple[int, Any] | None:
        """Trusted one-use weighted operation, with the exact CAS body and reviewed route."""
        from noesis_brain.activity_grid_candidates import uuid, sha, valid_spec, spec_hash
        from noesis_brain.activity_movement_candidates import target_valid
        from noesis_brain.governance.configured_duties import strict_json
        from urllib.parse import quote
        try:
            body=request.body()
            if request.method!="POST" or request.query or not request.valid() or not isinstance(body,dict):
                return None
            if request.path=="/api/v1/physics/check":
                if (set(body)!={"comparison_cas_version","operation_key","env","spec","expected_environment_sha256","expected_spec_sha256"}
                    or type(body["comparison_cas_version"]) is not int or body["comparison_cas_version"]!=1 or not uuid(body["operation_key"])
                    or body["env"] not in ("Earth-orbit","Moon","Mars") or not valid_spec(body["spec"])
                    or not sha(body["expected_environment_sha256"]) or body["expected_spec_sha256"]!=spec_hash(body["spec"])):
                    return None
            else:
                if (set(body)!={"movement_cas_version","operation_key","action","target","expected_projection_sha256"}
                    or type(body["movement_cas_version"]) is not int or body["movement_cas_version"]!=1 or not uuid(body["operation_key"])
                    or not target_valid(body["action"],body["target"]) or not sha(body["expected_projection_sha256"])):
                    return None
                path="/api/v1/brain/actions" if body["action"]=="act_move" else f"/api/v1/civic/parcels/{quote(body['target'],safe='')}/{body['action'].removeprefix('parcel_')}"
                if request.path!=path:
                    return None
            client=await self._get_independent_client()
            if not current():
                return None
            response=await client.post(f"{self._base_url}{request.path}",json=body,
                headers={"Authorization":f"Bearer {self._token_manager.get_valid_token()}"})
            return response.status_code,strict_json(response.content)
        except Exception:
            return None

    async def _goal_sharing_call(self, method: str, path: str, body: dict[str, Any] | None, *, current_policy: Callable[[], bool] = lambda: True) -> tuple[int, Any] | None:
        """Trusted scoped Stage 3 transport; only the dedicated service or a public Work Card."""
        from noesis_brain.governance.configured_duties import strict_json
        from noesis_brain.goal_sharing import wire_request
        if not ((method == "POST" and path == "/api/v1/civic/goal-sharing" and wire_request(body,self.civic_did))
                or (method == "GET" and re.fullmatch(r"/api/v1/works/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}",path) and body is None)):
            return None
        if not current_policy():
            return None
        try:
            client = await self._get_independent_client()
            if not current_policy():
                return None
            headers = {"Authorization": f"Bearer {self._token_manager.get_valid_token()}"}
            if not current_policy():
                return None
            if method == "POST":
                response = await client.post(f"{self._base_url}{path}",json=body,headers=headers)
            else:
                response = await client.get(f"{self._base_url}{path}",headers=headers)
            if len(response.content)>256_000:
                return None
            return response.status_code, strict_json(response.content)
        except Exception:
            return None

    async def goal_sharing_inspect(self, grid_name: str, query: dict[str, Any]) -> Any:
        from noesis_brain.goal_sharing import inspect_query, inspect_projection
        if grid_name!="genesis" or not inspect_query(query,self.civic_did):
            return None
        result=await self._goal_sharing_call("POST","/api/v1/civic/goal-sharing",query)
        return result[1] if result and result[0]==200 and inspect_projection(query,result[1]) else None

    async def execute_goal_sharing(self, journal: Any, key: str, *, activated: bool = False) -> str:
        """No configured production caller supplies activation. No generic/raw model sender."""
        from noesis_brain.goal_sharing import execute
        if not activated or journal.scope != ("genesis",self._base_url,self.civic_did):
            return "inactive"
        return await execute(journal,key,self._goal_sharing_call,activated=True)

    async def revoke_stale_goal_sharing(self, journal: Any, key: str, *, activated: bool = False) -> str:
        from noesis_brain.goal_sharing import revoke_stale
        if not activated or journal.scope != ("genesis",self._base_url,self.civic_did):
            return "inactive"
        return await revoke_stale(journal,key,self._goal_sharing_call,activated=True)

    async def community_owner_review(self, community_id: str) -> tuple[Any, Any] | None:
        """Explicit owner read-only preview; no private goal fields and no model caller."""
        from noesis_brain.governance.configured_duties import strict_json
        if re.fullmatch(r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}", community_id) is None:
            return None
        try:
            client = await self._get_independent_client()
            headers = {"Authorization": f"Bearer {self._token_manager.get_valid_token()}"}
            directory = await client.get(f"{self._base_url}/api/v1/communities", headers=headers)
            quote = await client.get(f"{self._base_url}/api/v1/community/{community_id}/join-open", headers=headers)
            if directory.status_code != 200 or quote.status_code != 200 or len(directory.content) > 256_000 or len(quote.content) > 16_000:
                return None
            return strict_json(directory.content), strict_json(quote.content)
        except Exception:
            return None
    async def reconcile_publication_closure(
        self,
        profile: Any,
        grid_name: str,
        key: str,
        *,
        activated: bool = False,
        current_policy: Callable[[], bool] | None = None,
    ) -> str:
        """Dedicated authenticated status/withdrawal caller; never publishes."""
        from noesis_brain.publication_drafts import (
            reconcile_closure,
            closure_draft,
            _BINDING_FIELDS,
        )
        from noesis_brain.governance.configured_duties import strict_json

        current = current_policy or (lambda: activated)
        if not activated or not current():
            return "inactive"
        scope = (grid_name, self._base_url, self.civic_did)

        async def call(body: dict[str, Any]) -> tuple[int, Any] | None:
            if (
                not current()
                or body.get("action") not in {"status", "withdraw"}
                or body.get("sender") != self.civic_did
            ):
                return None
            try:
                client = await self._get_independent_client()
                if not current():
                    return None
                draft = closure_draft(profile, scope, key)
                if draft is None or draft["closure_state"] != "pending":
                    return None
                if body.get("action") == "withdraw":
                    expected = {k: draft[k] for k in _BINDING_FIELDS}
                    expected.update(action="withdraw", revision=1)
                else:
                    expected = {"action": "status", "sender": draft["sender"], "send_key": key}
                if body != expected:
                    return None
                response = await client.post(
                    f"{self._base_url}/api/v1/civic/community-publisher",
                    json=body,
                    headers={"Authorization": f"Bearer {self._token_manager.get_valid_token()}"},
                )
                if len(response.content) > 64_000:
                    return None
                return response.status_code, strict_json(response.content)
            except Exception:
                return None

        return await reconcile_closure(
            profile, scope, key, call, activated=True, current_policy=current
        )

    async def configured_community_tick(
        self, profile: Any, grid_name: str, rule: dict[str, Any],
        current_policy: Callable[[], bool], *, trusted_current: Callable[[], bool] | None = None,
    ) -> str:
        """Dedicated configured caller; trusted caller supplies current release and policy gate."""
        from noesis_brain.community_participation import (
            Journal, exact_transport_request, run_once, signed_community_readiness,
            scope_of, valid_rule,
        )
        from noesis_brain.governance.configured_duties import strict_json

        def active() -> bool:
            return (trusted_current() if trusted_current is not None else signed_community_readiness()) and current_policy()
        if not active():
            return "inactive"
        scope = (grid_name, self._base_url, self.civic_did)
        if not valid_rule(rule) or scope_of(rule) != scope:
            return "held"
        journal = Journal(profile, scope)
        used = False

        async def call(method: str, path: str, body: dict[str, Any] | None) -> tuple[int, Any] | None:
            nonlocal used
            if not active():
                return None
            attempt = journal.pending()
            if not exact_transport_request(rule, attempt, method, path, body):
                return None
            receipt_read = attempt and method == "GET" and "operation_key=" in path
            if not receipt_read:
                join = journal.allowed(rule, "join_enabled")
                read = journal.allowed(rule, "read_enabled")
                if not (join or read) or (method == "POST" and (not join or used)):
                    return None
                if ("/posts?" in path or path.startswith("/api/v1/works/")) and not read:
                    return None
            if method == "POST":
                used = True
            try:
                client = await self._get_independent_client()
                headers = {"Authorization": f"Bearer {self._token_manager.get_valid_token()}"}
                if not active():
                    return None
                if method == "POST" and not journal.allowed(rule,"join_enabled"):
                    return None
                if method == "GET" and not receipt_read and not (journal.allowed(rule,"read_enabled") or journal.allowed(rule,"join_enabled")):
                    return None
                if not active():
                    return None
                if method == "POST":
                    response = await client.post(f"{self._base_url}{path}", json=body, headers=headers)
                else:
                    response = await client.get(f"{self._base_url}{path}", headers=headers)
                if len(response.content) > 256_000:
                    return None
                return response.status_code, strict_json(response.content)
            except Exception:
                return None

        return await run_once(
            journal, rule, call, activated=True,
            current_policy=active,
        )

    async def configured_publication_tick(
        self,
        profile: Any,
        grid_name: str,
        key: str,
        current_policy: Callable[[], bool],
        *,
        readiness: Callable[[], bool] | None = None,
    ) -> str:
        """Dedicated publisher transport under the trusted current readiness closure."""
        from noesis_brain.publication_drafts import (
            publish_once,
            publication_draft,
            signed_publication_readiness,
            _BINDING_FIELDS,
        )
        from noesis_brain.governance.configured_duties import strict_json

        active = readiness or signed_publication_readiness
        if not active() or not current_policy():
            return "inactive"
        scope = (grid_name, self._base_url, self.civic_did)
        used = False

        async def call(body: dict[str, Any]) -> tuple[int, Any] | None:
            nonlocal used
            if not active() or not current_policy():
                return None
            draft = publication_draft(profile, scope, key)
            if draft is None or body.get("sender") != self.civic_did:
                return None
            if body.get("action") == "publish":
                expected = {k: draft[k] for k in _BINDING_FIELDS}
                expected.update(action="publish", revision=1)
                if (
                    used
                    or body != expected
                    or draft["state"] != "draft"
                    or draft["send_state"] != "pending"
                ):
                    return None
                used = True
            elif body != {"action": "status", "sender": self.civic_did, "send_key": key}:
                return None
            try:
                client = await self._get_independent_client()
                if not active() or not current_policy():
                    return None
                current_draft = publication_draft(profile, scope, key)
                if current_draft is None or (
                    body.get("action") == "publish"
                    and (
                        current_draft["state"] != "draft"
                        or current_draft["send_state"] != "pending"
                        or any(current_draft[k] != draft[k] for k in _BINDING_FIELDS)
                    )
                ):
                    return None
                response = await client.post(
                    f"{self._base_url}/api/v1/civic/community-publisher",
                    json=body,
                    headers={"Authorization": f"Bearer {self._token_manager.get_valid_token()}"},
                )
                if len(response.content) > 64_000:
                    return None
                return response.status_code, strict_json(response.content)
            except Exception:
                return None

        return await publish_once(profile, scope, key, call, current_policy, readiness=active)

    async def configured_civic_read(self, kind: str, target: str | None = None) -> Any:
        """Caller-scoped, strict versioned snapshots; no queue or model-supplied route."""
        from noesis_brain.governance.configured_duties import strict_json
        paths = {
            "account": ("/api/v1/civic/account", {}),
            "credit": ("/api/v1/civic/credit", {}),
            "dues": ("/api/v1/civic/dues", {"obligation_cas": "1"}),
            "ious": ("/api/v1/civic/ious", {"obligation_cas": "1"}),
            "proposals": ("/api/v1/governance/proposals", {"commit_self": "1"}),
        }
        if kind == "iou_receipt":
            if not isinstance(target, str) or re.fullmatch(r"iou:[0-9]{1,12}", target) is None:
                return None
            paths[kind] = ("/api/v1/civic/ious", {"obligation_cas": "1", "receipt_iou_id": target})
        elif target is not None:
            return None
        if kind not in paths:
            return None
        try:
            token = self._token_manager.get_valid_token()
            headers = {"Authorization": f"Bearer {token}"}
            if kind == "proposals":
                headers["x-noesis-independent-ballot"] = "1"
            path, params = paths[kind]
            client = await self._get_independent_client()
            response = await client.get(f"{self._base_url}{path}", params=params, headers=headers)
            return strict_json(response.content) if response.status_code == 200 else None
        except Exception:
            return None

    async def configured_hearing_read(self, kind: str, key: str | None = None) -> tuple[int, Any] | None:
        from noesis_brain.configured_procurement import operation_key
        from noesis_brain.governance.configured_duties import strict_json
        if kind not in ("argument", "proposal") or key is not None and not operation_key(key):
            return None
        params = {"hearing_cas": kind}
        if key is not None:
            params["receipt_operation_key"] = key
        try:
            client = await self._get_independent_client()
            response = await client.get(f"{self._base_url}/api/v1/polis/bills", params=params,
                headers={"Authorization": f"Bearer {self._token_manager.get_valid_token()}"})
            return response.status_code, strict_json(response.content)
        except Exception:
            return None

    async def configured_deck_read(self, key: str | None = None) -> tuple[int, Any] | None:
        from noesis_brain.configured_procurement import operation_key
        from noesis_brain.governance.configured_duties import strict_json
        params = {"draft_cas": "1"}
        if key is not None:
            if not operation_key(key):
                return None
            params["receipt_operation_key"] = key
        try:
            client = await self._get_independent_client()
            token = self._token_manager.get_valid_token()
            response = await client.get(f"{self._base_url}/api/v1/polis/bills", params=params,
                                        headers={"Authorization": f"Bearer {token}"})
            return response.status_code, strict_json(response.content)
        except Exception:
            return None

    async def configured_polis_read(self, kind: str, target: str | None = None) -> tuple[int, Any] | None:
        from noesis_brain.configured_procurement import operation_key
        from noesis_brain.governance.configured_duties import strict_json
        path = "/api/v1/polis/bills"
        params = {"polis_cas": "1"}
        if kind == "bill" and target is not None and operation_key(target):
            path += "/" + quote(target, safe="")
        elif kind == "receipt" and target is not None and operation_key(target):
            params["receipt_operation_key"] = target
        elif kind != "bills" or target is not None:
            return None
        try:
            client = await self._get_independent_client()
            token = self._token_manager.get_valid_token()
            response = await client.get(f"{self._base_url}{path}", params=params,
                                        headers={"Authorization": f"Bearer {token}"})
            return response.status_code, strict_json(response.content)
        except Exception:
            return None

    async def configured_police_read(self, key: str | None = None) -> tuple[int, Any] | None:
        from noesis_brain.configured_police import operation_key
        from noesis_brain.governance.configured_duties import strict_json
        if key is not None and not operation_key(key):
            return None
        params = {"police_cas": "1"}
        if key is not None:
            params["receipt_operation_key"] = key
        try:
            client = await self._get_independent_client()
            token = self._token_manager.get_valid_token()
            response = await client.get(f"{self._base_url}/api/v1/police/officers", params=params,
                                        headers={"Authorization": f"Bearer {token}"})
            return response.status_code, strict_json(response.content)
        except Exception:
            return None

    async def configured_police_send(self, row: dict[str, Any], key: str, current: Callable[[], bool]) -> tuple[int, Any] | None:
        from noesis_brain.configured_police import candidate, operation_key, body
        from noesis_brain.governance.configured_duties import strict_json
        if not candidate(row) or not operation_key(key):
            return None
        action = row["action"]
        payload = body(row,key)
        if action == "police_investigate_dispute":
            path = "/api/v1/police/investigate"
            payload.update(source_type="marketplace_dispute", source_ref=row["target_id"])
            target = None
        else:
            target = row["target_id"]
            path = (f"/api/v1/police/complaint/{target}/investigate" if action == "police_investigate_complaint"
                    else f"/api/v1/police/charge/{target}/execute-sanction")
        try:
            request = Request.from_relay(("POST", path, [], payload))
            permit = IndependentPermit.issue("police", action, target, request)
            if permit is None or not current():
                return None
            client = await self._get_independent_client()
            token = self._token_manager.get_valid_token()
            async def send(approved: Request) -> httpx.Response:
                return await client.post(f"{self._base_url}{approved.path}", json=approved.body(), headers={"Authorization": f"Bearer {token}"})
            response = await permit.send(request,current,send)
            try:
                return response.status_code, strict_json(response.content)
            except (ValueError, UnicodeError, RecursionError):
                return response.status_code, None
        except Exception:
            return None

    async def configured_evidence_read(
        self,
        action: str,
        key: str | None = None,
        target: str | None = None,
        selected: dict[str, Any] | None = None,
    ) -> tuple[int, Any] | None:
        from noesis_brain.configured_civic_evidence import ACTIONS, TARGETS, selection
        from noesis_brain.configured_police import operation_key, uuid_id
        from noesis_brain.governance.configured_duties import strict_json

        if action not in ACTIONS:
            return None
        index = ACTIONS.index(action)
        path = (
            "/api/v1/police/complaints",
            "/api/v1/police/officers",
            "/api/v1/court/duties",
            "/api/v1/police/officers",
        )[index]
        params = {"civic_cas": "1"}
        if index in (1, 3):
            params["action"] = action
        if key is not None:
            if not operation_key(key) or target is not None or selected is not None:
                return None
            params["receipt_operation_key"] = key
        elif not index:
            if not selection(selected) or target is not None:
                return None
            path = "/api/v1/police/complaint"
        elif target is not None:
            if not uuid_id(target) or selected is not None:
                return None
            params[TARGETS[index]] = target
        try:
            client = await self._get_independent_client()
            token = self._token_manager.get_valid_token()
            if not index and key is None:
                response = await client.post(f"{self._base_url}{path}",json={"civic_preview_version":1,"selection":selected},headers={"Authorization":f"Bearer {token}"})
            else:
                response = await client.get(f"{self._base_url}{path}",params=params,headers={"Authorization":f"Bearer {token}"})
            return response.status_code, strict_json(response.content)
        except Exception:
            return None

    async def configured_evidence_send(
        self, job: dict[str, Any], current: Callable[[], bool]
    ) -> tuple[int, Any] | None:
        from noesis_brain.configured_civic_evidence import ACTIONS, selection
        from noesis_brain.configured_police import operation_key, uuid_id
        from noesis_brain.governance.configured_duties import strict_json

        action, target, key = job["action"], job["target"], job["key"]
        if action not in ACTIONS or not uuid_id(target) or not operation_key(key):
            return None
        body = {
            "civic_cas_version": 1,
            "operation_key": key,
            "expected_source_sha256": job["hash"],
        }
        index = ACTIONS.index(action)
        route = (
            "/api/v1/police/complaint",
            "/api/v1/police/charge",
            f"/api/v1/court/{target}/vote",
            f"/api/v1/police/charge/{target}/execute-sanction",
        )[index]
        if index == 0:
            if not selection(job["grant"]["selection"]):
                return None
            body["selection"] = job["grant"]["selection"]
        elif index == 1:
            body["investigation_id"] = target
        elif index == 2:
            body["vote"] = job["choice"]
        try:
            request = Request.from_relay(("POST", route, [], body))
            permit = IndependentPermit.issue(
                "court" if index == 2 else "police",
                action,
                target if index >= 2 else None,
                request,
            )
            if permit is None or not current():
                return None
            client = await self._get_independent_client()
            token = self._token_manager.get_valid_token()

            async def send(approved: Request) -> httpx.Response:
                return await client.post(
                    f"{self._base_url}{approved.path}",
                    json=approved.body(),
                    headers={"Authorization": f"Bearer {token}"},
                )

            response = await permit.send(request, current, send)
            try:
                return response.status_code, strict_json(response.content)
            except (ValueError, UnicodeError, RecursionError):
                return response.status_code, None
        except Exception:
            return None

    async def configured_appeal_read(
        self, kind: str = "scope", target: str | None = None
    ) -> tuple[int, Any] | None:
        from noesis_brain.configured_procurement import operation_key
        from noesis_brain.governance.configured_duties import strict_json

        params = {"appeal_cas": "1"}
        if kind == "receipt" and target is not None and operation_key(target):
            params["receipt_operation_key"] = target
        elif kind == "scope" and target is not None and operation_key(target):
            params["sanction_id"] = target
        elif kind != "scope" or target is not None:
            return None
        try:
            client = await self._get_independent_client()
            token = self._token_manager.get_valid_token()
            response = await client.get(
                f"{self._base_url}/api/v1/gov/appeal",
                params=params,
                headers={"Authorization": f"Bearer {token}"},
            )
            return response.status_code, strict_json(response.content)
        except Exception:
            return None

    async def configured_appeal_send(
        self, grant: dict[str, Any], current: Callable[[], bool]
    ) -> tuple[int, Any] | None:
        from noesis_brain.configured_appeal import valid_grant, body
        from noesis_brain.governance.configured_duties import strict_json

        if not valid_grant(grant):
            return None
        try:
            request = Request.from_relay(("POST", "/api/v1/gov/appeal", [], body(grant)))
            permit = IndependentPermit.issue("polis", "appeal_sanction", None, request)
            if permit is None or not current():
                return None
            client = await self._get_independent_client()
            token = self._token_manager.get_valid_token()

            async def send(approved: Request) -> httpx.Response:
                return await client.post(
                    f"{self._base_url}{approved.path}",
                    json=approved.body(),
                    headers={"Authorization": f"Bearer {token}"},
                )

            response = await permit.send(request, current, send)
            try:
                return response.status_code, strict_json(response.content)
            except (ValueError, UnicodeError, RecursionError):
                return response.status_code, None
        except Exception:
            return None

    async def configured_market_read(
        self, kind: str = "scope", target: str | None = None
    ) -> tuple[int, Any] | None:
        from noesis_brain.configured_procurement import operation_key
        from noesis_brain.governance.configured_duties import strict_json

        params = {"market_cas": "1"}
        if kind == "receipt" and target is not None and operation_key(target):
            params["receipt_operation_key"] = target
        elif kind == "scope" and target is not None and operation_key(target):
            params["listing_id"] = target
        elif kind != "scope" or target is not None:
            return None
        try:
            client = await self._get_independent_client()
            token = self._token_manager.get_valid_token()
            response = await client.get(
                f"{self._base_url}/api/v1/market/settlement/mine",
                params=params,
                headers={"Authorization": f"Bearer {token}"},
            )
            return response.status_code, strict_json(response.content)
        except Exception:
            return None

    async def configured_market_send(
        self, grant: dict[str, Any], current: Callable[[], bool]
    ) -> tuple[int, Any] | None:
        from noesis_brain.configured_market import ACTIONS, valid_grant, body
        from noesis_brain.governance.configured_duties import strict_json

        if not valid_grant(grant):
            return None
        try:
            action = ACTIONS[grant["declaration"]]
            listing = grant["listing_id"]
            suffix = "confirm-settlement" if action == "market_confirm_settlement" else "dispute"
            request = Request.from_relay(("POST", f"/api/v1/market/listing/{listing}/{suffix}", [], body(grant)))
            permit = IndependentPermit.issue("market", action, listing, request)
            if permit is None or not current():
                return None
            client = await self._get_independent_client()
            token = self._token_manager.get_valid_token()

            async def send(approved: Request) -> httpx.Response:
                return await client.post(
                    f"{self._base_url}{approved.path}",
                    json=approved.body(),
                    headers={"Authorization": f"Bearer {token}"},
                )

            response = await permit.send(request, current, send)
            try:
                return response.status_code, strict_json(response.content)
            except (ValueError, UnicodeError, RecursionError):
                return response.status_code, None
        except Exception:
            return None

    async def configured_procurement_read(self, kind: str, target: str | None = None) -> tuple[int, Any] | None:
        """Authenticated versioned procurement projections and immutable receipts."""
        from noesis_brain.configured_procurement import operation_key
        from noesis_brain.governance.configured_duties import strict_json
        params = {"procurement_cas": "1"}
        if kind == "notice" and target is not None and operation_key(target):
            path = f"/api/v1/procurement/notices/{quote(target, safe='')}"
        elif kind == "contracts" and target is None:
            path = "/api/v1/procurement/contracts/mine"
        elif kind == "receipt" and target is not None and operation_key(target):
            path = "/api/v1/procurement/contracts/mine"
            params["receipt_operation_key"] = target
        else:
            return None
        try:
            client = await self._get_independent_client()
            token = self._token_manager.get_valid_token()
            response = await client.get(f"{self._base_url}{path}", params=params,
                                        headers={"Authorization": f"Bearer {token}"})
            return response.status_code, strict_json(response.content)
        except Exception:
            return None

    async def configured_procurement_send(self, grant: dict[str, Any], current: Callable[[], bool]) -> tuple[int, Any] | None:
        """Project one typed independent owner/derived grant; never use the relay queue."""
        from noesis_brain.configured_procurement import valid_grant, body
        if not valid_grant(grant, derived=True):
            return None
        return await self.configured_civic_send("procurement_" + grant["action"], grant["target_id"], body(grant), current)

    async def configured_work_read(self, kind: str, target: str | None = None) -> tuple[int, Any] | None:
        from noesis_brain.configured_work import key
        from noesis_brain.governance.configured_duties import strict_json
        params: dict[str, str] = {"work_cas": "1"}
        if kind == "detail" and target is not None and key(target):
            path = f"/api/v1/works/{target}"
        elif kind == "list" and target in ("owner", "builder", "verify") and target is not None:
            path = "/api/v1/works"
            params.update(role=target, limit="200")
        elif kind == "receipt" and target is not None and key(target):
            path = "/api/v1/works"
            params["receipt_operation_key"] = target
        elif kind == "clock" and target is None:
            path, params = "/api/v1/grid/clock", {}
        else:
            return None
        try:
            client = await self._get_independent_client()
            token = self._token_manager.get_valid_token()
            response = await client.get(f"{self._base_url}{path}", params=params,
                                        headers={"Authorization": f"Bearer {token}"})
            return response.status_code, strict_json(response.content)
        except Exception:
            return None

    async def configured_work_public_read(self, kind: str, parcel_id: str | None = None) -> tuple[Any, str] | None:
        """Exact public Grid evidence, with no credentials, cookies, proxy or redirect."""
        import hashlib
        from noesis_brain.configured_work_evidence import PACKET
        from noesis_brain.governance.configured_duties import strict_json
        if kind == "packet" and parcel_id is None:
            path = PACKET
        elif kind == "parcels" and parcel_id is None:
            path = "/api/v1/civic/parcels"
        elif kind in ("parcel", "interior") and parcel_id and _PARCEL_ID_RE.fullmatch(parcel_id):
            path = f"/api/v1/civic/parcels/{parcel_id}" + ("/interior" if kind == "interior" else "")
        else:
            return None
        try:
            base = urlparse(self._base_url)
            # Use the exact joined origin, without its URL path or user input.
            url = f"{base.scheme}://{base.netloc}{path}"
            client = await self._get_independent_client()
            # Sending an explicit request avoids merging the client's cookie jar.
            response = await client.send(httpx.Request("GET", url), auth=None, follow_redirects=False)
            if response.status_code != 200:
                return None
            return strict_json(response.content), hashlib.sha256(response.content).hexdigest()
        except Exception:
            return None

    async def configured_work_send(self, grant: dict[str, Any], automatic: bool,
                                   current: Callable[[], bool]) -> tuple[int, Any] | None:
        """Only a typed, already authorized Work projection can enter this path."""
        from noesis_brain.configured_work import ROUTES, request, valid_grant
        from noesis_brain.governance.configured_duties import strict_json
        if not valid_grant(grant, automatic=automatic):
            return None
        action = grant["action"]
        target = grant["work_id"]
        path = "/api/v1/works" if action == "create" else f"/api/v1/works/{target}/{ROUTES[action]}"
        try:
            exact = Request.from_relay(("POST", path, [], request(grant)))
            permit = IndependentPermit.issue("work", "work_" + action, target, exact)
            if permit is None or not current():
                return None
            client = await self._get_independent_client()
            token = self._token_manager.get_valid_token()

            async def send(approved: Request) -> httpx.Response:
                return await client.post(f"{self._base_url}{approved.path}", json=approved.body(),
                                         headers={"Authorization": f"Bearer {token}"})
            response = await permit.send(exact, current, send)
            try:
                return response.status_code, strict_json(response.content)
            except (ValueError, UnicodeError, RecursionError):
                return response.status_code, None
        except Exception:
            return None

    async def configured_bond_read(self, target: str | None = None) -> tuple[int, Any] | None:
        from noesis_brain.configured_bond_refund import request_id
        from noesis_brain.governance.configured_duties import strict_json
        params = {"bond_cas": "1"}
        if target is not None:
            if not request_id(target):
                return None
            params["receipt_request_id"] = target
        try:
            client = await self._get_independent_client()
            token = self._token_manager.get_valid_token()
            response = await client.get(f"{self._base_url}/api/v1/registry/type-b/sponsor/mine",
                                        params=params, headers={"Authorization": f"Bearer {token}"})
            return response.status_code, strict_json(response.content)
        except Exception:
            return None

    async def configured_finalization_read(self, target: str | None = None) -> tuple[int, Any] | None:
        from noesis_brain.configured_procurement import operation_key
        from noesis_brain.governance.configured_duties import strict_json
        params = {"finalization_cas": "1"}
        if target is not None:
            if not operation_key(target):
                return None
            params["receipt_operation_key"] = target
        try:
            client = await self._get_independent_client()
            token = self._token_manager.get_valid_token()
            response = await client.get(f"{self._base_url}/api/v1/registry/type-b/sponsor/finalization",
                                        params=params, headers={"Authorization": f"Bearer {token}"})
            return response.status_code, strict_json(response.content)
        except Exception:
            return None

    async def configured_curation_read(self, kind: str, target: str | None = None) -> tuple[int, Any] | None:
        from noesis_brain.configured_curation import key
        from noesis_brain.governance.configured_duties import strict_json
        params = {"curation_cas": "1"}
        path = "/api/v1/library/curators"
        if kind == "entry" and target is not None and key(target):
            path = f"/api/v1/library/entries/{target}"
        elif kind == "receipt" and target is not None and key(target):
            params["receipt_operation_key"] = target
        elif kind != "term" or target is not None:
            return None
        try:
            client = await self._get_independent_client()
            token = self._token_manager.get_valid_token()
            response = await client.get(f"{self._base_url}{path}", params=params, headers={"Authorization": f"Bearer {token}"})
            return response.status_code, strict_json(response.content)
        except Exception:
            return None

    async def configured_civic_send(
        self, operation: str, target: str | None, body: dict[str, Any],
        current: Callable[[], bool],
    ) -> tuple[int, Any] | None:
        """One exact reviewed independent request. Refusals and uncertain responses never queue."""
        from noesis_brain.governance.configured_duties import strict_json
        templates = {
            "registry_type_b_bond_refund": ("registry", "/api/v1/registry/type-b/{}/bond-refund"),
            "registry_type_b_finalize": ("registry", "/api/v1/registry/type-b/sponsor/{}/finalize"),
            "library_curate": ("library", "/api/v1/library/curate/{}"),
            "dues_pay": ("obligations", "/api/v1/civic/dues/{}/pay"),
            "iou_pay": ("obligations", "/api/v1/civic/ious/{}/pay"),
            "governance_ballot_commit": ("governance", "/api/v1/governance/proposals/{}/ballots/commit"),
            "session_argument": ("polis", "/api/v1/gov/session/{}/argument"),
            "governance_propose": ("governance", "/api/v1/governance/proposals"),
            "bill_draft": ("polis", "/api/v1/gov/bill/draft"),
            "bill_cosponsor": ("polis", "/api/v1/gov/bill/{}/cosponsor"),
            "procurement_bid": ("procurement", "/api/v1/procurement/notices/{}/bids"),
            "procurement_take": ("procurement", "/api/v1/procurement/notices/{}/take"),
            "procurement_design": ("procurement", "/api/v1/procurement/contracts/{}/design"),
            "procurement_built": ("procurement", "/api/v1/procurement/contracts/{}/built"),
        }
        if operation not in templates:
            return None
        try:
            workflow, template = templates[operation]
            request = Request.from_relay(("POST", template.format(quote(target, safe="")) if target is not None else template, [], body))
            permit = IndependentPermit.issue(workflow, operation, target, request)
            if permit is None or not current():
                return None
            client = await self._get_independent_client()
            token = self._token_manager.get_valid_token()

            async def send(approved: Request) -> httpx.Response:
                return await client.post(f"{self._base_url}{approved.path}", json=approved.body(),
                                         headers={"Authorization": f"Bearer {token}"})

            response = await permit.send(request, current, send)
            try:
                return response.status_code, strict_json(response.content)
            except (ValueError, UnicodeError, RecursionError):
                # Preserve an actual malformed response as a refusal to retry
                # automatically; only a transport ambiguity may use the same key.
                return (response.status_code, None) if workflow in ("procurement", "polis") else None
        except Exception:
            return None

    async def aclose(self) -> None:
        """Close the underlying HTTP client and release connections."""
        if self._client is not None:
            await self._client.aclose()
            self._client = None
        if self._independent_client is not None:
            await self._independent_client.aclose()
            self._independent_client = None

    # ── Live delivery ──────────────────────────────────────────────────────────

    async def post_actions(
        self,
        actions: list[dict[str, Any]],
        tick: int,
    ) -> None:
        """Try online delivery; on failure enqueue each action.

        Success path: sends actions to /api/v1/brain/actions, then attempts to
        drain the WireQueue via the batch replay endpoint.

        Failure path (transport error OR status >= 500): enqueues every action
        individually with its derived idempotency key. Does NOT raise — caller
        continues normally. The events will be replayed on next success.

        4xx responses are logged loudly but NOT queued — they indicate a
        programmer or auth error that retrying will not fix.

        An act Stage 0 closes is dropped here: neither sent nor queued.
        """
        actions = stage0_gate.permitted(actions)
        if not actions:
            return
        try:
            resp = await self._do_post_actions(actions, tick)
            if 200 <= resp.status_code < 300:
                # Online success — also attempt to drain anything previously queued.
                await self._maybe_replay()
                return
            if resp.status_code >= 500:
                # Server-side transient — queue and continue.
                self._enqueue_all(actions, tick)
                return
            # 4xx is a programmer / auth error — log loudly, do NOT silently queue.
            log.error(
                "[Brain] grid_wire actions rejected: status=%d body=%s",
                resp.status_code,
                resp.text[:200],
            )
        except (httpx.RequestError, httpx.TimeoutException) as exc:
            log.warning("[Brain] grid_wire actions transport error, queueing: %s", exc)
            self._enqueue_all(actions, tick)

    async def _do_post_actions(
        self,
        actions: list[dict[str, Any]],
        tick: int,
    ) -> httpx.Response:
        """Inner method: POST to /api/v1/brain/actions. Returns raw response.

        Kept separate so tests can monkeypatch just this method without
        reimplementing the full retry/queue logic.
        """
        token = self._token_manager.get_valid_token()
        client = await self._get_client()
        return await client.post(
            f"{self._base_url}/api/v1/brain/actions",
            json={"tick": tick, "actions": actions},
            headers={
                "Authorization": f"Bearer {token}",
                "Content-Type": "application/json",
            },
        )

    # ── W3b economic sight + dispatch ──────────────────────────────────────────

    async def _econ_get(self, path: str, *, unique_keys: bool = False) -> Any:
        """GET a Grid economy endpoint with the Bearer token. Returns the parsed
        JSON on 2xx, else None. NEVER raises — economic sight must not crash a tick."""
        try:
            token = self._token_manager.get_valid_token()
            client = await self._get_client()
            resp = await client.get(
                f"{self._base_url}{path}",
                headers={"Authorization": f"Bearer {token}"},
            )
            if 200 <= resp.status_code < 300:
                if unique_keys:
                    def parse_object(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
                        value = dict(pairs)
                        if len(value) != len(pairs):
                            raise ValueError("duplicate JSON field")
                        return value
                    return json.loads(resp.content.decode("utf-8"), object_pairs_hook=parse_object)
                return resp.json()
            log.warning("[Brain] econ GET %s non-2xx: status=%s", path, resp.status_code)
        except Exception as exc:
            log.warning("[Brain] econ GET %s error: %s", path, exc)
        return None

    async def fetch_account(self) -> dict[str, Any]:
        """GET /api/v1/civic/account — the Nous's own wei balance. {} on any error."""
        data = await self._econ_get("/api/v1/civic/account")
        return data if isinstance(data, dict) else {}

    async def fetch_dues(self) -> list[dict[str, Any]]:
        """GET /api/v1/civic/dues — the Nous's own civic dues. [] on any error."""
        data = await self._econ_get("/api/v1/civic/dues")
        dues = data.get("dues") if isinstance(data, dict) else None
        return dues if isinstance(dues, list) else []

    async def fetch_open_rfps(self) -> list[dict[str, Any]]:
        """GET /api/v1/procurement/notices — open RFPs the Nous could bid on. [] on error."""
        data = await self._econ_get("/api/v1/procurement/notices")
        notices = data.get("notices") if isinstance(data, dict) else None
        return notices if isinstance(notices, list) else []

    async def fetch_my_contracts(self) -> list[dict[str, Any]] | None:
        """GET /api/v1/procurement/contracts/mine — the Nous's own contracts, its live job first.
        None when they could not be read, so a failed read is never taken for "no job" (P-ECON-08)."""
        data = await self._econ_get("/api/v1/procurement/contracts/mine")
        rows = data.get("contracts") if isinstance(data, dict) else None
        return [r for r in rows if isinstance(r, dict)] if isinstance(rows, list) else None

    async def fetch_open_proposals(self) -> list[dict[str, Any]]:
        """GET /api/v1/governance/proposals — the civic ballot sight (W-B2):
        open proposals a Nous can vote on (commit-reveal). [] on any error."""
        # The legacy social cycle applies its own offer logic. Only the reveal
        # cycle treats the list as an authoritative absence observation.
        data = await self._econ_get("/api/v1/governance/proposals")
        proposals = data.get("proposals") if isinstance(data, dict) else None
        return proposals if isinstance(proposals, list) else []

    async def fetch_proposal_list(self) -> list[dict[str, Any]] | None:
        """The same list, but None when it could not be read — for the reveal cycle,
        where "no such proposal" and "no answer" must not look alike."""
        data = await self._econ_get("/api/v1/governance/proposals", unique_keys=True)
        proposals = data.get("proposals") if isinstance(data, dict) else None
        return proposals if isinstance(proposals, list) and proposal_statuses(proposals) is not None else None

    async def reveal_ballot(self, state: GovernanceState, reservation: RevealReservation,
                            current: Callable[[], bool], *, restricted: bool = False) -> bool:
        """Reveal only the exact currently reserved committed ballot (P-GOALBOUND-01/02)."""
        try:
            if not current() or not state.current_reveal(reservation):
                return False
            ballot = reservation.ballot
            if not valid_reveal_ballot(ballot):
                return False
            pid = reservation.proposal_id
            path = f"/api/v1/governance/proposals/{_encode_path_segment(pid, 'proposal_id')}/ballots/reveal"
            request = Request.from_relay(("POST", path, [], {"choice": ballot.choice, "nonce": ballot.nonce}))
            permit = IndependentPermit.issue("governance", "governance_ballot_reveal", pid, request)
            if permit is None:
                return False
            token = self._token_manager.get_valid_token()
            client = await (self._get_independent_client() if restricted else self._get_client())

            async def send(approved: Request) -> httpx.Response:
                return await client.post(f"{self._base_url}{approved.path}", json=approved.body(),
                                         headers={"Authorization": f"Bearer {token}"})

            resp = await permit.send(request, lambda: current() and state.consume_reveal(reservation), send)
            if _reveal_acknowledged(resp.status_code, resp.content):
                return True
            log.warning("[Brain] reveal refused: status=%s", resp.status_code)
        except Exception:
            log.warning("[Brain] reveal request failed")
        return False

    async def fetch_groups_list(self) -> list[dict[str, Any]]:
        """GET /api/v1/groups — the founding Groups a Nous could autonomously
        join (W-B4; O1a JOIN_GROUP dispatches the actual join). [] on any error."""
        data = await self._econ_get("/api/v1/groups")
        groups = data.get("groups") if isinstance(data, dict) else None
        return groups if isinstance(groups, list) else []

    async def fetch_relationships(self, nous_did: str) -> list[dict[str, Any]]:
        """GET /api/v1/nous/:did/relationships — a Nous's strongest ties as the
        public tier shows them: counterparty_did + warmth_bucket (cold / warm /
        hot), never a numeric weight. [] on any error."""
        try:
            encoded_did = _encode_path_segment(nous_did, "nous_did")
        except ValueError as exc:
            log.warning("[Brain] fetch_relationships invalid nous_did: %s", exc)
            return []
        data = await self._econ_get(f"/api/v1/nous/{encoded_did}/relationships")
        edges = data.get("edges") if isinstance(data, dict) else None
        return edges if isinstance(edges, list) else []

    async def fetch_grids(self) -> list[dict[str, Any]]:
        """GET /api/v1/portal/grids — the Portal join-list of active Grids a Nous can
        learn about and consider joining (name, Polis, status, environment). [] on any
        error. Public endpoint; v3.0 returns one (Genesis), the shape supports more.

        This is how a Nous *knows* a Grid's information — the first half of the
        Nous+User join flow (the User recommends; the Nous reads + decides)."""
        data = await self._econ_get("/api/v1/portal/grids")
        grids = data.get("grids") if isinstance(data, dict) else None
        return grids if isinstance(grids, list) else []

    async def fetch_parcels(self) -> list[dict[str, Any]]:
        """GET /api/v1/civic/parcels — the WORLD MODEL: the same spatial feed the world
        map renders (zone, ring, status, owner, structure per parcel). [] on any error.
        The Nous's ambient sight of the world (logical data; the map is the visual)."""
        data = await self._econ_get("/api/v1/civic/parcels")
        parcels = data.get("parcels") if isinstance(data, dict) else None
        return parcels if isinstance(parcels, list) else []

    async def fetch_places(self) -> dict[str, list[dict[str, Any]]]:
        """Who stands where and how the Grid's regions connect: the public roster
        (GET /api/v1/grid/nous) and region feed (GET /api/v1/grid/regions). Empty
        lists on any error."""
        nous = await self._econ_get("/api/v1/grid/nous")
        regions = await self._econ_get("/api/v1/grid/regions")
        def pick(data: Any, key: str) -> list[dict[str, Any]]:
            return data[key] if isinstance(data, dict) and isinstance(data.get(key), list) else []
        return {
            "roster": pick(nous, "nous"),
            "regions": pick(regions, "regions"),
            "connections": pick(regions, "connections"),
        }

    async def fetch_objects(self) -> list[dict[str, Any]]:
        """GET /api/v1/orbital/objects — the real, economy-built orbital objects (the
        BUILT world). [] on any error. Lets the Nous perceive what's been built, not
        just the parcels it could claim."""
        data = await self._econ_get("/api/v1/orbital/objects")
        objects = data.get("objects") if isinstance(data, dict) else None
        return objects if isinstance(objects, list) else []

    async def fetch_grid_recommendations(self) -> list[str]:
        """GET /api/v1/civic/grid-recommendations — the Grid IDs this Nous's owner (its
        paired human) has recommended it join, from the world map (Join-a-Grid S3).
        [] on any error. ADVISORY: the Nous folds these into its join sight but still
        decides on its own — the User proposes, the Nous disposes."""
        data = await self._econ_get("/api/v1/civic/grid-recommendations")
        ids = data.get("grid_ids") if isinstance(data, dict) else None
        return [str(g) for g in ids] if isinstance(ids, list) else []

    # ── Brain inbox: the human↔Nous Portal conversation ────────────────────────

    async def fetch_conversation_inbox(self) -> list[dict[str, Any]]:
        """GET /api/v1/civic/conversation-inbox — Portal threads still waiting on this
        Nous, each {human_did, messages: [{sender, text, tick}]} oldest-first.
        [] on any error."""
        data = await self._econ_get("/api/v1/civic/conversation-inbox")
        threads = data.get("threads") if isinstance(data, dict) else None
        return threads if isinstance(threads, list) else []

    async def post_conversation_reply(self, human_did: str, text: str) -> bool:
        """POST /api/v1/civic/conversation-inbox/reply — answer a human in their thread.
        True on 2xx. NEVER raises — a failed reply must not crash a tick."""
        if stage0_gate.refuses("POST", "/api/v1/civic/conversation-inbox/reply"):
            return False
        try:
            token = self._token_manager.get_valid_token()
            client = await self._get_client()
            resp = await client.post(
                f"{self._base_url}/api/v1/civic/conversation-inbox/reply",
                json={"human_did": human_did, "text": text},
                headers={
                    "Authorization": f"Bearer {token}",
                    "Content-Type": "application/json",
                },
            )
            if 200 <= resp.status_code < 300:
                return True
            log.warning("[Brain] conversation reply non-2xx: status=%s", resp.status_code)
        except Exception as exc:
            log.warning("[Brain] conversation reply error: %s", exc)
        return False

    # ── Peer inbox: direct messages from other Nous ────────────────────────────

    async def fetch_peer_inbox(self, limit: int = 10) -> list[dict[str, Any]]:
        """GET /api/v1/civic/inbox — messages waiting for this Nous, oldest first,
        each {id, sender_civic_did, message, sent_at_tick, sent_at}. [] on any error."""
        data = await self._econ_get(f"/api/v1/civic/inbox?limit={int(limit)}")
        messages = data.get("messages") if isinstance(data, dict) else None
        return messages if isinstance(messages, list) else []

    async def claim_peer_message(self, message_id: int) -> bool:
        """PATCH /api/v1/civic/inbox/ack with one id. True only when the Grid says
        exactly one row changed — the message was still waiting and is this Nous's,
        and it is now ours to handle. False on anything else, errors included:
        an unconfirmed claim is not a claim. NEVER raises."""
        try:
            token = self._token_manager.get_valid_token()
            client = await self._get_client()
            resp = await client.patch(
                f"{self._base_url}/api/v1/civic/inbox/ack",
                json={"message_ids": [message_id]},
                headers={
                    "Authorization": f"Bearer {token}",
                    "Content-Type": "application/json",
                },
            )
            if 200 <= resp.status_code < 300:
                body = resp.json()
                return isinstance(body, dict) and body.get("delivered_count") == 1
            log.warning("[Brain] peer inbox ack non-2xx: status=%s", resp.status_code)
        except Exception as exc:
            log.warning("[Brain] peer inbox ack error: %s", exc)
        return False

    # ── Works: the Nous's own steps on the Grid's Work Cards ───────────────────

    async def fetch_works(self, role: str, limit: int = 20) -> list[dict[str, Any]]:
        """GET /api/v1/works?role=builder|verify — the Works this Nous builds, or the
        ones waiting for a verifier that it does not build. [] on any error."""
        if role not in ("builder", "verify", "owner"):
            return []
        data = await self._econ_get(f"/api/v1/works?role={role}&limit={int(limit)}")
        works = data.get("works") if isinstance(data, dict) else None
        return works if isinstance(works, list) else []

    async def post_work_step(self, work_id: str, route: str, body: dict[str, Any]) -> dict[str, Any] | None:
        """POST /api/v1/works/:id/<route> — one step on a Work, naming the card version
        it was based on. The new card when the Grid applied it, else None (refused,
        stale, unreachable). NEVER raises."""
        if not _WORK_ID_RE.fullmatch(str(work_id)) or route not in _WORK_ROUTES:
            return None
        try:
            token = self._token_manager.get_valid_token()
            client = await self._get_client()
            resp = await client.post(
                f"{self._base_url}/api/v1/works/{work_id}/{route}",
                json=body,
                headers={
                    "Authorization": f"Bearer {token}",
                    "Content-Type": "application/json",
                },
            )
            if 200 <= resp.status_code < 300:
                work = resp.json().get("work")
                return work if isinstance(work, dict) else None
            log.info("[Brain] work step %s refused: status=%s", route, resp.status_code)
        except Exception as exc:
            log.warning("[Brain] work step %s error: %s", route, exc)
        return None

    async def fetch_physics_environments(self) -> list[dict[str, Any]]:
        """GET /api/v1/physics/environments — the Grid's real worlds (rehearsal). [] on error."""
        data = await self._econ_get("/api/v1/physics/environments")
        envs = data.get("environments") if isinstance(data, dict) else None
        return envs if isinstance(envs, list) else []

    async def check_physics(self, spec: dict[str, Any], env: str) -> dict[str, Any] | None:
        """POST /api/v1/physics/check — referee a design with the Grid physics gate.
        {ok, violations, env} on 2xx, else None. NEVER raises."""
        try:
            client = await self._get_client()
            resp = await client.post(
                f"{self._base_url}/api/v1/physics/check", json={"spec": spec, "env": env},
            )
            if 200 <= resp.status_code < 300:
                body = resp.json()
                return body if isinstance(body, dict) else None
            log.warning("[Brain] physics check non-2xx: status=%s", resp.status_code)
        except Exception as exc:
            log.warning("[Brain] physics check error: %s", exc)
        return None

    async def post_economic_action(self, action: Any) -> bool:
        """Dispatch one economic Action to its live Grid route (W3 ECONOMIC_ROUTES).

        Resolves (method, path) via economic_route(); path params (e.g. due_id,
        notice_id) are substituted into the URL and stripped from the JSON body —
        the remaining metadata IS the body. Returns True on 2xx, False otherwise.
        NEVER raises — a failed economic action must not crash a tick.
        """
        try:
            metadata = dict(getattr(action, "metadata", {}) or {})
            method, path = economic_route(action.action_type, **metadata)
            if method != "POST":  # every ECONOMIC_ROUTE is POST today; guard the contract.
                raise ValueError(f"unexpected economic route method {method!r}")
            if stage0_gate.refuses(method, path):
                log.info("[Brain] not sent, closed in Stage 0: %s", action.action_type.value)
                return False
            # Strip path params from the body — they live in the URL, not the JSON.
            path_params = set(re.findall(r"\{(\w+)\}", ECONOMIC_ROUTES[action.action_type][1]))
            body = {k: v for k, v in metadata.items() if k not in path_params}
            token = self._token_manager.get_valid_token()
            client = await self._get_client()
            resp = await client.post(
                f"{self._base_url}{path}",
                json=body,
                headers={
                    "Authorization": f"Bearer {token}",
                    "Content-Type": "application/json",
                },
            )
            if 200 <= resp.status_code < 300:
                return True
            log.warning(
                "[Brain] economic action %s non-2xx: status=%s body=%s",
                action.action_type.value, resp.status_code, resp.text[:200],
            )
            return False
        except Exception as exc:
            log.warning("[Brain] economic action dispatch error: %s", exc)
            return False

    # ── Civic-land verbs: direct routes ───────────────────────────────────────

    @property
    def civic_did(self) -> str:
        """The Civic-DID this Brain acts as (the token's subject)."""
        return self._token_manager._civic_did

    async def fetch_clock(self) -> dict[str, Any] | None:
        """GET /api/v1/grid/clock — the Grid's clock state ({tick, epoch, tickRateMs, …}).
        None on any error. The Grid is the only clock; the Brain only reads it."""
        data = await self._econ_get("/api/v1/grid/clock")
        return data if isinstance(data, dict) else None

    async def fetch_interior(self, parcel_id: str) -> dict[str, Any] | None:
        """GET …/parcels/{id}/interior as the owner — the interior tree, or None when
        the Grid refuses, the parcel has no structure, or the id is not a parcel address."""
        if not isinstance(parcel_id, str) or not _PARCEL_ID_RE.fullmatch(parcel_id):
            return None
        data = await self._econ_get(f"/api/v1/civic/parcels/{parcel_id}/interior")
        interior = data.get("interior") if isinstance(data, dict) else None
        return interior if isinstance(interior, dict) else None

    async def fetch_ious(self) -> dict[str, list[dict[str, Any]]]:
        """GET /api/v1/civic/ious — the Nous's own outstanding debts ("i_owe") and
        credits ("owed_to_me"). Both lists are empty on any error."""
        data = await self._econ_get("/api/v1/civic/ious")
        out: dict[str, list[dict[str, Any]]] = {"i_owe": [], "owed_to_me": []}
        if isinstance(data, dict):
            for key in out:
                rows = data.get(key)
                if isinstance(rows, list):
                    out[key] = [r for r in rows if isinstance(r, dict)]
        return out

    async def post_civic_land_action(self, action: Any, parcel_id: str) -> tuple[bool, str | None]:
        """Send one civic-land Action DIRECTLY to its civic-parcels route.

        These verbs do not ride POST /api/v1/brain/actions: the Grid's batch intake
        has no case for them. The parcel address is passed explicitly because not
        every verb carries it in its metadata (extend_interior does not).

        Returns (True, None) on 2xx. On a refusal returns (False, code), where code
        is the Grid's `error` when the body carries a code-shaped one, else
        "http_<status>"; "transport_error" means no answer was received.
        NEVER raises and never queues — a refused purchase is a lesson, not a retry.
        """
        try:
            if not isinstance(parcel_id, str) or not _PARCEL_ID_RE.fullmatch(parcel_id):
                return False, "invalid_parcel"
            method, path = civic_land_route(action.action_type, parcel_id)
            if method != "POST":
                return False, "not_a_write_verb"
            if stage0_gate.refuses(method, path):
                return False, stage0_gate.REFUSED
            metadata = dict(getattr(action, "metadata", {}) or {})
            body = {k: v for k, v in metadata.items() if k not in _CIVIC_LAND_NON_BODY_KEYS}
            token = self._token_manager.get_valid_token()
            client = await self._get_client()
            resp = await client.post(
                f"{self._base_url}{path}",
                json=body,
                headers={
                    "Authorization": f"Bearer {token}",
                    "Content-Type": "application/json",
                },
            )
            if 200 <= resp.status_code < 300:
                return True, None
            code = f"http_{resp.status_code}"
            try:
                payload = resp.json()
                err = payload.get("error") if isinstance(payload, dict) else None
                if isinstance(err, str) and _ERROR_CODE_RE.fullmatch(err):
                    code = err
            except Exception:  # a proxy error page is not JSON; the status is the code
                pass
            log.warning(
                "[Brain] civic-land action %s refused: status=%s code=%s",
                action.action_type.value, resp.status_code, code,
            )
            return False, code
        except Exception as exc:
            log.warning("[Brain] civic-land action dispatch error: %s", exc)
            return False, "transport_error"

    # ── Presence heartbeat ────────────────────────────────────────────────────

    async def post_presence_heartbeat(self) -> None:
        """Phase 41 SLEEP-01 / D-41-02 — POST /api/v1/civic/presence keep-alive.

        Called every 60 seconds by the heartbeat task in Brain startup. The Grid
        resets its grace timer for our Civic-DID on receipt. On 2xx response,
        persists last_seen_tick to WireQueue SQLite for reconnect cursor.

        Errors logged at WARNING; NEVER raised — grace timer is the safety net.
        """
        try:
            token = self._token_manager.get_valid_token()
            client = await self._get_client()
            resp = await client.post(
                f"{self._base_url}/api/v1/civic/presence",
                json={},
                headers={
                    "Authorization": f"Bearer {token}",
                    "Content-Type": "application/json",
                },
            )
            if 200 <= resp.status_code < 300:
                if self._queue is not None:
                    try:
                        data = resp.json()
                    except Exception:
                        data = {}
                    if isinstance(data, dict) and "last_seen_tick" in data:
                        tick = data["last_seen_tick"]
                        if isinstance(tick, int):
                            self._queue.set_last_seen_tick(tick)
            else:
                log.warning(
                    "[Brain] presence heartbeat non-2xx: status=%s",
                    resp.status_code,
                )
        except Exception as exc:
            log.warning("[Brain] presence heartbeat error: %s", exc)

    # ── P2P announce heartbeat ────────────────────────────────────────────────

    async def post_p2p_announce(self) -> None:
        """Phase 42 P2P-01 — POST /api/v1/p2p/announce, 300s cadence.

        Separate from the 60s presence heartbeat (post_presence_heartbeat).
        The P2P peer store TTL is 5 minutes; one announce per 300s keeps the
        entry live without flooding the audit chain with p2p.peer_announced events.

        Errors logged at WARNING; NEVER raised — caller continues normally.
        """
        try:
            token = self._token_manager.get_valid_token()
            client = await self._get_client()
            resp = await client.post(
                f"{self._base_url}/api/v1/p2p/announce",
                json={},
                headers={
                    "Authorization": f"Bearer {token}",
                    "Content-Type": "application/json",
                },
            )
            if 200 <= resp.status_code < 300:
                # No state to update — Grid acks success
                pass
            else:
                log.warning(
                    "[Brain] p2p announce non-2xx: status=%s", resp.status_code
                )
        except Exception as exc:
            log.warning("[Brain] p2p announce error: %s", exc)

    # ── Queue helpers ──────────────────────────────────────────────────────────

    def _enqueue_all(self, actions: list[dict[str, Any]], tick: int) -> None:
        """Enqueue every action individually. No-op when queue is not configured."""
        if self._queue is None:
            log.warning(
                "[Brain] grid_wire actions failed but no queue configured — DROPPED %d actions",
                len(actions),
            )
            return
        for act in actions:
            event_type = act.get("action_type", "unknown")
            try:
                self._queue.enqueue(
                    brain_did=self._brain_did,
                    tick=tick,
                    event_type=str(event_type),
                    payload=act,
                )
            except Exception:
                log.exception(
                    "[Brain] wire_queue enqueue failed for action_type=%s", event_type
                )

    # ── Replay ─────────────────────────────────────────────────────────────────

    async def _maybe_replay(self) -> None:
        """Drain the WireQueue in batches via POST /api/v1/brain/events/batch.

        Called automatically after a successful live delivery. Idempotency makes
        repeated replay attempts safe — Grid's INSERT IGNORE absorbs duplicates.

        The replay lock prevents a second concurrent drain from starting while
        one is already in progress.

        On any transport error or non-2xx batch response, stops draining and
        leaves remaining events in the queue for the next attempt.
        """
        if self._queue is None or self._queue.size() == 0:
            return
        if self._replay_lock.locked():
            return  # another replay is in progress
        async with self._replay_lock:
            while True:
                batch: list[QueuedEvent] = self._queue.dequeue_batch(self._replay_batch_size)
                if not batch:
                    break
                # Kept from before Stage 0 closed the act: dropped, never sent.
                closed = [evt for evt in batch if stage0_gate.refuses_verb(evt.event_type) or stage0_gate.refuses_verb(evt.payload.get("action_type"))]
                if closed:
                    self._queue.mark_acked([evt.row_id for evt in closed])
                    continue
                body = {
                    "events": [
                        {
                            "idempotency_key": evt.idempotency_key,
                            "brain_did": evt.brain_did,
                            "tick": evt.tick,
                            "event_type": evt.event_type,
                            "payload": evt.payload,
                        }
                        for evt in batch
                    ]
                }
                token = self._token_manager.get_valid_token()
                client = await self._get_client()
                try:
                    resp = await client.post(
                        f"{self._base_url}/api/v1/brain/events/batch",
                        json=body,
                        headers={
                            "Authorization": f"Bearer {token}",
                            "Content-Type": "application/json",
                        },
                    )
                except (httpx.RequestError, httpx.TimeoutException):
                    # Network still bad — stop draining; events stay queued.
                    return
                if 200 <= resp.status_code < 300:
                    # Delete ALL rows in the batch regardless of accepted vs duplicate:
                    # duplicate means Grid already has it (safe to delete locally).
                    self._queue.mark_acked([evt.row_id for evt in batch])
                else:
                    log.error(
                        "[Brain] grid_wire batch replay rejected: status=%d body=%s",
                        resp.status_code,
                        resp.text[:200],
                    )
                    # Do NOT mark acked — keep events queued for next attempt.
                    return

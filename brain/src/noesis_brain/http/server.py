"""Brain HTTP server — aiohttp-based read-only observability server.

Serves a single read-only endpoint:
    GET /cognitive-snapshot/{did}

Runs alongside RPCServer on the same asyncio event loop (no threading).
Port is configurable via BRAIN_HTTP_PORT (default 8090).
Auth is enforced via X-Brain-Secret header.
"""

from __future__ import annotations

import hmac
import logging
import os
from typing import TYPE_CHECKING, Awaitable, Callable

from aiohttp import web

if TYPE_CHECKING:
    from ..rpc.handler import BrainHandler

log = logging.getLogger(__name__)

# Phase 43 D-43-01 + RESEARCH.md Pitfall 6:
# In standalone mode (BRAIN_STANDALONE=1), civic-action endpoints MUST return 503 grid_unavailable
# at the HTTP boundary. Handler-internal `if self._grid_wire_client is not None:` guards make
# wire calls no-ops, but without this gate the HTTP response would silently succeed.
#
# No civic-action endpoints exist on Brain HTTP today — this gate is wired as forward-compatible
# infrastructure. Phase 44/46/49 endpoints (when added) automatically receive standalone protection
# by registering their paths in this set.
CIVIC_ACTION_PATHS: set[str] = set()


def _is_standalone() -> bool:
    """Return True when Brain is running in standalone mode (BRAIN_STANDALONE=1)."""
    return os.environ.get("BRAIN_STANDALONE") == "1"


def _civic_unavailable_response() -> web.Response:
    """Return 503 grid_unavailable JSON response for civic actions in standalone mode."""
    return web.json_response(
        {
            "error": "grid_unavailable",
            "detail": "This Nous is running standalone — civic features require Grid connection.",
        },
        status=503,
    )


@web.middleware
async def civic_action_gate(
    request: web.Request,
    handler: Callable[[web.Request], Awaitable[web.StreamResponse]],
) -> web.StreamResponse:
    """Intercept civic-action requests in standalone mode and return 503.

    Phase 43 D-43-01: CIVIC_ACTION_PATHS is currently empty (no civic endpoints on Brain HTTP
    today). Middleware is wired so future civic endpoints receive protection automatically.
    """
    if _is_standalone() and request.path in CIVIC_ACTION_PATHS:
        return _civic_unavailable_response()
    return await handler(request)


LOCAL_ONLY_HOST = "127.0.0.1"


def verify_brain_secret(request: web.Request, secret: str) -> None:
    """Fail-closed constant-time X-Brain-Secret header check (P-BRAINHTTP-01)."""
    if not isinstance(secret, str) or not secret.strip():
        raise web.HTTPUnauthorized()
    header = request.headers.get("X-Brain-Secret")
    if header is None or not isinstance(header, str):
        raise web.HTTPUnauthorized()
    try:
        matched = hmac.compare_digest(header.encode("utf-8"), secret.encode("utf-8"))
    except UnicodeEncodeError:
        matched = False
    if not matched:
        raise web.HTTPUnauthorized()


def http_host_from_env(value: str | None) -> str:
    """The address the operator API listens on (P-BRAINHOST-01): BRAIN_HTTP_HOST when set,
    otherwise this machine only. A Brain in a container sets 0.0.0.0 so the Grid can reach it
    on the container network; its host publishes the port on 127.0.0.1 only
    (docker-compose.brain.yml)."""
    host = (value or "").strip()
    return host or LOCAL_ONLY_HOST


class BrainHttpServer:
    """aiohttp HTTP server exposing read-only observability endpoints.

    Lifecycle:
        server = BrainHttpServer(handler, secret="...", port=8090)
        await server.start()   # binds host:port (127.0.0.1 unless BRAIN_HTTP_HOST says otherwise)
        ...
        await server.stop()    # graceful shutdown
    """

    def __init__(self, handler: "BrainHandler", secret: str, port: int, host: str = LOCAL_ONLY_HOST) -> None:
        if not isinstance(secret, str) or not secret.strip():
            raise ValueError("BrainHttpServer secret must be a non-empty, non-whitespace string")
        self._handler = handler
        self._secret = secret
        self._port = port
        self._host = host
        self._app = web.Application(middlewares=[civic_action_gate])

        # Import handlers here to keep circular-import surface minimal.
        from .cognitive_snapshot import handle_cognitive_snapshot
        from .skills_lookup import handle_skills_lookup
        from .local_ai import handle_local_ai_models, handle_local_ai_status
        from .local_inspect import (
            handle_local_memory_recent,
            handle_local_state,
            handle_local_wiki_pages,
        )

        # Use async wrappers so aiohttp does not emit the bare-function deprecation.
        _h = self._handler
        _s = self._secret

        async def _cognitive_snapshot_route(req: web.Request) -> web.Response:
            return await handle_cognitive_snapshot(req, _h, _s)

        async def _skills_lookup_route(req: web.Request) -> web.Response:
            return await handle_skills_lookup(req, _h, _s)

        async def _local_ai_models_route(req: web.Request) -> web.Response:
            return await handle_local_ai_models(req, _h, _s)

        async def _local_ai_status_route(req: web.Request) -> web.Response:
            return await handle_local_ai_status(req, _h, _s)

        # v3.3 Phase 75 — Tier-1 Local Nous Manager inspect surface (D-V3-36).
        async def _local_state_route(req: web.Request) -> web.Response:
            return await handle_local_state(req, _h, _s)

        async def _local_memory_route(req: web.Request) -> web.Response:
            return await handle_local_memory_recent(req, _h, _s)

        async def _local_wiki_route(req: web.Request) -> web.Response:
            return await handle_local_wiki_pages(req, _h, _s)

        # Tier-1 chat: the operator talking to their own Nous. Local only — never reaches the Grid.
        from .local_chat import handle_local_chat, handle_local_chat_stop, handle_local_chat_stream, handle_local_grid, handle_local_tools

        async def _local_chat_route(req: web.Request) -> web.Response:
            return await handle_local_chat(req, _h, _s)

        async def _local_chat_stream_route(req: web.Request) -> web.StreamResponse:
            return await handle_local_chat_stream(req, _h, _s)

        async def _local_chat_stop_route(req: web.Request) -> web.Response:
            return await handle_local_chat_stop(req, _h, _s)

        async def _local_grid_route(req: web.Request) -> web.Response:
            return await handle_local_grid(req, _h, _s)

        async def _local_tools_route(req: web.Request) -> web.Response:
            return await handle_local_tools(req, _h, _s)

        self._app.router.add_get("/cognitive-snapshot/{did}", _cognitive_snapshot_route)
        self._app.router.add_get("/skills/{hash}", _skills_lookup_route)
        self._app.router.add_get("/local-ai/models", _local_ai_models_route)
        self._app.router.add_get("/local-ai/status", _local_ai_status_route)
        async def _autonomy_route(req: web.Request) -> web.Response:
            verify_brain_secret(req, _s)
            if req.query.get("did", _h.did) != _h.did:
                raise web.HTTPForbidden()
            if req.method == "GET":
                return web.json_response(_h.civic_autonomy())
            from noesis_brain.governance.configured_duties import strict_json, fields
            try:
                data = strict_json(await req.read())
            except (ValueError, UnicodeError):
                raise web.HTTPBadRequest() from None
            if not fields(data, "did revision paused"):
                raise web.HTTPBadRequest() from None
            if not _h.change_civic_pause(data["did"], data["revision"], data["paused"]):
                raise web.HTTPConflict()
            return web.json_response(_h.civic_autonomy())

        async def _procurement_route(req: web.Request) -> web.Response:
            verify_brain_secret(req, _s)
            if req.query.get("did", _h.did) != _h.did:
                raise web.HTTPForbidden()
            if req.method == "GET" and ("notice_id" in req.query or "contracts" in req.query):
                if "notice_id" in req.query and "contracts" not in req.query:
                    result = await _h.procurement_projection("notice", req.query["notice_id"])
                elif req.query.get("contracts") == "1" and "notice_id" not in req.query:
                    result = await _h.procurement_projection("contracts")
                else:
                    raise web.HTTPBadRequest()
                if result is None:
                    raise web.HTTPServiceUnavailable()
                return web.json_response(result)
            if req.method == "POST":
                from noesis_brain.governance.configured_duties import strict_json
                try:
                    data = strict_json(await req.read())
                except (ValueError, UnicodeError):
                    raise web.HTTPBadRequest() from None
                if not _h.authorize_procurement(data):
                    raise web.HTTPConflict()
            return web.json_response(_h.procurement_autonomy())

        async def _deck_draft_route(req: web.Request) -> web.Response:
            verify_brain_secret(req, _s)
            from noesis_brain.governance.configured_deck_draft import review, approve
            from noesis_brain.governance.configured_duties import strict_json
            if req.method == "POST":
                try:
                    data = strict_json(await req.read())
                except (ValueError, UnicodeError):
                    raise web.HTTPBadRequest() from None
                if not approve(_h, data):
                    raise web.HTTPConflict()
            snapshot = review(_h)
            if snapshot is None:
                raise web.HTTPConflict()
            return web.json_response(snapshot, headers={"Cache-Control": "no-store"})

        async def _hearing_route(req: web.Request) -> web.Response:
            verify_brain_secret(req, _s)
            from noesis_brain.governance.configured_hearings import review, approve
            from noesis_brain.governance.configured_duties import strict_json
            if req.method == "POST":
                try:
                    data = strict_json(await req.read())
                except (ValueError, UnicodeError):
                    raise web.HTTPBadRequest() from None
                if not approve(_h,data):
                    raise web.HTTPConflict()
            result=review(_h)
            if result is None:
                raise web.HTTPConflict()
            return web.json_response(result,headers={"Cache-Control":"no-store"})
        self._app.router.add_get("/local/autonomy/hearing",_hearing_route)
        self._app.router.add_post("/local/autonomy/hearing",_hearing_route)
        self._app.router.add_get("/local/autonomy/deck-draft", _deck_draft_route)
        self._app.router.add_post("/local/autonomy/deck-draft", _deck_draft_route)
        async def _complaint_route(req: web.Request) -> web.Response:
            verify_brain_secret(req, _s)
            if req.query.get("did", _h.did) != _h.did:
                raise web.HTTPForbidden()
            from noesis_brain.governance.configured_duties import strict_json

            try:
                if req.method == "GET":
                    if set(req.query) - {"did", "selected"} or any(
                        len(req.query.getall(k)) != 1 for k in req.query
                    ):
                        raise web.HTTPBadRequest()
                    selected = strict_json(req.query.get("selected", ""))
                    result = await _h.complaint_projection(selected)
                else:
                    data = strict_json(await req.read())
                    if isinstance(data, dict) and set(data) == {"preview_selection"}:
                        result = await _h.complaint_projection(data["preview_selection"])
                        if result is None:
                            raise web.HTTPConflict()
                        return web.json_response(result, headers={"Cache-Control": "no-store"})
                    result = (
                        {"did": _h.did, "revision": data["revision"], "status": "ready"}
                        if await _h.authorize_complaint(data)
                        else None
                    )
            except (ValueError, UnicodeError):
                raise web.HTTPBadRequest() from None
            if result is None:
                raise web.HTTPConflict()
            return web.json_response(result, headers={"Cache-Control": "no-store"})

        self._app.router.add_get("/local/autonomy/complaint", _complaint_route)
        self._app.router.add_post("/local/autonomy/complaint", _complaint_route)

        async def _appeal_route(req: web.Request) -> web.Response:
            verify_brain_secret(req, _s)
            if req.query.get("did", _h.did) != _h.did:
                raise web.HTTPForbidden()
            if req.method == "GET":
                if set(req.query) - {"did", "sanction_id"} or any(
                    len(req.query.getall(k)) != 1 for k in req.query
                ):
                    raise web.HTTPBadRequest()
                result = await _h.appeal_projection(req.query.get("sanction_id"))
                if result is None:
                    raise web.HTTPConflict()
                return web.json_response(result, headers={"Cache-Control": "no-store"})
            from noesis_brain.governance.configured_duties import strict_json

            raw = await req.read()
            if len(raw) > 24000:
                raise web.HTTPRequestEntityTooLarge(max_size=24000, actual_size=len(raw))
            try:
                data = strict_json(raw)
            except (ValueError, UnicodeError):
                raise web.HTTPBadRequest() from None
            if not await _h.authorize_appeal(data):
                raise web.HTTPConflict()
            return web.json_response(
                {"did": _h.did, "revision": data["revision"], "status": "ready"},
                headers={"Cache-Control": "no-store"},
            )

        self._app.router.add_get("/local/autonomy/appeal", _appeal_route)
        self._app.router.add_post("/local/autonomy/appeal", _appeal_route)
        async def _market_route(req: web.Request) -> web.Response:
            verify_brain_secret(req, _s)
            if req.query.get("did", _h.did) != _h.did:
                raise web.HTTPForbidden()
            if req.method == "GET":
                if set(req.query) - {"did", "listing_id"} or any(
                    len(req.query.getall(k)) != 1 for k in req.query
                ):
                    raise web.HTTPBadRequest()
                result = await _h.market_projection(req.query.get("listing_id"))
                if result is None:
                    raise web.HTTPConflict()
                return web.json_response(result, headers={"Cache-Control": "no-store"})
            from noesis_brain.governance.configured_duties import strict_json

            raw = await req.read()
            if len(raw) > 24000:
                raise web.HTTPRequestEntityTooLarge(max_size=24000, actual_size=len(raw))
            try:
                data = strict_json(raw)
            except (ValueError, UnicodeError):
                raise web.HTTPBadRequest() from None
            if not await _h.authorize_market(data):
                raise web.HTTPConflict()
            return web.json_response(
                {"did": _h.did, "revision": data["revision"], "status": "ready"},
                headers={"Cache-Control": "no-store"},
            )

        self._app.router.add_get("/local/autonomy/market", _market_route)
        self._app.router.add_post("/local/autonomy/market", _market_route)

        self._app.router.add_get("/local/autonomy/procurement", _procurement_route)
        self._app.router.add_post("/local/autonomy/procurement", _procurement_route)
        async def _work_autonomy_route(req: web.Request) -> web.Response:
            verify_brain_secret(req, _s)
            if req.query.get("did", _h.did) != _h.did:
                raise web.HTTPForbidden()
            if req.method == "GET" and ("work_id" in req.query or "role" in req.query):
                if "work_id" in req.query and "role" not in req.query:
                    result = await _h.work_projection("detail", req.query["work_id"])
                elif "role" in req.query and "work_id" not in req.query:
                    result = await _h.work_projection("list", req.query["role"])
                else:
                    raise web.HTTPBadRequest()
                if result is None:
                    raise web.HTTPServiceUnavailable()
                return web.json_response(result)
            if req.method == "POST":
                from noesis_brain.governance.configured_duties import strict_json
                try:
                    data = strict_json(await req.read())
                except (ValueError, UnicodeError):
                    raise web.HTTPBadRequest() from None
                if not _h.authorize_work(data):
                    raise web.HTTPConflict()
            return web.json_response(_h.work_autonomy())

        self._app.router.add_get("/local/autonomy/work", _work_autonomy_route)
        self._app.router.add_post("/local/autonomy/work", _work_autonomy_route)
        async def _curation_route(req: web.Request) -> web.Response:
            verify_brain_secret(req, _s)
            if req.query.get("did", _h.did) != _h.did:
                raise web.HTTPForbidden()
            if req.method == "GET" and ("entry_id" in req.query or req.query.get("term") == "1"):
                result=await _h.curation_projection(req.query.get("entry_id"))
                if result is None:
                    raise web.HTTPServiceUnavailable()
                return web.json_response(result)
            if req.method=="POST":
                from noesis_brain.governance.configured_duties import strict_json
                try:
                    data=strict_json(await req.read())
                except (ValueError,UnicodeError):
                    raise web.HTTPBadRequest() from None
                if not _h.authorize_curation(data):
                    raise web.HTTPConflict()
            return web.json_response(_h.curation_autonomy())

        self._app.router.add_get("/local/autonomy/curation", _curation_route)
        self._app.router.add_post("/local/autonomy/curation", _curation_route)
        async def _activity_comparison_route(req: web.Request) -> web.Response:
            verify_brain_secret(req, _s)
            if req.query.get("did", _h.did) != _h.did:
                raise web.HTTPForbidden()
            if _h._activity_comparison is None:
                raise web.HTTPServiceUnavailable()
            value=_h._activity_comparison.snapshot()
            last=getattr(_h,"_weighted_active_tick",None)
            active=getattr(_h,"_stage0_verified_tick",-1)==_h._last_tick_seen and _h._last_tick_seen>=0 and not _h._civic_paused
            value.update(last_ranked_tick=last,ranking_active=active,comparison_only=not active)
            return web.json_response(value)

        async def _movement_comparison_route(req: web.Request) -> web.Response:
            verify_brain_secret(req, _s)
            if req.query.get("did", _h.did) != _h.did:
                raise web.HTTPForbidden()
            if req.method == "GET":
                if set(req.query) - {"did", "action", "target"} or any(
                    len(req.query.getall(k)) != 1 for k in req.query
                ):
                    raise web.HTTPBadRequest()
                value = await _h.movement_comparison_review(
                    req.query.get("action", ""), req.query.get("target", "")
                )
                if value is None:
                    raise web.HTTPConflict()
                return web.json_response(value, headers={"Cache-Control": "no-store"})
            from noesis_brain.governance.configured_duties import strict_json

            try:
                data = strict_json(await req.read())
                if not isinstance(data, dict) or not await _h.approve_movement_comparison(data):
                    raise web.HTTPConflict()
            except (ValueError, UnicodeError):
                raise web.HTTPBadRequest() from None
            return web.json_response({"comparison_only": True, "plan_id": data["plan_id"]})

        self._app.router.add_get("/local/activity-comparison/movement", _movement_comparison_route)
        self._app.router.add_post("/local/activity-comparison/movement", _movement_comparison_route)

        async def _physics_comparison_route(req: web.Request) -> web.Response:
            verify_brain_secret(req, _s)
            if req.query.get("did", _h.did) != _h.did:
                raise web.HTTPForbidden()
            if req.method == "GET":
                value = await _h.physics_comparison_review()
                if value is None:
                    raise web.HTTPConflict()
                return web.json_response(value, headers={"Cache-Control": "no-store"})
            from noesis_brain.governance.configured_duties import strict_json

            try:
                data = strict_json(await req.read())
                if not isinstance(data, dict) or not await _h.approve_physics_comparison(data):
                    raise web.HTTPConflict()
            except (ValueError, UnicodeError):
                raise web.HTTPBadRequest() from None
            return web.json_response({"comparison_only": True, "plan_id": data["plan_id"]})

        self._app.router.add_get("/local/activity-comparison/physics", _physics_comparison_route)
        self._app.router.add_post("/local/activity-comparison/physics", _physics_comparison_route)

        self._app.router.add_get("/local/activity-comparison", _activity_comparison_route)
        async def _goal_sharing_route(req: web.Request) -> web.Response:
            verify_brain_secret(req, _s)
            from noesis_brain.goal_sharing import Journal
            from noesis_brain.governance.configured_duties import strict_json
            profile = _h._goal_profile
            if profile is None:
                raise web.HTTPServiceUnavailable()
            wire = _h._grid_wire_client
            scope = (_h.grid_name, wire._base_url, wire.civic_did) if wire is not None else None
            try:
                command = strict_json(await req.read()) if req.method == "POST" else None
                if req.method == "POST" and not isinstance(command, dict):
                    raise ValueError("invalid sharing consent")
                if command is not None and command.get("action")=="inspect":
                    if set(command)!={"action","did","scope","query"} or command["did"]!=_h.did or scope is None or command["scope"]!=list(scope) or wire is None or not isinstance(command["query"],dict):
                        raise ValueError("invalid sharing inspection")
                    projected=await wire.goal_sharing_inspect(_h.grid_name,command["query"])
                    if projected is None:
                        raise web.HTTPConflict()
                    return web.json_response({"did":_h.did,"projection":projected})
                result = Journal(profile, scope).command(command)
                _h.telos = profile.manager
                from noesis_brain.activity_execution import verified
                result["sharing_active"]=verified(_h)
                return web.json_response(result)
            except (ValueError, TypeError, UnicodeError):
                raise web.HTTPConflict() from None

        self._app.router.add_get("/local/goal-sharing", _goal_sharing_route)
        self._app.router.add_post("/local/goal-sharing", _goal_sharing_route)
        async def _community_participation_route(req: web.Request) -> web.Response:
            verify_brain_secret(req, _s)
            from noesis_brain.community_participation import Journal, review_topic
            from noesis_brain.governance.configured_duties import strict_json
            profile = _h._goal_profile
            if profile is None:
                raise web.HTTPServiceUnavailable()
            wire = _h._grid_wire_client
            scope = (_h.grid_name, wire._base_url, wire.civic_did) if wire is not None else None
            try:
                command = strict_json(await req.read()) if req.method == "POST" else None
                if req.method == "POST" and not isinstance(command, dict):
                    raise ValueError("invalid community rule")
                if command is not None and command.get("action") == "review":
                    if set(command) != {"action","did","community_id"} or command["did"] != _h.did or not isinstance(command["community_id"],str) or wire is None or scope is None:
                        raise ValueError("invalid community preview")
                    reply = await wire.community_owner_review(command["community_id"])
                    review = review_topic(scope, command["community_id"], *reply) if reply else None
                    if review is None:
                        raise web.HTTPConflict()
                    return web.json_response({"did":_h.did,"review":review})
                outcome = Journal(profile, scope).command(command)
                _h.telos = profile.manager
                from noesis_brain.activity_execution import verified
                outcome["active"]=verified(_h)
                return web.json_response(outcome)
            except (ValueError, TypeError, UnicodeError):
                raise web.HTTPConflict() from None

        self._app.router.add_get("/local/community-participation", _community_participation_route)
        self._app.router.add_post("/local/community-participation", _community_participation_route)
        async def _publication_drafts_route(req: web.Request) -> web.Response:
            verify_brain_secret(req, _s)
            from noesis_brain.governance.configured_duties import strict_json
            from noesis_brain.publication_drafts import drafts
            profile = _h._goal_profile
            if profile is None:
                raise web.HTTPServiceUnavailable()
            wire = _h._grid_wire_client
            scope = (_h.grid_name, wire._base_url, wire.civic_did) if wire is not None else None
            try:
                command = strict_json(await req.read()) if req.method == "POST" else None
                if req.method == "POST" and not isinstance(command, dict):
                    raise ValueError("invalid publication draft")
                result = drafts(profile, scope, command)
                _h.telos = profile.manager
                from noesis_brain.activity_execution import verified
                result["publication_active"]=verified(_h)
                return web.json_response(result)
            except (ValueError, TypeError, UnicodeError):
                raise web.HTTPConflict() from None

        self._app.router.add_get("/local/publication-drafts", _publication_drafts_route)
        self._app.router.add_post("/local/publication-drafts", _publication_drafts_route)
        async def _telos_route(req: web.Request) -> web.Response:
            verify_brain_secret(req, _s)
            if req.query.get("did", _h.did) != _h.did:
                raise web.HTTPForbidden()
            profile = _h._goal_profile
            if profile is None:
                raise web.HTTPServiceUnavailable()
            if req.method == "GET":
                value = profile.snapshot()
                _h.telos = profile.manager
                return web.json_response(value)
            from noesis_brain.governance.configured_duties import strict_json
            try:
                data = strict_json(await req.read())
                if not isinstance(data, dict):
                    raise ValueError("invalid command")
                if data.get("action") == "replace":
                    raise web.HTTPForbidden(text="H4 operator replacement is a separate audited workflow")
                result = profile.request(data)
                _h.telos = profile.manager
            except (ValueError, TypeError, UnicodeError):
                _h.telos = profile.manager
                raise web.HTTPConflict() from None
            return web.json_response(result)

        self._app.router.add_get("/local/telos", _telos_route)
        self._app.router.add_post("/local/telos", _telos_route)
        self._app.router.add_get("/local/autonomy", _autonomy_route)
        self._app.router.add_post("/local/autonomy", _autonomy_route)
        self._app.router.add_get("/local/state", _local_state_route)
        self._app.router.add_get("/local/memory/recent", _local_memory_route)
        self._app.router.add_get("/local/wiki/pages", _local_wiki_route)
        self._app.router.add_post("/local/chat", _local_chat_route)
        self._app.router.add_post("/local/chat/stream", _local_chat_stream_route)
        self._app.router.add_post("/local/chat/stop", _local_chat_stop_route)
        self._app.router.add_get("/local/grid", _local_grid_route)
        self._app.router.add_get("/local/tools", _local_tools_route)

        self._runner: web.AppRunner | None = None
        self._site: web.TCPSite | None = None

    async def start(self) -> None:
        """Start the HTTP server on {host}:{port}."""
        self._runner = web.AppRunner(self._app)
        await self._runner.setup()
        self._site = web.TCPSite(self._runner, self._host, self._port)
        await self._site.start()
        log.info("[BrainHttpServer] Listening on %s:%d", self._host, self._port)

    async def stop(self) -> None:
        """Graceful shutdown — idempotent."""
        if self._site is not None:
            await self._site.stop()
            self._site = None
        if self._runner is not None:
            await self._runner.cleanup()
            self._runner = None
        log.info("[BrainHttpServer] Stopped")

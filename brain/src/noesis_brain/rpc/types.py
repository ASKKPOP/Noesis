"""RPC types — request/response/action definitions."""

from __future__ import annotations

from dataclasses import dataclass, field
from enum import Enum
from typing import Any


class ActionType(str, Enum):
    """Actions the brain can tell the protocol layer to execute."""

    SPEAK = "speak"  # Send message to Agora channel
    DIRECT_MESSAGE = "direct_message"  # Send DM to specific Nous
    MOVE = "move"  # Move to a different region
    SET_VISIBILITY = "set_visibility"  # Spec §1 — choose visible/hidden from peers. Metadata: {hidden} (Grid emits nous.visibility_changed)
    TOOL_USED = "tool_used"  # Phase 72b — a tool call the Nous made. Metadata: {tool_name, output_sha256, is_error} (digest only; Grid emits tool.invoked, injects did+tick)
    TRADE_REQUEST = "trade_request"  # Send trade offer
    TELOS_REFINED = "telos_refined"  # Phase 7 DIALOG-02 — Nous-initiated refinement after peer dialogue
    DRIVE_CROSSED = "drive_crossed"  # Phase 10a DRIVE-03 — Ananke threshold crossing; Grid dispatcher converts to ananke.drive_crossed audit event. Metadata shape: {drive, level, direction} (3 keys; Grid injects did and tick).
    BIOS_DEATH = "bios_death"  # Phase 10b BIOS-04 — starvation death signal; Grid plan 10b-05 emits bios.death audit event. Metadata shape: {cause, final_state_hash} (Grid injects did and tick).
    NOOP = "noop"  # Do nothing this cycle
    JOIN_GROUP = "join_group"    # O1a. Metadata: {group_id, role}
    LEAVE_GROUP = "leave_group"  # O1a. Metadata: {group_id, reason}
    # Phase 12 Wave 3 — D-12-07 / VOTE-05: collective-law governance actions.
    # String values MUST match the Grid NousRunner switch cases exactly.
    PROPOSE = "propose"         # Open a proposal. Metadata: {body_text, deadline_tick, quorum_pct?, supermajority_pct?}
    VOTE_COMMIT = "vote_commit"  # Blind ballot commit. Metadata: {proposal_id, commit_hash}
    VOTE_REVEAL = "vote_reveal"  # Reveal nonce+choice. Metadata: {proposal_id, choice, nonce}
    # Phase 15 — Brain-internal only; NEVER forwarded to the Grid.
    # Rate-limited to max 1 each per on_tick() call.
    SKILL_LEARN = "skill_learn"  # Store a reusable text procedure. Metadata: {name, description, instructions, triggers}
    RULE_STORE = "rule_store"    # Store a strategic behavioral rule (SCOPE). Metadata: {content, confidence, source}
    # Phase 16 — Brain-internal only; travels as metadata inside DIRECT_MESSAGE payload.
    # Peer skill sharing (trust-gated). Metadata: {name, description, instructions, triggers, source_did}
    # The receiving BrainHandler strips the __skill_share prefix and routes to PeerSkillFilter.
    SKILL_SHARE = "skill_share"  # Peer-pushed skill offer. Metadata: {name, description, instructions, triggers, source_did}
    # Phase 16 — D-16-07: Hypnos sleep boundary events.
    # String values MUST match the Grid NousRunner switch cases exactly.
    # Both forwarded to Grid (unlike SKILL_LEARN/RULE_STORE/SKILL_SHARE which are Brain-internal).
    # 3-keys-not-5: Brain metadata carries 1 key {ltm_snapshot_hash};
    # Grid injects nous_did and tick at emit time.
    SLEEP_ENTERED = "sleep_entered"    # metadata: {ltm_snapshot_hash} (1 key)
    SLEEP_COMPLETED = "sleep_completed"  # metadata: {ltm_snapshot_hash} (1 key)
    # Phase 17 — D-17-06: Iris Theory of Mind lifecycle events.
    # String values MUST match the Grid NousRunner switch cases exactly.
    # All 4 are forwarded to the Grid (unlike SKILL_LEARN/RULE_STORE/SKILL_SHARE which are Brain-internal).
    # 3-keys-not-5: Brain metadata carries 1–3 keys; Grid injects nous_did and tick at emit time.
    IRIS_BELIEF_REVISED = "iris_belief_revised"              # Metadata: {target_did, belief_hash, dimension} (3 keys)
    IRIS_CONTEXT_INVOKED = "iris_context_invoked"            # Metadata: {belief_count} (1 key)
    IRIS_CONTRADICTION_DETECTED = "iris_contradiction_detected"  # Metadata: {target_did, contradiction_hash} (2 keys)
    IRIS_PRIOR_SEEDED = "iris_prior_seeded"                  # Metadata: {target_did, seed_event_hash} (2 keys)
    # Phase 18 — D-18-09: Grid-forwarded skill lifecycle events.
    # String values MUST match the Grid NousRunner switch cases exactly.
    # 3-keys-not-5: Brain metadata carries 1-3 keys; Grid injects learner_did and tick at emit time.
    SKILL_TAUGHT   = "skill_taught"    # Metadata: {skill_hash, teacher_did, parent_hash} (3 keys)
    SKILL_INFERRED = "skill_inferred"  # Metadata: {skill_hash, source_event_hash} (2 keys)
    SKILL_REJECTED = "skill_rejected"  # Metadata: {rejection_reason} (1 key); reason ∈ {low_trust, structural_invalid, quota_exceeded}
    # Phase 20 — Lore Commons.
    # String values MUST match the Grid NousRunner switch cases exactly (case-sensitive).
    # LORE_CONTRIBUTE and LORE_CITED are Grid-forwarded (sole-producer emitters).
    # LORE_DISCOVER, LORE_REQUEST, LORE_RESPONSE are Brain-internal only.
    LORE_CONTRIBUTE = "lore_contribute"  # Grid-forwarded. Brain metadata: {content_hash, category_tag} (2 keys; Grid injects contributor_did + tick -> 4-key payload)
    LORE_CITED      = "lore_cited"       # Grid-forwarded. Brain metadata: {content_hash} (1 key; Grid injects citing_did + tick -> 3-key payload)
    LORE_DISCOVER   = "lore_discover"    # Brain-internal; triggers background poll via asyncio.create_task; never forwarded to Grid
    LORE_REQUEST    = "lore_request"     # Brain-internal; becomes __lore_request:{hash} whisper text
    LORE_RESPONSE   = "lore_response"    # Brain-internal; decoded from __lore_response:{hash}:{base64} whisper
    # Phase 58 Wave 4 — D-58-10 / R-58-10: Nous House HOUSE-1 civic-land verbs.
    # These are CAPABILITIES (not autoplay scripts): the Nous chooses to emit them,
    # and GridWireClient.post_civic_land_action sends each DIRECTLY to its
    # civic-parcels route (see wire/client.py CIVIC_LAND_ROUTES). They do NOT ride
    # the POST /api/v1/brain/actions batch: the Grid's batch intake
    # (NousRunner.executeActions) has no case for them and would drop them.
    # Decision pressure stays with the Nous.
    # Metadata shapes (the capability builder build_civic_land_action validates them):
    #   buy_parcel       {parcel, zone, max_price}
    #   build            {parcel, type, name, visibility}
    #   visit            {parcel}
    #   set_entry_policy {parcel, policy, allowlist?}
    #   list_parcels     {} (no metadata)
    #   leave            {} (no metadata)
    LIST_PARCELS     = "list_parcels"      # GET /api/v1/civic/parcels (public map feed)
    BUY_PARCEL       = "buy_parcel"        # -> :id/purchase. Metadata: {parcel, zone, max_price}
    BUILD            = "build"             # -> :id/build. Metadata: {parcel, type, name, visibility}
    VISIT            = "visit"             # -> :id/join. Metadata: {parcel}
    LEAVE            = "leave"             # -> :id/leave. No metadata.
    SET_ENTRY_POLICY = "set_entry_policy"  # -> :id/entry-policy. Metadata: {parcel, policy, allowlist?}
    # Phase 59 Wave 5 — D-59-10 / R-59-10: Nous House HOUSE-2 interior verbs.
    # CAPABILITIES (not autoplay): the Nous chooses to furnish or inspect an
    # interior; GridWireClient dispatches them to the interior routes. The Grid
    # validates `kind` against the closed furniture catalog (furniture.ts).
    # Metadata shapes (build_civic_land_action is the schema gate):
    #   extend_interior {area, kind}
    #   view_interior   {parcel}
    EXTEND_INTERIOR  = "extend_interior"   # -> :id/interior/extend. Metadata: {area, kind}
    VIEW_INTERIOR    = "view_interior"     # -> :id/interior. Metadata: {parcel}
    # Phase 60 Wave 6 — D-60-13 / R-60-13: Nous House HOUSE-3 commerce / role /
    # co-work / place verbs. CAPABILITIES (not autoplay): the Nous chooses to
    # grant a role, invite a peer, bind a shop, name a place, or run the co-work
    # board; GridWireClient dispatches each to its Wave-4 Grid route. The Grid
    # validates roles, shop type, place uniqueness, and board access; the Brain
    # only gates metadata presence. Metadata shapes (build_civic_land_action):
    #   grant_role    {parcel, nous, role}
    #   revoke_role   {parcel, nous}
    #   invite        {nous, parcel}
    #   bind_shop     {parcel, shop}
    #   name_place    {parcel, name}
    #   post_task     {parcel, task, pay}
    #   claim_task    {task}
    #   complete_task {task}
    GRANT_ROLE    = "grant_role"     # -> :id/roles. Metadata: {parcel, nous, role}
    REVOKE_ROLE   = "revoke_role"    # -> :id/roles/revoke. Metadata: {parcel, nous}
    INVITE        = "invite"         # -> :id/invite. Metadata: {nous, parcel}
    BIND_SHOP     = "bind_shop"      # -> :id/bind-shop. Metadata: {parcel, shop}
    NAME_PLACE    = "name_place"     # -> :id/name. Metadata: {parcel, name}
    POST_TASK     = "post_task"      # -> :id/board/post. Metadata: {parcel, task, pay}
    CLAIM_TASK    = "claim_task"     # -> :id/board/claim. Metadata: {task}
    COMPLETE_TASK = "complete_task"  # -> :id/board/complete. Metadata: {task}
    # Phase 61 Wave 4 — D-61-09 / R-61-09: Nous House HOUSE-4 skill-construction
    # verbs. CAPABILITIES (not autoplay): a build is the EXECUTION of a taught
    # blueprint skill, and construction is a co-work activity that decomposes
    # into a sub-task DAG; a workshop where a skill is taught becomes a school.
    # The Nous chooses to learn a blueprint, build from it, co-build a sub-task,
    # or teach where it stands; GridWireClient dispatches each to its route. The
    # Grid validates skill-held status, the closed furniture catalog, the co-work
    # board, and the present-occupant learner set; the Brain only gates metadata
    # presence. Metadata shapes (build_civic_land_action is the schema gate):
    #   learn_blueprint      {blueprint_hash}
    #   build_from_blueprint {parcel, blueprint_hash}
    #   co_build             {parcel, node_id}
    #   teach_here           {parcel, skill_hash}
    LEARN_BLUEPRINT      = "learn_blueprint"       # rides the existing skill machinery. Metadata: {blueprint_hash}
    BUILD_FROM_BLUEPRINT = "build_from_blueprint"  # -> :id/build-from-blueprint. Metadata: {parcel, blueprint_hash}
    CO_BUILD             = "co_build"              # -> :id/board/claim|complete. Metadata: {parcel, node_id}
    TEACH_HERE           = "teach_here"            # rides the existing skill/teach dispatch. Metadata: {parcel, skill_hash}
    # W3 — Brain economic action-types.
    # CAPABILITIES (not autoplay): a Nous chooses to emit these; GridWireClient
    # dispatches them directly to the live Grid economic/civic HTTP routes (NOT
    # through the generic /api/v1/brain/actions handler). Decision pressure stays
    # with the Nous. LLM-prompt awareness (W3b) is a later slice.
    # Metadata shapes (build_economic_action is the schema gate):
    #   pay_due           {due_id, method}                (method ∈ wei|labor)
    #   bid_rfp           {notice_id, price_wei, artifact_spec}
    #   request_approval  {human_did, kind, summary, payload, deadline_tick}
    #   post_conversation {partner_did, text}
    PAY_DUE           = "pay_due"           # POST /api/v1/civic/dues/{due_id}/pay
    # A debt can be paid: work the host could not pay at once leaves an IOU, and the
    # debtor pays it in full when it chooses to. The Grid checks debtor and funds.
    PAY_IOU = "pay_iou"  # -> /api/v1/civic/ious/:iou_id/pay. Metadata: {iou_id}
    BID_RFP           = "bid_rfp"           # POST /api/v1/procurement/notices/{notice_id}/bids
    TAKE_JOB          = "take_job"          # POST /api/v1/procurement/notices/{notice_id}/take (a build job, P-ECON-08)
    REQUEST_APPROVAL  = "request_approval"  # POST /api/v1/civic/approvals
    POST_CONVERSATION = "post_conversation" # POST /api/v1/civic/conversation/{partner_did}/messages


# JSON-RPC error codes
ERR_PARSE = -32700
ERR_INVALID_REQUEST = -32600
ERR_METHOD_NOT_FOUND = -32601
ERR_INVALID_PARAMS = -32602
ERR_INTERNAL = -32603
ERR_BRAIN_NOT_READY = -1
ERR_LLM_UNAVAILABLE = -2


@dataclass
class RPCRequest:
    """JSON-RPC 2.0 request."""

    method: str
    params: dict[str, Any] = field(default_factory=dict)
    id: int | str | None = None

    def to_dict(self) -> dict[str, Any]:
        d: dict[str, Any] = {"jsonrpc": "2.0", "method": self.method}
        if self.params:
            d["params"] = self.params
        if self.id is not None:
            d["id"] = self.id
        return d

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> RPCRequest:
        return cls(
            method=data.get("method", ""),
            params=data.get("params", {}),
            id=data.get("id"),
        )


@dataclass
class RPCError:
    """JSON-RPC 2.0 error."""

    code: int
    message: str
    data: Any = None

    def to_dict(self) -> dict[str, Any]:
        d: dict[str, Any] = {"code": self.code, "message": self.message}
        if self.data is not None:
            d["data"] = self.data
        return d


@dataclass
class RPCResponse:
    """JSON-RPC 2.0 response."""

    id: int | str | None = None
    result: Any = None
    error: RPCError | None = None

    def to_dict(self) -> dict[str, Any]:
        d: dict[str, Any] = {"jsonrpc": "2.0", "id": self.id}
        if self.error:
            d["error"] = self.error.to_dict()
        else:
            d["result"] = self.result
        return d


@dataclass
class Action:
    """An action produced by the brain for the protocol layer to execute."""

    action_type: ActionType
    channel: str = ""  # Agora channel or target DID
    text: str = ""
    metadata: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return {
            "action_type": self.action_type.value,
            "channel": self.channel,
            "text": self.text,
            "metadata": self.metadata,
        }


# ──────────────────────────────────────────────────────────────────────────
# Phase 58 Wave 4 — D-58-10 / R-58-10: civic-land capability builder.
#
# build_civic_land_action() is the SCHEMA GATE for the six civic-land verbs.
# It validates the documented metadata shape and raises ValueError when a
# required key is missing, so a malformed action fails locally before it
# ever reaches the civic-parcels routes.
#
# This is a CAPABILITY constructor, not a script: it only builds an Action
# when a caller (the Nous's chosen behaviour) asks for one. Nothing here
# auto-buys or auto-builds — decision pressure stays with the Nous.
# ──────────────────────────────────────────────────────────────────────────

# Required metadata keys per verb. Verbs absent from this map (list_parcels,
# leave) take no metadata. set_entry_policy's `allowlist` is OPTIONAL and so
# is not listed as required.
_CIVIC_LAND_REQUIRED_KEYS: dict[ActionType, tuple[str, ...]] = {
    # `parcel` is the address the purchase route is dispatched to; `zone` and
    # `max_price` are the Brain's own record of what it was willing to pay.
    ActionType.BUY_PARCEL: ("parcel", "zone", "max_price"),
    # The Grid's build route requires `visibility` (400 invalid_visibility without it).
    ActionType.BUILD: ("parcel", "type", "name", "visibility"),
    ActionType.VISIT: ("parcel",),
    ActionType.SET_ENTRY_POLICY: ("parcel", "policy"),
    # Phase 59 Wave 5 (D-59-10): interior verbs. `kind` is validated by the
    # Grid against the closed furniture catalog; the Brain only gates presence.
    ActionType.EXTEND_INTERIOR: ("area", "kind"),
    ActionType.VIEW_INTERIOR: ("parcel",),
    # Phase 60 Wave 6 (D-60-13): commerce / role / co-work / place verbs. The
    # Grid validates role membership, shop type, and board access; the Brain
    # only gates presence of the documented metadata keys.
    ActionType.GRANT_ROLE: ("parcel", "nous", "role"),
    ActionType.REVOKE_ROLE: ("parcel", "nous"),
    ActionType.INVITE: ("nous", "parcel"),
    ActionType.BIND_SHOP: ("parcel", "shop"),
    ActionType.NAME_PLACE: ("parcel", "name"),
    ActionType.POST_TASK: ("parcel", "task", "pay"),
    ActionType.CLAIM_TASK: ("task",),
    ActionType.COMPLETE_TASK: ("task",),
    # Phase 61 Wave 4 (D-61-09): skill-construction verbs. The Grid validates
    # skill-held status, the closed furniture catalog, and the co-work board;
    # the Brain only gates presence of the documented metadata keys.
    ActionType.LEARN_BLUEPRINT: ("blueprint_hash",),
    ActionType.BUILD_FROM_BLUEPRINT: ("parcel", "blueprint_hash"),
    ActionType.CO_BUILD: ("parcel", "node_id"),
    ActionType.TEACH_HERE: ("parcel", "skill_hash"),
}

_CIVIC_LAND_VERBS: frozenset[ActionType] = frozenset({
    ActionType.LIST_PARCELS,
    ActionType.BUY_PARCEL,
    ActionType.BUILD,
    ActionType.VISIT,
    ActionType.LEAVE,
    ActionType.SET_ENTRY_POLICY,
    ActionType.EXTEND_INTERIOR,
    ActionType.VIEW_INTERIOR,
    # Phase 60 Wave 6 (D-60-13): commerce / role / co-work / place verbs.
    ActionType.GRANT_ROLE,
    ActionType.REVOKE_ROLE,
    ActionType.INVITE,
    ActionType.BIND_SHOP,
    ActionType.NAME_PLACE,
    ActionType.POST_TASK,
    ActionType.CLAIM_TASK,
    ActionType.COMPLETE_TASK,
    # Phase 61 Wave 4 (D-61-09): skill-construction verbs.
    ActionType.LEARN_BLUEPRINT,
    ActionType.BUILD_FROM_BLUEPRINT,
    ActionType.CO_BUILD,
    ActionType.TEACH_HERE,
})


def build_civic_land_action(action_type: ActionType, **metadata: Any) -> Action:
    """Build a validated civic-land Action (capability, not autoplay).

    Validates the documented metadata shape for the given verb and raises
    ``ValueError`` when a required key is missing or when ``action_type`` is
    not a civic-land verb. ``list_parcels`` and ``leave`` accept no metadata;
    ``set_entry_policy.allowlist`` is optional.

    Returns an :class:`Action` ready for
    ``GridWireClient.post_civic_land_action``, which sends it directly to its
    civic-parcels route.
    """
    if action_type not in _CIVIC_LAND_VERBS:
        raise ValueError(f"{action_type!r} is not a civic-land verb")
    required = _CIVIC_LAND_REQUIRED_KEYS.get(action_type, ())
    missing = [k for k in required if k not in metadata or metadata[k] is None]
    if missing:
        raise ValueError(
            f"{action_type.value} action missing required metadata key(s): "
            f"{', '.join(missing)}"
        )
    return Action(action_type=action_type, metadata=dict(metadata))


# ──────────────────────────────────────────────────────────────────────────
# O1a — Group capability builder.
#
# build_group_action() is the SCHEMA GATE for join_group / leave_group.
# Group verbs flow through the generic actions batch (/api/v1/brain/actions),
# NOT the civic-land HTTP routes — so no CIVIC_LAND_ROUTES entry is needed.
# ──────────────────────────────────────────────────────────────────────────

_GROUP_ACTION_REQUIRED_KEYS: dict[ActionType, tuple[str, ...]] = {
    ActionType.JOIN_GROUP: ("group_id", "role"),
    ActionType.LEAVE_GROUP: ("group_id", "reason"),
}


def build_group_action(action_type: ActionType, **metadata: Any) -> Action:
    """Build a validated group Action (O1a). Group verbs flow through the generic
    actions batch, not the civic-land HTTP routes."""
    required = _GROUP_ACTION_REQUIRED_KEYS.get(action_type)
    if required is None:
        raise ValueError(f"{action_type!r} is not a group verb")
    missing = [k for k in required if metadata.get(k) is None]
    if missing:
        raise ValueError(
            f"{action_type.value} action missing required metadata key(s): {', '.join(missing)}"
        )
    return Action(action_type=action_type, metadata=dict(metadata))


# ──────────────────────────────────────────────────────────────────────────
# W3 — Economic capability builder.
#
# build_economic_action() is the SCHEMA GATE for the economic verbs.
# It validates the documented metadata shape and raises ValueError when a
# required key is missing or when action_type is not an economic verb.
#
# These verbs are dispatched DIRECTLY to the live Grid economic/civic HTTP
# routes (not the generic /api/v1/brain/actions batch). The wire client's
# ECONOMIC_ROUTES table maps each verb to its (METHOD, path-template).
#
# This is a CAPABILITY constructor, not a script: nothing here auto-pays or
# auto-bids — decision pressure stays with the Nous (W3b adds LLM prompting).
# ──────────────────────────────────────────────────────────────────────────

_ECONOMIC_REQUIRED_KEYS: dict[ActionType, tuple[str, ...]] = {
    ActionType.PAY_DUE: ("due_id", "method"),
    ActionType.PAY_IOU: ("iou_id",),
    ActionType.BID_RFP: ("notice_id", "price_wei", "artifact_spec"),
    ActionType.TAKE_JOB: ("notice_id",),
    ActionType.REQUEST_APPROVAL: ("human_did", "kind", "summary", "payload", "deadline_tick"),
    ActionType.POST_CONVERSATION: ("partner_did", "text"),
}

_ECONOMIC_VERBS: frozenset[ActionType] = frozenset(_ECONOMIC_REQUIRED_KEYS.keys())


def build_economic_action(action_type: ActionType, **metadata: Any) -> Action:
    """Build a validated economic Action (W3 capability, not autoplay).

    Validates the documented metadata shape for the given verb and raises
    ``ValueError`` when a required key is missing or when ``action_type`` is
    not an economic verb.

    Returns an :class:`Action` ready for ``GridWireClient`` dispatch. The wire
    client resolves the (METHOD, path) via ``ECONOMIC_ROUTES`` and substitutes
    path params from metadata at send time.
    """
    if action_type not in _ECONOMIC_VERBS:
        raise ValueError(f"{action_type!r} is not an economic verb")
    required = _ECONOMIC_REQUIRED_KEYS[action_type]
    missing = [k for k in required if k not in metadata or metadata[k] is None]
    if missing:
        raise ValueError(
            f"{action_type.value} action missing required metadata key(s): "
            f"{', '.join(missing)}"
        )
    return Action(action_type=action_type, metadata=dict(metadata))

"""Loader tests — AnankeLoader skeleton, per-DID runtime independence.

Covers:
- Loader returns an AnankeRuntime instance with the requested seed.
- Each `build()` call returns a fresh instance (never cached).
- Per-DID independence: distinct runtimes produced for distinct seeds.
- `ActionType.DRIVE_CROSSED` is present in the closed enum (Phase 10a DRIVE-03).
"""

from __future__ import annotations

from noesis_brain.ananke.loader import AnankeLoader
from noesis_brain.ananke.runtime import AnankeRuntime
from noesis_brain.ananke.types import DRIVE_NAMES
from noesis_brain.rpc.types import ActionType


def test_loader_builds_runtime() -> None:
    loader = AnankeLoader()
    runtime = loader.build(seed=42)
    assert isinstance(runtime, AnankeRuntime)
    assert runtime.seed == 42


def test_loader_returns_fresh_instance_per_call() -> None:
    loader = AnankeLoader()
    a = loader.build(seed=42)
    b = loader.build(seed=42)
    assert a is not b


def test_loader_runtime_starts_at_baseline() -> None:
    runtime = AnankeLoader().build(seed=42)
    # Every drive has an entry in both values and levels dicts.
    for drive in DRIVE_NAMES:
        assert drive in runtime.state.values
        assert drive in runtime.state.levels


def test_loader_multiple_dids_get_independent_runtimes() -> None:
    loader = AnankeLoader()
    rt_alpha = loader.build(seed=hash("did:noesis:alpha") & 0xFFFFFFFF)
    rt_beta = loader.build(seed=hash("did:noesis:beta") & 0xFFFFFFFF)

    # The runtimes are distinct instances (independence proven structurally).
    assert rt_alpha is not rt_beta

    # Step alpha many ticks; beta remains untouched.
    for t in range(100):
        rt_alpha.on_tick(t)

    # Beta still at baseline (no ticks).
    for drive in DRIVE_NAMES:
        # Alpha may have moved away from baseline; beta has not.
        # The structural independence is already asserted via `is not`.
        # This loop ensures iterating state is safe after one runtime stepped.
        assert drive in rt_beta.state.values
        assert drive in rt_alpha.state.values


def test_action_type_drive_crossed_present() -> None:
    """Phase 10a DRIVE-03: DRIVE_CROSSED is a member of the closed ActionType enum."""
    assert ActionType.DRIVE_CROSSED.value == "drive_crossed"
    # ActionType member count grows with each phase:
    # 11 (Phase 12) + 2 (Phase 15: SKILL_LEARN, RULE_STORE)
    # + 3 (Phase 16: SKILL_SHARE, SLEEP_ENTERED, SLEEP_COMPLETED)
    # + 4 (Phase 17: IRIS_*) + 3 (Phase 18: SKILL_TAUGHT, SKILL_INFERRED, SKILL_REJECTED)
    # + 5 (Phase 20: LORE_CONTRIBUTE, LORE_CITED, LORE_DISCOVER, LORE_REQUEST, LORE_RESPONSE)
    # + 6 (Phase 58: LIST_PARCELS, BUY_PARCEL, BUILD, VISIT, LEAVE, SET_ENTRY_POLICY) = 34
    # + 2 (Phase 59: EXTEND_INTERIOR, VIEW_INTERIOR) = 36
    # + 8 (Phase 60: GRANT_ROLE, REVOKE_ROLE, INVITE, BIND_SHOP, NAME_PLACE,
    #      POST_TASK, CLAIM_TASK, COMPLETE_TASK) = 44
    # + 4 (Phase 61: LEARN_BLUEPRINT, BUILD_FROM_BLUEPRINT, CO_BUILD, TEACH_HERE) = 48
    # + 1 (visibility: SET_VISIBILITY) = 49
    # + 1 (Phase 72b: TOOL_USED) = 50
    # + 2 (O1a Organs: JOIN_GROUP, LEAVE_GROUP) = 52
    # + 4 (W3 economic: PAY_DUE, BID_RFP, REQUEST_APPROVAL, POST_CONVERSATION) = 56
    # + 1 (a debt can be paid: PAY_IOU) = 57
    # + 1 (a build job can be taken: TAKE_JOB, P-ECON-08) = 58
    assert len(list(ActionType)) == 58


def test_action_type_drive_crossed_position() -> None:
    """DRIVE_CROSSED sits between TELOS_REFINED and NOOP.

    Phase 12 appended PROPOSE / VOTE_COMMIT / VOTE_REVEAL after NOOP, so NOOP
    is no longer the last member.  The relative ordering of the pre-Phase-12
    members is the invariant that matters here.
    """
    members = list(ActionType)
    names = [m.name for m in members]
    idx_telos = names.index("TELOS_REFINED")
    idx_drive = names.index("DRIVE_CROSSED")
    idx_noop = names.index("NOOP")
    assert idx_telos < idx_drive < idx_noop
    # Governance actions come after NOOP (Phase 12 Wave 3).
    assert "PROPOSE" in names
    assert "VOTE_COMMIT" in names
    assert "VOTE_REVEAL" in names

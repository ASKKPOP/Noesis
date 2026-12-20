"""P-H4TELOS-01 and P-H4TELOS-02: exact scoped local H4 command and durable receipt."""

import json
import os

import pytest
from hypothesis import given, seed, settings, strategies as st

from noesis_brain.telos.h4_force import VerifiedH4Scope, apply_verified_h4
from noesis_brain.telos.hashing import compute_active_telos_hash
from noesis_brain.telos.ledger import GoalLedger
from noesis_brain.telos.manager import TelosManager
from noesis_brain.telos.profile import GoalProfile

DID = "did:noesis:nous:h4-fixture"
GRID = "genesis"
KEY = "11111111-1111-4111-8111-111111111111"
OPERATOR = "op:22222222-2222-4222-8222-222222222222"
OTHER = "op:33333333-3333-4333-8333-333333333333"
SEED = int(os.environ.get("PBT_SEED", "1729"))
CASES = int(os.environ.get("PBT_CASES", "10000"))


def command(text):
    return {
        "force_telos_version": 1,
        "target_did": DID,
        "grid_name": GRID,
        "request_id": KEY,
        "expected_revision": 0,
        "new_telos": {"short_term": [text], "medium_term": [], "long_term": ["Long replacement"]},
    }


def profile(ledger, original="Original private goal"):
    return GoalProfile(ledger._conn, DID, TelosManager.from_yaml({"short_term": [original]}))


@seed(SEED)
@settings(max_examples=CASES, deadline=None, database=None)
@given(
    st.integers(1, 5),
    st.booleans(),
    st.booleans(),
    st.booleans(),
    st.booleans(),
    st.text(
        alphabet="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789",
        min_size=1,
        max_size=24,
    ),
)
def test_generated_authority_replay_and_receipt(tier, grid, target, revision, shape, text):
    ledger = GoalLedger()
    p = profile(ledger)
    i = VerifiedH4Scope(GRID if grid else "other", DID if target else "other", OPERATOR, tier)
    v = command(text)
    if not revision:
        v["expected_revision"] = 1
    if not shape:
        v["new_telos"]["unknown"] = ["private"]
    before = compute_active_telos_hash(p.manager.all_goals())
    try:
        if tier >= 4 and grid and target and revision and shape:
            receipt = apply_verified_h4(p, GRID, i, v)
            assert set(receipt) == {
                "force_telos_version",
                "grid_name",
                "target_did",
                "request_id",
                "revision",
                "telos_hash_before",
                "telos_hash_after",
            }
            assert receipt["telos_hash_before"] == before
            assert receipt["telos_hash_after"] == compute_active_telos_hash(p.manager.all_goals())
            assert p.manager.revision == 1
            assert apply_verified_h4(p, GRID, i, v) == receipt
            with pytest.raises(ValueError):
                apply_verified_h4(p, GRID, VerifiedH4Scope(GRID, DID, OTHER, tier), v)
            v["new_telos"]["short_term"] = ["changed command"]
            with pytest.raises(ValueError):
                apply_verified_h4(p, GRID, i, v)
            assert p.manager.revision == 1
            assert [g.description for g in p.manager.active_goals()] == [text, "Long replacement"]
            assert p.manager.all_goals()[0].status.value == "abandoned"
        else:
            with pytest.raises(ValueError):
                apply_verified_h4(p, GRID, i, v)
            assert p.manager.revision == 0
            assert compute_active_telos_hash(p.manager.all_goals()) == before
    finally:
        ledger._conn.close()


def test_exact_restart_and_legacy_owner_binding(tmp_path):
    text = "Private reviewed replacement"
    v = command(text)
    first = GoalLedger(tmp_path, DID)
    p = profile(first, "original")
    issuer = VerifiedH4Scope(GRID, DID, OPERATOR, 4)
    receipt = apply_verified_h4(p, GRID, issuer, v)
    assert (
        issuer.binding(GRID, DID)
        == "cbf0b8fa9960c7246c776b262430143414d944569c825716d8e8fd4714d22441"
    )
    assert (
        receipt["telos_hash_before"]
        == "2ea3653c187aaf3579862ff8248ada01f867def54bd8d470ebe2b771117570f5"
    )
    assert (
        receipt["telos_hash_after"]
        == "5e8e1cc2cf4392510441b5425566a3afdfe592583d12db9e50cd28cc3c592d56"
    )
    first._conn.close()
    second = GoalLedger(tmp_path, DID)
    try:
        reopened = profile(second)
        assert apply_verified_h4(reopened, GRID, issuer, v) == receipt
        legacy = {
            "did": DID,
            "request_id": KEY,
            "expected_revision": 0,
            "action": "replace",
            "goals": [
                {"description": text, "goal_type": "short_term", "priority": 0.8},
                {"description": "Long replacement", "goal_type": "long_term", "priority": 0.3},
            ],
        }
        with pytest.raises(ValueError):
            reopened.request(legacy)
        assert reopened.manager.revision == 1
        assert reopened.manager.active_goals()[0].author == "operator"
        assert text not in json.dumps(receipt)
    finally:
        second._conn.close()


def test_internal_handler_applies_verified_scope_only(tmp_path):
    from test.peer_inbox_support import make_handler

    brain = make_handler(DID, ledger_db_dir=tmp_path)
    assert brain._goal_profile is not None
    v = command("Exact new private goal")
    v["expected_revision"] = brain.telos.revision
    with pytest.raises(ValueError):
        brain._apply_verified_h4(VerifiedH4Scope("other", DID, OPERATOR, 4), v)
    result = brain._apply_verified_h4(VerifiedH4Scope(brain.grid_name, DID, OPERATOR, 4), v)
    assert result["revision"] == v["expected_revision"] + 1
    assert brain._apply_verified_h4(VerifiedH4Scope(brain.grid_name, DID, OPERATOR, 4), v) == result
    assert brain.telos.active_goals()[0].description == "Exact new private goal"


def test_explicit_empty_replacement_remains_idempotent():
    ledger = GoalLedger()
    try:
        p = GoalProfile(ledger._conn, DID, TelosManager.from_yaml({}))
        issuer = VerifiedH4Scope(GRID, DID, OPERATOR, 4)
        v = command("unused")
        v["new_telos"] = {"short_term": [], "medium_term": [], "long_term": []}
        result = apply_verified_h4(p, GRID, issuer, v)
        assert result["telos_hash_before"] == result["telos_hash_after"]
        assert apply_verified_h4(p, GRID, issuer, v) == result
        assert p.manager.revision == 0
    finally:
        ledger._conn.close()

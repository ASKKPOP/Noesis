"""P-BONDDUTY-01, P-BONDDUTY-02, P-BONDDUTY-03: actual configured scheduler, durable sponsor receipts."""

from __future__ import annotations
import json
import os
import httpx
import pytest
from hypothesis import given, seed, settings, strategies as st
from noesis_brain.configured_bond_refund import MATURITY, receipt, snapshot, choose
from test.test_configured_civic_duties import Grid, ME, handler, settled, local_pause, local_history

ID = "a" * 32
TYPE_B = "did:noesis:nous:typeb:" + "b" * 16
SEED = int(os.environ.get("PBT_SEED", "1729"))
CASES = int(os.environ.get("PBT_CASES", "1000"))
CASES_REQUIRED = [
    "eligible",
    "wrong-role",
    "unavailable",
    "pause",
    "restart",
    "retry",
    "rollback",
    "alert-delivery",
    "expiry",
    "reconciliation",
    "no-applicable-deadline",
]


def row(id_=ID):
    return {"request_id": id_, "type_b_did": TYPE_B, "amount_wei": "50", "issued_lifetime_tick": 1}


def view(now, bonds, me=ME):
    return {
        "bond_receipt_version": 1,
        "sponsor_civic_did": me,
        "lifetime_tick": now,
        "bonds": bonds,
        "count": len(bonds),
    }


def evidence(bond, now):
    return {
        "bond_receipt_version": 1,
        "request_id": bond["request_id"],
        "sponsor_civic_did": ME,
        "type_b_did": bond["type_b_did"],
        "amount_wei": bond["amount_wei"],
        "refund_lifetime_tick": now,
        "status": "bond_refunded",
    }


@pytest.fixture(scope="module", autouse=True)
def show_seed(pytestconfig):
    pytestconfig.get_terminal_writer().line(f"P-BONDDUTY seed={SEED} cases={CASES}")


@seed(SEED)
@settings(max_examples=CASES, deadline=None, database=None)
@given(st.integers(0, MATURITY * 2), st.integers(1, 2**53 - 1), st.booleans(), st.booleans())
def test_p_bondduty_01_maturity(now, amount, owner, exact):
    b = row()
    b["amount_wei"] = str(amount) if exact else "0" + str(amount)
    assert (
        snapshot(view(now, [b], ME if owner else "did:civic:noesis:other"), ME) is not None
    ) == (now >= MATURITY + 1 and owner and exact)


@seed(SEED)
@settings(max_examples=CASES, deadline=None, database=None)
@given(st.integers(1, 2**53 - 1), st.integers(0, MATURITY * 2), st.booleans(), st.booleans())
def test_p_bondduty_02_exact_receipt(amount, now, owner, exact):
    b = row()
    b["amount_wei"] = str(amount)
    r = evidence(b, now)
    if not owner:
        r["sponsor_civic_did"] = "did:civic:noesis:other"
    if not exact:
        r["amount_wei"] = str(amount + 1)
    assert receipt(r, ME, b, MATURITY + 1) == (now >= MATURITY + 1 and owner and exact)


class BondGrid(Grid):
    def __init__(self):
        super().__init__(iou=True)
        self.values["ious"]["i_owe"] = []
        self.bonds = [row()]
        self.now = MATURITY + 1
        self.bond_mode = "ok"
        self.bond_posts = []
        self.receipts = {}

    def respond(self, req):
        if "/registry/type-b/" not in req.url.path:
            return super().respond(req)
        assert req.headers["authorization"] == "Bearer fixture"
        if req.method == "GET":
            assert req.url.params["bond_cas"] == "1"
            if self.bond_mode in ("wrong-role", "unavailable"):
                return httpx.Response(
                    403 if self.bond_mode == "wrong-role" else 503, json={"error": "unavailable"}
                )
            id_ = req.url.params.get("receipt_request_id")
            if id_:
                return (
                    httpx.Response(200, json=self.receipts[id_])
                    if id_ in self.receipts
                    else httpx.Response(404, json={"error": "bond_receipt_not_found"})
                )
            return httpx.Response(200, json=view(self.now, self.bonds))
        body = json.loads(req.content)
        id_ = req.url.path.split("/")[-2]
        self.bond_posts.append((id_, body))
        b = next(b for b in self.bonds if b["request_id"] == id_)
        assert body == {
            "bond_cas_version": 1,
            "expected_amount_wei": b["amount_wei"],
            "expected_type_b_did": b["type_b_did"],
        }
        if self.bond_mode == "pre-send":
            raise httpx.ConnectError("fixture")
        if self.bond_mode == "refused":
            return httpx.Response(409, json={"error": "eligibility_unverified"})
        self.bonds.remove(b)
        self.receipts[id_] = evidence(b, self.now)
        if self.bond_mode == "lost":
            raise httpx.ReadTimeout("fixture")
        return httpx.Response(201, json=self.receipts[id_])


async def tick(h, t):
    await h.on_tick({"tick": t})
    await settled(h)
    if h._bond_task:
        await h._bond_task


@pytest.mark.asyncio
@pytest.mark.parametrize("case", CASES_REQUIRED)
async def test_stage0_bond_refund(tmp_path, case):
    grid = BondGrid()
    h = handler(tmp_path, grid.wire)
    try:
        if case in ("wrong-role", "unavailable", "alert-delivery"):
            grid.bond_mode = "wrong-role" if case == "wrong-role" else "unavailable"
        elif case == "pause":
            await local_pause(h, True)
        elif case in ("restart", "reconciliation"):
            grid.bond_mode = "lost"
        elif case in ("retry", "rollback"):
            grid.bond_mode = "pre-send"
        elif case == "expiry":
            grid.now = MATURITY
        elif case == "no-applicable-deadline":
            grid.now = 10**12
        await tick(h, 100)
        if case in ("wrong-role", "unavailable", "alert-delivery", "pause", "expiry"):
            assert not grid.bond_posts
            assert any(
                x["task"].startswith("Civic duties paused" if case == "pause" else "Sponsor bond")
                for x in await local_history(h)
            )
        else:
            assert len(grid.bond_posts) == 1
            if case in ("restart", "reconciliation", "retry", "rollback"):
                if case == "rollback":
                    await local_pause(h, True)
                    await tick(h, 110)
                if case in ("restart", "rollback"):
                    h = handler(tmp_path, grid.wire)
                if case == "rollback":
                    await local_pause(h, False)
                grid.bond_mode = "ok"
                grid.now += 50
                await tick(h, 160)
                assert len(grid.bond_posts) == (2 if case in ("retry", "rollback") else 1)
                assert ID in grid.receipts
            assert any(
                x["task"] == "Sponsor bond refund acknowledged" and x["state"] == "done"
                for x in await local_history(h)
            )
        print(f"NOESIS_STAGE0_FIXTURE_PASS registry_type_b_bond_refund {case}")
    finally:
        await grid.client.aclose()


# P-BONDDUTY-03: one uncertain candidate must not starve another.
@pytest.mark.asyncio
async def test_fair_pending_and_changed_candidate(tmp_path):
    grid = BondGrid()
    grid.bonds.append(row("c" * 32))
    h = handler(tmp_path, grid.wire)
    try:
        grid.bond_mode = "refused"
        await tick(h, 100)
        grid.bond_mode = "ok"
        grid.now += 10
        await tick(h, 110)
        assert [p[0] for p in grid.bond_posts] == [ID, "c" * 32]
        grid.bonds[0]["amount_wei"] = "51"
        grid.now += 50
        await tick(h, 160)
        assert len(grid.bond_posts) == 2
    finally:
        await grid.client.aclose()


# P-BONDDUTY-03: generated fair selection under independent cooldowns.
@seed(SEED)
@settings(max_examples=CASES, deadline=None, database=None)
@given(st.integers(0, 10000), st.lists(st.integers(-1, 10000), min_size=2, max_size=20))
def test_fair_choice(now, checks):
    rows = [(row(f"{i:032x}"), 0, checked) for i, checked in enumerate(checks)]
    selected = choose(now, rows)
    eligible = [r for r in rows if r[2] == -1 or now - r[2] >= 50]
    assert selected == (
        sorted(eligible, key=lambda x: (x[2], x[0]["request_id"]))[0] if eligible else None
    )

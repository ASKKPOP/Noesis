"""P-PYTYPEBFINAL-01: actual configured scheduler, durable sponsor receipts."""

from __future__ import annotations
import json
import os
import httpx
import pytest
from hypothesis import given, seed, settings, strategies as st
from noesis_brain.configured_type_b_finalize import (
    operation_key,
    receipt,
    snapshot,
    body as request_body,
    hash_text,
)
from test.test_configured_civic_duties import Grid, ME, handler, settled, local_pause, local_history

MATURITY = 20160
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
    d = dict(
        request_id=id_,
        type_b_did=TYPE_B,
        sponsor_civic_did=ME,
        portal_approval_id="11111111-1111-4111-8111-111111111111",
        brain_key_sha256="c" * 64,
        pq_key_sha256=None,
        filed_lifetime_tick=1,
        eligible_lifetime_tick=MATURITY + 1,
        approval_lifetime_tick=MATURITY + 1,
        bond_amount_wei="50",
    )
    return dict(decision=d, approval_sha256=hash_text(json.dumps(d, separators=(",", ":"))))


def view(now, bonds, me=ME):
    return dict(
        finalization_cas_version=1,
        sponsor_civic_did=me,
        lifetime_tick=now,
        decisions=bonds,
        count=len(bonds),
    )


def evidence(b, now):
    return {
        "receipt": dict(
            finalization_cas_version=1,
            grid_name="genesis",
            sponsor_civic_did=ME,
            operation_key=operation_key(b),
            request_id=b["decision"]["request_id"],
            type_b_did=TYPE_B,
            portal_approval_id=b["decision"]["portal_approval_id"],
            approval_sha256=b["approval_sha256"],
            finalized_lifetime_tick=now,
            status="sponsored",
        )
    }


@pytest.fixture(scope="module", autouse=True)
def show_seed(pytestconfig):
    pytestconfig.get_terminal_writer().line(f"P-PYTYPEBFINAL-01 seed={SEED} cases={CASES}")


# P-PYTYPEBFINAL-01
@seed(SEED)
@settings(max_examples=CASES, deadline=None, database=None)
@given(st.integers(0, MATURITY * 2), st.booleans(), st.booleans())
def test_generated_approval(now, actor, exact):
    b = row()
    v = view(now, [b], ME if actor else "did:civic:noesis:other")
    r = evidence(b, now)
    if not exact:
        v["decisions"][0]["approval_sha256"] = "a" * 64
        r["receipt"]["approval_sha256"] = "a" * 64
    assert (snapshot(v, ME) is not None) == (now >= MATURITY + 1 and actor and exact)
    b = row()
    assert receipt(r, "genesis", ME, b, MATURITY + 1) == (now >= MATURITY + 1 and exact)
    assert not receipt(r, "other-grid", ME, b, MATURITY + 1)


class FinalizeGrid(Grid):
    def __init__(self):
        super().__init__(iou=True)
        self.values["ious"]["i_owe"] = []
        self.bonds = [row()]
        self.now = MATURITY + 1
        self.bond_mode = "ok"
        self.bond_posts = []
        self.receipts = {}

    def respond(self, req):
        if (
            req.url.path != "/api/v1/registry/type-b/sponsor/finalization"
            and not req.url.path.endswith("/finalize")
        ):
            return super().respond(req)
        assert req.headers["authorization"] == "Bearer fixture"
        if req.method == "GET":
            assert req.url.params["finalization_cas"] == "1"
            if self.bond_mode in ("wrong-role", "unavailable"):
                return httpx.Response(
                    403 if self.bond_mode == "wrong-role" else 503, json={"error": "unavailable"}
                )
            id_ = req.url.params.get("receipt_operation_key")
            if id_:
                return (
                    httpx.Response(200, json=self.receipts[id_])
                    if id_ in self.receipts
                    else httpx.Response(404, json={"error": "finalization_receipt_not_found"})
                )
            return httpx.Response(200, json=view(self.now, self.bonds))
        body = json.loads(req.content)
        id_ = req.url.path.split("/")[-2]
        self.bond_posts.append((id_, body))
        b = next(b for b in self.bonds if b["decision"]["request_id"] == id_)
        assert body == request_body(b)
        if self.bond_mode == "pre-send":
            raise httpx.ConnectError("fixture")
        if self.bond_mode == "refused":
            return httpx.Response(409, json={"error": "eligibility_unverified"})
        self.bonds.remove(b)
        self.receipts[operation_key(b)] = evidence(b, self.now)
        if self.bond_mode == "lost":
            raise httpx.ReadTimeout("fixture")
        return httpx.Response(201, json=self.receipts[operation_key(b)])


async def tick(h, t):
    await h.on_tick({"tick": t})
    await settled(h)
    if h._finalize_task:
        await h._finalize_task


@pytest.mark.asyncio
@pytest.mark.parametrize("case", CASES_REQUIRED)
async def test_stage0_type_b_finalize(tmp_path, case):
    grid = FinalizeGrid()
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
                x["task"].startswith(
                    "Civic duties paused" if case == "pause" else "Type B approval"
                )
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
                assert operation_key(row()) in grid.receipts
            assert any(
                x["task"] == "registry_type_b_finalize" and x["state"] == "done"
                for x in await local_history(h)
            )
        print(f"NOESIS_STAGE0_FIXTURE_PASS registry_type_b_finalize {case}")
    finally:
        await grid.client.aclose()

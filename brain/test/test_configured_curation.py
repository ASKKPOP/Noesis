"""P-CURDUTY-01, P-CURDUTY-02, P-CURDUTY-03: actual configured curator caller and owner grant."""

from __future__ import annotations
import hashlib
import json
import os
import uuid
import httpx
import pytest
from aiohttp.test_utils import TestClient, TestServer
from hypothesis import given, seed, settings, strategies as st
from noesis_brain.configured_curation import body, eligible, entry_hash, exact_receipt
from noesis_brain.http.server import BrainHttpServer
from test.test_configured_civic_duties import (
    Grid,
    ME,
    VOTER,
    handler,
    settled,
    local_history,
    local_pause,
)

ID = "11111111-1111-4111-8111-111111111111"
OTHER_ID = "22222222-2222-4222-8222-222222222222"
TERM = {
    "term_key": "33333333-3333-4333-8333-333333333333",
    "start_lifetime_tick": 10,
    "end_lifetime_tick": 20,
}
CATEGORIES = ["cultural", "historical", "observation", "synthesis"]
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
    "near-deadline",
]
SEED = int(os.environ.get("PBT_SEED", "1729"))
CASES = int(os.environ.get("PBT_CASES", "1000"))


def entry(id_=ID):
    title = "Public entry"
    content = "Published content"
    return {
        "entry_id": id_,
        "content_hash": hashlib.sha256((title + "\n" + content).encode()).hexdigest(),
        "title": title,
        "body": content,
        "category": "observation",
        "status": "published",
        "pinned": False,
    }


def view(e, now=15, civic=ME):
    return {
        "curation_cas_version": 1,
        "civic_did": civic,
        "lifetime_tick": now,
        "term": TERM,
        "categories": CATEGORIES,
        "entry": e,
        "entry_sha256": entry_hash(e),
    }


def grant(action="flag", revision=0):
    return {
        "did": VOTER,
        "revision": revision,
        "operation_key": str(uuid.uuid4()),
        "term_key": TERM["term_key"],
        "entry_id": ID,
        "expected_entry_sha256": entry_hash(entry()),
        "action": action,
        "category": "synthesis" if action == "categorize" else None,
        "related_entry_id": OTHER_ID if action == "link" else None,
        "expected_related_sha256": entry_hash(entry(OTHER_ID)) if action == "link" else None,
    }


def after(g, e):
    result = e.copy()
    if g["action"] == "pin":
        result["pinned"] = True
    if g["action"] == "flag":
        result["status"] = "flagged"
    if g["action"] == "categorize":
        result["category"] = g["category"]
    return result


def receipt(g, e, now):
    return {
        **body(g),
        "civic_did": ME,
        "entry_id": g["entry_id"],
        "applied_lifetime_tick": now,
        "result_entry_sha256": entry_hash(after(g, e)),
    }


@pytest.fixture(scope="module", autouse=True)
def seed_line(pytestconfig):
    pytestconfig.get_terminal_writer().line(f"P-CURDUTY seed={SEED} cases={CASES}")


@seed(SEED)
@settings(max_examples=CASES, deadline=None, database=None)
@given(
    st.one_of(st.integers(0, 40), st.integers(0, 10**9)),
    st.booleans(),
    st.booleans(),
    st.sampled_from(["flag", "pin", "categorize", "link"]),
)
def test_current_exact_authority(now, role, fingerprint, action):
    e = entry()
    g = grant(action)
    v = view(e, now, ME if role else "did:civic:noesis:other")
    if not fingerprint:
        g["expected_entry_sha256"] = "0" * 64
    assert eligible(g, v, ME, view(entry(OTHER_ID), now)) == (
        10 <= now < 20 and role and fingerprint
    )


@seed(SEED)
@settings(max_examples=CASES, deadline=None, database=None)
@given(
    st.one_of(st.integers(0, 40), st.integers(0, 10**9)),
    st.booleans(),
    st.booleans(),
    st.sampled_from(["flag", "pin", "categorize", "link"]),
)
def test_exact_curator_receipt(now, owner, exact, action):
    e = entry()
    g = grant(action)
    r = receipt(g, e, now)
    if not owner:
        r["civic_did"] = "did:civic:noesis:other"
    if not exact:
        r["result_entry_sha256"] = "0" * 64
    assert exact_receipt(g, e, TERM, 15, ME, r) == (15 <= now < 20 and owner and exact)


class CuratorGrid(Grid):
    def __init__(self, action="flag"):
        super().__init__(iou=True)
        self.values["ious"]["i_owe"] = []
        self.entries = {ID: entry(), OTHER_ID: entry(OTHER_ID)}
        self.g = grant(action)
        self.now = 15
        self.mode_c = "ok"
        self.posts_c = []
        self.receipts = {}

    def respond(self, req):
        if "/api/v1/library/" not in req.url.path:
            return super().respond(req)
        assert req.headers["authorization"] == "Bearer fixture"
        if req.method == "GET":
            assert req.url.params["curation_cas"] == "1"
            if "receipt_operation_key" in req.url.params:
                k = req.url.params["receipt_operation_key"]
                return (
                    httpx.Response(200, json=self.receipts[k])
                    if k in self.receipts
                    else httpx.Response(404, json={"error": "curation_receipt_not_found"})
                )
            if self.mode_c in ("wrong-role", "unavailable"):
                return httpx.Response(
                    403 if self.mode_c == "wrong-role" else 503, json={"error": "unavailable"}
                )
            return httpx.Response(
                200, json=view(self.entries[req.url.path.rsplit("/", 1)[-1]], self.now)
            )
        b = json.loads(req.content)
        self.posts_c.append(b)
        assert b == body(self.g)
        if self.mode_c == "pre-send":
            raise httpx.ConnectError("fixture")
        e = self.entries[ID]
        r = receipt(self.g, e, self.now)
        self.entries[ID] = after(self.g, e)
        self.receipts[self.g["operation_key"]] = r
        if self.mode_c == "lost":
            raise httpx.ReadTimeout("fixture")
        return httpx.Response(201, json=r)


async def approve(h, g):
    async with TestClient(TestServer(BrainHttpServer(h, "fixture-secret", 0)._app)) as client:
        assert (await client.post("/local/autonomy/curation", json=g)).status == 401
        assert (
            await client.post(
                "/local/autonomy/curation", json=g, headers={"X-Brain-Secret": "fixture-secret"}
            )
        ).status == 200


async def step(h, t):
    await h.on_tick({"tick": t})
    await settled(h)
    if h._curation_task:
        await h._curation_task


@pytest.mark.asyncio
@pytest.mark.parametrize("case", CASES_REQUIRED)
async def test_stage0_library_curate(tmp_path, case):
    grid = CuratorGrid()
    h = handler(tmp_path, grid.wire)
    g = grid.g
    try:
        await approve(h, g)
        if case == "pause":
            await local_pause(h, True)
        elif case in ("wrong-role", "unavailable", "alert-delivery"):
            grid.mode_c = "wrong-role" if case == "wrong-role" else "unavailable"
        elif case in ("restart", "reconciliation"):
            grid.mode_c = "lost"
        elif case in ("retry", "rollback"):
            grid.mode_c = "pre-send"
        elif case == "expiry":
            grid.now = 20
        elif case == "near-deadline":
            grid.now = 19
        await step(h, 100)
        if case in ("pause", "wrong-role", "unavailable", "alert-delivery", "expiry"):
            assert not grid.posts_c
            assert any(
                r["task"].startswith(
                    "Civic duties paused" if case == "pause" else "Library curation"
                )
                for r in await local_history(h)
            )
        else:
            assert len(grid.posts_c) == 1
            if case in ("restart", "reconciliation", "retry", "rollback"):
                if case == "rollback":
                    await local_pause(h, True)
                    await step(h, 110)
                if case in ("restart", "rollback"):
                    h = handler(tmp_path, grid.wire)
                if case == "rollback":
                    await local_pause(h, False)
                    g["revision"] = h.civic_autonomy()["revision"]
                    await approve(h, g)
                grid.mode_c = "ok"
                await step(h, 120)
                assert len(grid.posts_c) == (2 if case in ("retry", "rollback") else 1)
            assert h._curation_journal.load()["phase"] == "done"
        print(f"NOESIS_STAGE0_FIXTURE_PASS library_curate {case}")
    finally:
        await grid.client.aclose()


@pytest.mark.asyncio
@pytest.mark.parametrize("action", ["pin", "categorize", "link"])
async def test_real_other_curator_actions(tmp_path, action):
    grid = CuratorGrid(action)
    h = handler(tmp_path, grid.wire)
    try:
        await approve(h, grid.g)
        await step(h, 100)
        assert h._curation_journal.load()["phase"] == "done"
        assert grid.posts_c == [body(grid.g)]
    finally:
        await grid.client.aclose()


# P-CURDUTY-03: generated receipt sequence acknowledges only its original key.
@seed(SEED)
@settings(max_examples=CASES, deadline=None, database=None)
@given(
    st.lists(
        st.sampled_from(["missing", "key", "payload", "term", "exact"]), min_size=1, max_size=12
    )
)
def test_receipt_sequence(events):
    g = grant()
    e = entry()
    done = False
    for event in events:
        r = receipt(g, e, 15)
        if event == "key":
            r["operation_key"] = str(uuid.uuid4())
        elif event == "payload":
            r["action"] = "pin"
        elif event == "term":
            r["term_key"] = str(uuid.uuid4())
        done = exact_receipt(g, e, TERM, 15, ME, None if event == "missing" else r)
        if done:
            assert event == "exact"
            break
    assert done == ("exact" in events)

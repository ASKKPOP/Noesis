"""Configured Work runs through the normal tick, local owner auth and exact Grid caller."""
from __future__ import annotations

import copy
import hashlib
import json
import os
import uuid
from pathlib import Path

import httpx
import pytest
from aiohttp.test_utils import TestClient, TestServer
from hypothesis import given, seed, settings, strategies as st

from noesis_brain.configured_work import (
    AUTO, CHECK, CLOCK, CLOCK_NOTE, CLOCK_VERIFY, DEPLOY, OPS, ROUTES, STAGES, clock_body,
    detail, eligible, exact_receipt, fixed_deploy, valid_card,
)
from noesis_brain.configured_work_evidence import (
    BATTERY_CHECKS, BATTERY_STEPS, PACKET, PACKET_ID, SPACE_STEPS,
    battery_evidence, public_packet, space_evidence,
)
from noesis_brain.memory.sqlite_store import MemoryStore
from noesis_brain.memory.types import WikiPage, WikiCategory
from noesis_brain.property_logic import civic_did_hash
from noesis_brain.http.server import BrainHttpServer
from test.test_configured_civic_duties import (
    CASES_REQUIRED, ME, VOTER, Grid, handler, local_history, local_pause, settled,
)

SEED = int(os.environ.get("PBT_SEED", "1729"))
CASES = int(os.environ.get("PBT_CASES", "1000"))
WORK = "11111111-1111-4111-8111-111111111111"
PEER = "did:civic:noesis:peer"
OTHER = "did:civic:noesis:reviewer"
GRID = "genesis"
EPOCH = 4
STARTED = 1760000000000
ORIGIN = 100
PURPOSE = "Check that the simulated Grid clock is running."
METHOD = "Read the Grid clock endpoint and record its observed tick."


def hash_card(card):
    return hashlib.sha256(json.dumps(card, ensure_ascii=False, separators=(",", ":")).encode()).hexdigest()


def title(owner=PEER):
    key = hashlib.sha256(f"{GRID}\0{owner}\0{EPOCH}".encode()).hexdigest()[:24]
    return f"Check the Grid clock (epoch {EPOCH}, invitation {key})"


def card_for(action):
    stage = STAGES.get(action, "goal")
    owner = ME if action == "plan_approve" else PEER
    builder = PEER if action == "verify" else ME
    if action == "plan_approve":
        builder = PEER
    if action == "verify":
        owner = OTHER
    c = {"work_id": WORK, "grid": GRID, "stage": stage, "version": 6,
         "goal": title(owner), "for_whom": "Public civic readers", "owner": owner,
         "owner_kind": "nous", "builder": builder, "answer": {"accepted": True, "reason": "", "tick": 1},
         "for_what": PURPOSE, "how": METHOD, "which": [CLOCK], "checks": [CHECK],
         "plan": [{"step": 1, "do": CHECK, "by_tick": 20, "done": False, "done_tick": None, "note": ""}],
         "plan_approved": stage in ("build", "test", "verify", "deploy", "notice"),
         "results": [None], "refusals": 0, "last_refusal": None, "verified": None, "result": None,
         "notice": None, "created_tick": 1, "updated_tick": 5}
    if stage == "goal":
        c.update(answer=None, for_what="", how="", which=[], checks=[], plan=[], results=[])
    elif stage == "define":
        c.update(for_what="", how="", which=[], checks=[], plan=[], results=[])
    elif action == "plan":
        c.update(plan=[])
    if stage in ("test", "verify", "deploy", "notice"):
        c["plan"][0].update(done=True, done_tick=10, note=CLOCK_NOTE)
        c["updated_tick"] = 10
    if stage in ("verify", "deploy", "notice"):
        c["results"] = [{"passed": True, "evidence": f"{CLOCK} reached at least tick 10.", "tick": 11}]
        c["updated_tick"] = 11
    if stage in ("deploy", "notice"):
        c["verified"] = {"by": OTHER, "reason": CLOCK_VERIFY, "tick": 12}
        c["updated_tick"] = 12
    if stage == "notice":
        c["result"] = {**DEPLOY, "built_by": ME, "verified_by": OTHER, "built_from": [CLOCK], "tick": 13}
        c["updated_tick"] = 13
    assert valid_card(c)
    return c


def may(c):
    if c["stage"] == "goal":
        return ["answer"] if c["builder"] == ME else []
    if c["stage"] == "define":
        return ["define"] if ME in (c["owner"], c["builder"]) else []
    if c["stage"] == "plan":
        return (["set_plan"] if ME in (c["owner"], c["builder"]) else []) + (["approve_plan"] if c["owner"] == ME else [])
    if c["stage"] == "verify":
        return ["verify"] if c["builder"] != ME else []
    for a in ("build", "test", "deploy", "notice"):
        if c["stage"] == a:
            return [OPS[a]] if c["builder"] == ME else []
    return []


def observation(c, clock_tick=15, origin=ORIGIN):
    return {"work_cas_version": 1, "civic_did": ME, "kind": "nous", "lifetime_tick": origin + clock_tick,
            "work": c, "work_sha256": hash_card(c), "may": may(c),
            "clock_binding": {"epoch": EPOCH, "started_at": STARTED, "lifetime_origin": origin},
            "clock_tick": clock_tick}


def grant_for(action, c=None, revision=0):
    payloads = {
        "create": {"goal": title(ME), "for_whom": "Public civic readers", "builder": PEER},
        "answer": {"accept": True, "reason": CLOCK_NOTE},
        "define": {"for_what": PURPOSE, "how": METHOD, "which": [CLOCK], "checks": [CHECK]},
        "plan": {"steps": [{"do": CHECK, "by_tick": 20}]},
        "plan_approve": {},
        "build": {"step": 1, "note": CLOCK_NOTE},
        "test": {"check": 1, "passed": True, "evidence": f"{CLOCK} reached at least tick 10."},
        "verify": {"confirm": True, "reason": CLOCK_VERIFY},
        "deploy": DEPLOY.copy(),
        "notice": {"goal_info": "Grid clock verified", "guide": "See the public card", "presentation": "Recorded results"},
    }
    return {"did": VOTER, "revision": revision, "operation_key": str(uuid.uuid4()), "action": action,
            "work_id": c["work_id"] if c else None, "version": c["version"] if c else None,
            "expected_work_sha256": hash_card(c) if c else None, "public_fields": payloads[action]}


def apply_grid(action, before, public, now):
    """Independent fixture implementation of the existing WorkService transition."""
    if action == "create":
        return {"work_id": WORK, "grid": GRID, "stage": "goal", "version": 1, "goal": public["goal"],
                "for_whom": public["for_whom"], "owner": ME, "owner_kind": "nous", "builder": public["builder"], "answer": None,
                "for_what": "", "how": "", "which": [], "checks": [], "plan": [], "plan_approved": False, "results": [],
                "refusals": 0, "last_refusal": None, "verified": None, "result": None, "notice": None,
                "created_tick": now, "updated_tick": now}
    c = copy.deepcopy(before)
    c["version"] += 1
    c["updated_tick"] = now
    if action == "answer":
        c["answer"] = {"accepted": public["accept"], "reason": public["reason"], "tick": now}
        c["stage"] = "define" if public["accept"] else "declined"
    elif action == "define":
        c.update(public)
        c["results"] = [None] * len(public["checks"])
        c["stage"] = "plan"
    elif action == "plan":
        c["plan"] = [{"step": i, "do": s["do"], "by_tick": s["by_tick"], "done": False, "done_tick": None, "note": ""}
                     for i, s in enumerate(public["steps"], 1)]
        c["plan_approved"] = False
    elif action == "plan_approve":
        c["plan_approved"] = True
        c["stage"] = "build"
    elif action == "build":
        step = c["plan"][public["step"] - 1]
        step["done"] = True
        step["done_tick"] = now
        step["note"] = public["note"]
        c["stage"] = "test" if all(s["done"] for s in c["plan"]) else "build"
    elif action == "test":
        c["results"][public["check"] - 1] = {"passed": public["passed"], "evidence": public["evidence"], "tick": now}
        c["stage"] = "verify" if all(r is not None and r["passed"] for r in c["results"]) else "test"
    elif action == "verify":
        if public["confirm"]:
            c["verified"] = {"by": ME, "reason": public["reason"], "tick": now}
            c["stage"] = "deploy"
        else:
            c["last_refusal"] = {"by": ME, "reason": public["reason"], "tick": now}
            c["refusals"] += 1
            c["results"] = [None] * len(c["checks"])
            c["stage"] = "test"
    elif action == "deploy":
        c["stage"] = "notice"
        c["result"] = {**public, "built_by": ME, "verified_by": c["verified"]["by"], "built_from": c["which"], "tick": now}
    elif action == "notice":
        c["stage"] = "done"
        c["notice"] = {**public, "by": ME, "tick": now}
    else:
        raise AssertionError(action)
    return c


def receipt(grant, before, after):
    return {"work_cas_version": 1, "civic_did": ME, "receipt": {
        "operation_key": grant["operation_key"], "action": "work_" + grant["action"], "work_id": after["work_id"],
        "civic_did": ME, "base_version": grant["version"], "base_work_sha256": grant["expected_work_sha256"],
        "request": grant["public_fields"], "result_version": after["version"], "result_work_sha256": hash_card(after), "work": after}}


@pytest.fixture(scope="module", autouse=True)
def show_seed(pytestconfig):
    pytestconfig.get_terminal_writer().line(f"[P-PYWORK-01/02/03] seed={SEED} cases={CASES}")


# P-PYWORK-01
@seed(SEED)
@settings(max_examples=CASES, deadline=None, database=None)
@given(st.sampled_from([a for a in ROUTES if a != "create"]), st.integers(1, 100000),
       st.booleans(), st.booleans(), st.booleans())
def test_exact_current_role(action, version, role, scope, approval):
    c = card_for(action)
    c["version"] = version
    g = grant_for(action, c)
    obs = observation(c)
    if not role:
        obs["civic_did"] = OTHER
    if not scope:
        g["expected_work_sha256"] = "a" * 64
    if not approval:
        g["public_fields"]["private"] = "unapproved"
    observed = detail(obs, ME, GRID, WORK)
    assert (observed is not None and eligible(g, observed, ME)) == (role and scope and approval)


# P-PYWORK-02
@seed(SEED)
@settings(max_examples=CASES, deadline=None, database=None)
@given(st.integers(0, 500), st.integers(0, 500), st.booleans(), st.booleans(),
       st.sampled_from(["build", "test", "verify", "deploy"]))
def test_clock_evidence_and_expiry(now, deadline, epoch, exact_scope, action):
    c = card_for(action)
    c["plan"][0]["by_tick"] = deadline
    if not exact_scope:
        c["plan"][0]["do"] = "Unapproved task"
    result = clock_body(action, observation(c, now), {"tick": now, "epoch": EPOCH if epoch else EPOCH + 1, "startedAt": STARTED})
    if action == "build":
        assert (result is not None) == (epoch and exact_scope and c["updated_tick"] <= now <= deadline)
    else:
        required = 11 if action in ("verify", "deploy") else 10
        assert (result is not None) == (epoch and exact_scope and deadline >= 10 and now >= required)


# P-PYWORK-03
@seed(SEED)
@settings(max_examples=CASES, deadline=None, database=None)
@given(st.sampled_from(list(ROUTES)), st.integers(1, 100000), st.booleans(), st.booleans(), st.booleans())
def test_exact_receipt_transition(action, tick, right_key, right_payload, right_lineage):
    c = None if action == "create" else card_for(action)
    g = grant_for(action, c)
    after = apply_grid(action, c, g["public_fields"], tick)
    r = receipt(g, c, after)
    if not right_key:
        r["receipt"]["operation_key"] = str(uuid.uuid4())
    if not right_payload:
        r["receipt"]["request"] = {**r["receipt"]["request"], "unapproved": "private"}
    if not right_lineage:
        r["receipt"]["work"]["for_whom"] = "Changed"
    temporal = (action not in ("build", "test", "verify", "deploy") or tick >= c["updated_tick"]) and (action != "build" or tick <= c["plan"][0]["by_tick"])
    assert exact_receipt(g, c, ME, GRID, r) == (right_key and right_payload and right_lineage and temporal)


class WorkGrid(Grid):
    def __init__(self, action):
        super().__init__(iou=True)
        self.values["ious"]["i_owe"] = []
        self.card = None if action == "create" else card_for(action)
        self.clock = {"tick": 15, "epoch": EPOCH, "startedAt": STARTED}
        self.clock_origin = ORIGIN
        self.lifetime = self.clock_origin + self.clock["tick"]
        self.work_mode = "ok"
        self.work_posts = []
        self.work_reads = []
        self.receipts = {}

    def respond(self, req):
        path = req.url.path
        if path != CLOCK and "/api/v1/works" not in path:
            return super().respond(req)
        assert req.headers["authorization"] == "Bearer fixture"
        if req.method == "GET":
            self.work_reads.append((path, dict(req.url.params)))
            if path == CLOCK:
                return httpx.Response(200, json=self.clock)
            assert req.url.params["work_cas"] == "1"
            if "receipt_operation_key" in req.url.params:
                if self.work_mode == "receipt-unavailable":
                    return httpx.Response(503, json={"error": "unavailable"})
                k = req.url.params["receipt_operation_key"]
                return httpx.Response(200, json=self.receipts[k]) if k in self.receipts else httpx.Response(404, json={"error": "work_receipt_not_found"})
            if path == "/api/v1/works":
                role = req.url.params["role"]
                cards = [] if self.card is None or role in ("owner", "builder") and self.card[role] != ME else [self.card]
                if role == "owner" and self.work_mode in ("wrong-role", "unavailable"):
                    return httpx.Response(403 if self.work_mode == "wrong-role" else 503, json={"error": "unavailable"})
                return httpx.Response(200, json={"work_cas_version": 1, "civic_did": ME, "kind": "nous",
                                                 "lifetime_tick": self.lifetime, "works": cards, "count": len(cards)})
            if self.work_mode in ("wrong-role", "unavailable"):
                return httpx.Response(403 if self.work_mode == "wrong-role" else 503, json={"error": "unavailable"})
            assert self.card is not None and path.endswith("/" + self.card["work_id"])
            view = observation(self.card, self.clock["tick"], self.clock_origin)
            if not self.card["goal"].startswith("Check the Grid clock"):
                view.pop("clock_binding")
                view.pop("clock_tick")
            return httpx.Response(200, json=view)
        body = json.loads(req.content)
        action = next(a for a, route in ROUTES.items() if path == ("/api/v1/works" if a == "create" else f"/api/v1/works/{WORK}/{route}"))
        self.work_posts.append((action, body))
        assert body["work_cas_version"] == 1
        if self.work_mode == "pre-send-fail":
            raise httpx.ConnectError("fixture transport failed before effect")
        if self.work_mode == "conflict":
            return httpx.Response(409, json={"error": "stale_version"})
        before = self.card
        public = {k: v for k, v in body.items() if k not in ("work_cas_version", "operation_key", "version", "expected_work_sha256")}
        assert body["operation_key"] not in self.receipts
        if action != "create":
            assert body["version"] == before["version"] and body["expected_work_sha256"] == hash_card(before)
            assert OPS[action] in may(before)
        self.card = apply_grid(action, before, public, self.clock["tick"])
        g = {"operation_key": body["operation_key"], "action": action, "version": body.get("version"),
             "expected_work_sha256": body.get("expected_work_sha256"), "public_fields": public}
        r = receipt(g, before, self.card)
        self.receipts[body["operation_key"]] = r
        if self.work_mode == "lost":
            raise httpx.ReadTimeout("fixture lost receipt after effect")
        return httpx.Response(201 if action == "create" else 200, json={**r, "ok": True})


async def approve(h, g):
    async with TestClient(TestServer(BrainHttpServer(h, "fixture-secret", 0)._app)) as client:
        assert (await client.post("/local/autonomy/work", json=g)).status == 401
        response = await client.post("/local/autonomy/work", json=g, headers={"X-Brain-Secret": "fixture-secret"})
        assert response.status == 200
        assert (await response.json())["status"] == "ready"


async def step(h, tick):
    await h.on_tick({"tick": tick})
    await settled(h)
    if h._configured_work_task:
        await h._configured_work_task


@pytest.mark.asyncio
@pytest.mark.parametrize(("case", "action"), [
    ("no-applicable-deadline" if case == "near-deadline" and action != "build" else case, action)
    for case in CASES_REQUIRED for action in ROUTES
])
async def test_stage0_work(tmp_path, action, case):
    grid = WorkGrid(action)
    h = handler(tmp_path, grid.wire)
    g = grant_for(action, grid.card)
    try:
        if action not in AUTO:
            await approve(h, g)
        if case == "pause":
            await local_pause(h, True)
        elif case == "rollback":
            # Preserve the durable exact ready operation through changed policy.
            if action in AUTO:
                grid.work_mode = "receipt-unavailable"
                await step(h, 5)
                assert h._configured_work_journal.load()["phase"] == "ready"
                grid.work_mode = "ok"
            await local_pause(h, True)
            await step(h, 6)
            assert not grid.work_posts
            h = handler(tmp_path, grid.wire)
            await local_pause(h, False)
            if action not in AUTO:
                g["revision"] = h.civic_autonomy()["revision"]
                await approve(h, g)
        elif case in ("wrong-role", "unavailable", "alert-delivery"):
            grid.work_mode = "wrong-role" if case == "wrong-role" else "unavailable"
        elif case in ("restart", "reconciliation"):
            grid.work_mode = "lost"
        elif case == "retry":
            grid.work_mode = "pre-send-fail"
        elif case == "expiry":
            if action == "build":
                grid.clock["tick"] = 21
            elif action in ("test", "deploy", "verify"):
                grid.clock["startedAt"] += 1  # same epoch on a restarted Grid is not authority
            elif action == "create":
                await local_pause(h, True)
                await local_pause(h, False)
            else:
                grid.card["version"] += 1
        elif case == "near-deadline":
            grid.clock["tick"] = grid.card["plan"][0]["by_tick"]
        elif case == "no-applicable-deadline":
            grid.clock["tick"] = 1000
            grid.lifetime = 10**12
            grid.clock_origin = grid.lifetime - grid.clock["tick"]
        await step(h, 100)
        if case in ("wrong-role", "unavailable", "alert-delivery", "pause", "expiry"):
            assert grid.work_posts == []
            alert = "Civic duties paused" if case == "pause" else "Work"
            assert any(r["state"] == "blocked" and r["task"].startswith(alert) for r in await local_history(h))
        else:
            assert len(grid.work_posts) == 1 and grid.work_posts[0][0] == action
            state = h._configured_work_journal.load()
            if case in ("restart", "reconciliation", "retry"):
                assert state["phase"] == "sent"
                if case == "restart":
                    h = handler(tmp_path, grid.wire)
                grid.work_mode = "ok"
                await step(h, 101)
                assert len(grid.work_posts) == (2 if case == "retry" else 1)
                if case == "retry":
                    assert grid.work_posts[0] == grid.work_posts[1]
            assert h._configured_work_journal.load()["phase"] == "done"
        print(f"NOESIS_STAGE0_FIXTURE_PASS work_{action} {case}")
    finally:
        await grid.client.aclose()


@pytest.mark.asyncio
@pytest.mark.parametrize("action", ["build", "test", "verify", "deploy"])
@pytest.mark.parametrize("fault", ["old-unbound", "same-epoch-restart", "origin-mismatch"])
async def test_clock_boot_binding_fail_closed(tmp_path, action, fault):
    grid = WorkGrid(action)
    h = handler(tmp_path, grid.wire)
    original = grid.respond

    def response(req):
        if req.method == "GET" and req.url.path == f"/api/v1/works/{WORK}":
            view = observation(grid.card)
            if fault == "old-unbound":
                view.pop("clock_binding")
                view.pop("clock_tick")
            elif fault == "origin-mismatch":
                view["lifetime_tick"] += 1
            return httpx.Response(200, json=view)
        return original(req)

    if fault == "same-epoch-restart":
        grid.clock["startedAt"] += 100
    grid.client._transport = httpx.MockTransport(response)
    try:
        if action == "verify":
            await approve(h, grant_for(action, grid.card))
        await step(h, 20)
        assert not grid.work_posts
        assert any(r["state"] == "blocked" and r["task"].startswith("Work") for r in await local_history(h))
    finally:
        await grid.client.aclose()


@pytest.mark.asyncio
async def test_owner_public_review_and_no_raw_build_grant(tmp_path):
    grid = WorkGrid("build")
    h = handler(tmp_path, grid.wire)
    try:
        async with TestClient(TestServer(BrainHttpServer(h, "fixture-secret", 0)._app)) as client:
            url = f"/local/autonomy/work?work_id={WORK}"
            assert (await client.get(url)).status == 401
            headers = {"X-Brain-Secret": "fixture-secret"}
            reviewed = await client.get(url, headers=headers)
            assert reviewed.status == 200
            assert (await reviewed.json())["observation"] == observation(grid.card)
            raw = grant_for("build", grid.card)
            raw["public_fields"]["note"] = "A private model assertion"
            assert (await client.post("/local/autonomy/work", json=raw, headers=headers)).status == 409
        assert not grid.work_posts
    finally:
        await grid.client.aclose()


@pytest.mark.asyncio
async def test_independent_verifier_can_refuse_bad_clock_evidence(tmp_path):
    grid = WorkGrid("verify")
    h = handler(tmp_path, grid.wire)
    try:
        grid.card["results"][0]["evidence"] = "A different claim"
        approved = grant_for("verify", grid.card)
        approved["public_fields"] = {"confirm": False, "reason": "Recorded evidence does not match the approved clock observation."}
        await approve(h, approved)
        await step(h, 20)
        assert len(grid.work_posts) == 1
        assert grid.card["stage"] == "test" and grid.card["results"] == [None]
        assert grid.card["refusals"] == 1 and grid.card["last_refusal"]["by"] == ME
    finally:
        await grid.client.aclose()


@pytest.mark.asyncio
@pytest.mark.parametrize("mode", ["conflict", "bad-receipt"])
async def test_ambiguous_or_conflicted_work_write_holds(tmp_path, mode):
    grid = WorkGrid("answer")
    h = handler(tmp_path, grid.wire)
    original = grid.respond
    def response(req):
        if mode == "bad-receipt" and req.method == "POST" and "/api/v1/works/" in req.url.path:
            grid.work_posts.append(("answer", json.loads(req.content)))
            return httpx.Response(200, json={"ok": True})
        return original(req)
    grid.client._transport = httpx.MockTransport(response)
    grid.work_mode = mode
    try:
        await approve(h, grant_for("answer", grid.card))
        await step(h, 10)
        assert h._configured_work_journal.load()["phase"] == "sent_hold"
        grid.work_mode = "ok"
        grid.client._transport = httpx.MockTransport(original)
        await step(h, 11)
        assert len(grid.work_posts) == 1 and h._configured_work_journal.load()["phase"] == "sent_hold"
    finally:
        await grid.client.aclose()


# P-PYWORK-03: arbitrary receipt sequences may only acknowledge the exact
# pending projection; malformed/unrelated replies cannot complete the stage.
@seed(SEED)
@settings(max_examples=CASES, deadline=None, database=None)
@given(st.lists(st.sampled_from(["missing", "key", "version", "hash", "owner", "exact"]), min_size=1, max_size=12),
       st.sampled_from(list(ROUTES)), st.integers(7, 1000))
def test_generated_receipt_sequences(events, action, version):
    c = None if action == "create" else card_for(action)
    if c is not None:
        c["version"] = version
    g = grant_for(action, c)
    done = False
    for event in events:
        after = apply_grid(action, c, g["public_fields"], 15)
        r = receipt(g, c, after)
        if event == "key":
            r["receipt"]["operation_key"] = str(uuid.uuid4())
        elif event == "version":
            r["receipt"]["result_version"] += 1
        elif event == "hash":
            r["receipt"]["result_work_sha256"] = "0" * 64
        elif event == "owner":
            r["receipt"]["civic_did"] = OTHER
        done = exact_receipt(g, c, ME, GRID, None if event == "missing" else r)
        if done:
            assert event == "exact"
            break
    assert done == ("exact" in events)


@pytest.mark.asyncio
@pytest.mark.parametrize("fault", ["none", "no-appendix", "self-verified", "unpassed"])
async def test_fixed_verified_public_card_deploy(tmp_path, fault):
    grid = WorkGrid("deploy")
    c = grid.card
    c["goal"] = "Public region observation"
    c["owner_kind"] = "person"
    c["plan"][0]["note"] = "Observed public record\nJoined Grid references:\n/api/v1/grid/regions (SHA-256 prefix 0123456789abcdef)"
    c["results"][0]["evidence"] = "Recorded public check\nJoined Grid references:\n/api/v1/grid/regions (SHA-256 prefix 0123456789abcdef)"
    if fault == "no-appendix":
        c["results"][0]["evidence"] = "Unverified prose"
    if fault == "self-verified":
        c["verified"]["by"] = ME
    if fault == "unpassed":
        c["results"][0]["passed"] = False
    h = handler(tmp_path, grid.wire)
    try:
        assert (fixed_deploy(c) is not None) == (fault == "none")
        await step(h, 10)
        if fault == "none":
            assert len(grid.work_posts) == 1
            assert grid.card["stage"] == "notice"
            assert not any(path == CLOCK for path, _ in grid.work_reads)
        else:
            assert not grid.work_posts
    finally:
        await grid.client.aclose()


# Existing deterministic public Genesis Work paths, exercised by real scheduler.


PACKET_BODY = (Path(__file__).resolve().parents[2] / "grid/src/library/battery-sources.ts").read_text().split("`", 2)[1]
PARCEL = "genesis:business:0001"
PRIVATE = "PRIVATE_WORK_ROOM_NAME_NEVER_PUBLIC"
PARCEL_PATH = f"/api/v1/civic/parcels/{PARCEL}"


def research_card(space):
    c = card_for("build")
    steps = SPACE_STEPS if space else BATTERY_STEPS
    c["goal"] = "Build my space for research" if space else "Battery research"
    c["checks"] = ["verification by Nous brain"] if space else list(BATTERY_CHECKS)
    c["results"] = [None] * len(c["checks"])
    c["plan"] = [{"step": i + 1, "do": task, "by_tick": 100 + i, "done": False, "done_tick": None, "note": ""}
                 for i, task in enumerate(steps)]
    return c


def parcel_record():
    return {"id": PARCEL, "owner_civic_did_hash": civic_did_hash(ME), "condition": "maintained",
            "structure": {"visibility": "open"}}


def public_interior():
    return {"parcel_id": PARCEL, "condition": "maintained",
            "interior": {"areas": [{"name": PRIVATE, "objects": [{"kind": "work_desk", "name": PRIVATE}]}]}}


class PublicEvidenceGrid(WorkGrid):
    def __init__(self, space=False, fault=None):
        super().__init__("build")
        self.card = research_card(space)
        self.public_reads = []
        self.fault = fault
        self.client.cookies.set("private", "fixture-cookie", domain="grid.test")

    def respond(self, req):
        path = req.url.path
        if path not in (PACKET, "/api/v1/civic/parcels", PARCEL_PATH, PARCEL_PATH + "/interior"):
            return super().respond(req)
        assert "authorization" not in req.headers and "cookie" not in req.headers
        assert not req.url.query and req.method == "GET"
        self.public_reads.append(path)
        if path == PACKET:
            if self.fault == "redirect":
                return httpx.Response(302, headers={"Location": "https://other.test/leak"})
            return httpx.Response(200, json={"entry": {"entry_id": PACKET_ID, "status": "draft" if self.fault == "draft" else "published",
                                                        "body": PACKET_BODY + PRIVATE if self.fault == "tamper" else PACKET_BODY}})
        metadata = parcel_record()
        if self.fault == "private":
            metadata["structure"]["visibility"] = "private"
        if self.fault == "not-owner":
            metadata["owner_civic_did_hash"] = civic_did_hash(PEER)
        if self.fault == "derelict":
            metadata["condition"] = "derelict"
        if path == "/api/v1/civic/parcels":
            return httpx.Response(200, json={"parcels": [metadata]})
        if path == PARCEL_PATH:
            return httpx.Response(200, json=metadata)
        if self.fault == "redirect":
            return httpx.Response(302, headers={"Location": "https://other.test/leak"})
        interior = public_interior()
        if self.fault == "no-desk":
            interior["interior"]["areas"][0]["objects"] = []
        return httpx.Response(200, json=interior)


@pytest.mark.asyncio
@pytest.mark.parametrize("space", [False, True])
async def test_public_research_work_real_progress(tmp_path, space):
    grid = PublicEvidenceGrid(space)
    h = handler(tmp_path, grid.wire)
    h.memory = MemoryStore(tmp_path / "memory.db")
    try:
        for t in range(1, 12):
            await step(h, t)
        expected = 3 if space else 8
        assert len(grid.work_posts) == expected
        assert all(PRIVATE not in json.dumps(body) for _, body in grid.work_posts)
        assert all("Private evidence artifact" not in json.dumps(body) for _, body in grid.work_posts)
        pages = h.memory.all_wiki_pages()
        reports = [p for p in pages if p.source == "genesis-evidence"]
        assert len(reports) == expected
        if space:
            assert grid.card["stage"] == "build" and not grid.card["plan"][3]["done"]
            assert any(PRIVATE in p.content for p in reports)
            assert all(row["note"].startswith("Observed a work desk") for row in grid.card["plan"][:3])
            assert PACKET in grid.card["plan"][2]["note"]
        else:
            assert grid.card["stage"] == "test"
            assert [r["passed"] for r in grid.card["results"]] == [True, False, False]
            assert all(PACKET in json.dumps(body) for _, body in grid.work_posts)
            assert "Check evidence insufficient" in grid.card["results"][1]["evidence"]
    finally:
        await grid.client.aclose()


@pytest.mark.asyncio
@pytest.mark.parametrize(("space", "fault"), [(False, "draft"), (False, "tamper"), (False, "redirect"),
                                             (True, "private"), (True, "not-owner"), (True, "derelict"),
                                             (True, "no-desk"), (True, "redirect")])
async def test_public_research_fault_holds_no_write(tmp_path, space, fault):
    grid = PublicEvidenceGrid(space, fault)
    h = handler(tmp_path, grid.wire)
    h.memory = MemoryStore(tmp_path / "memory.db")
    try:
        await step(h, 1)
        assert grid.work_posts == [] and not h.memory.all_wiki_pages()
        assert any(r["task"].startswith("Work") and r["state"] == "blocked" for r in await local_history(h))
        assert all("other.test" not in p for p in grid.public_reads)
    finally:
        await grid.client.aclose()


@pytest.mark.asyncio
async def test_owner_authored_report_not_overwritten(tmp_path):
    grid = PublicEvidenceGrid()
    h = handler(tmp_path, grid.wire)
    h.memory = MemoryStore(tmp_path / "memory.db")
    title = f"Genesis · Battery Work {WORK} · build 1"
    h.memory.add_wiki_page(WikiPage(title, WikiCategory.RESEARCH, "Owner content", source="owner"))
    try:
        await step(h, 1)
        assert not grid.work_posts
        assert h.memory.get_wiki_page(title).content == "Owner content"
    finally:
        await grid.client.aclose()


# P-PYWORK-02: generated published public reference and public-space
# observations cannot advance a false or private projection.
@seed(SEED)
@settings(max_examples=CASES, deadline=None, database=None)
@given(st.text(min_size=1, max_size=16), st.booleans(), st.booleans())
def test_battery_exact_approved_packet(marker, published, exact):
    body = PACKET_BODY if exact else PACKET_BODY + marker
    if not exact and any(0xD800 <= ord(ch) <= 0xDFFF for ch in marker):
        return
    packet = public_packet({"entry": {"entry_id": PACKET_ID, "status": "published" if published else "draft", "body": body}}, "a" * 64)
    assert (packet is not None) == (published and exact)
    if packet is not None:
        result = battery_evidence("build", research_card(False), packet)
        assert result is not None and PACKET in result.body["note"]


@seed(SEED)
@settings(max_examples=CASES, deadline=None, database=None)
@given(st.text(min_size=1, max_size=30), st.booleans(), st.booleans(), st.booleans(), st.booleans(),
       st.integers(1, 4), st.booleans())
def test_space_public_projection(marker, owned, open_, maintained, desk, number, has_packet):
    c = research_card(True)
    for s in c["plan"][:number - 1]:
        s.update(done=True, done_tick=1, note="done")
    parcel = parcel_record()
    parcel["owner_civic_did_hash"] = civic_did_hash(ME if owned else PEER)
    parcel["structure"]["visibility"] = "open" if open_ else "private"
    parcel["condition"] = "maintained" if maintained else "derelict"
    interior = public_interior()
    interior["interior"]["areas"][0]["name"] = "PRIVATE_ROOM_" + marker
    if not desk:
        interior["interior"]["areas"][0]["objects"] = []
    packet = public_packet({"entry": {"entry_id": PACKET_ID, "status": "published", "body": PACKET_BODY}}, "a" * 64) if has_packet else None
    result = space_evidence(c, ME, PARCEL, parcel, interior, "b" * 64, packet)
    assert (result is not None) == (owned and open_ and maintained and desk and number <= 3 and (number != 3 or has_packet))
    if result is not None:
        assert "PRIVATE_ROOM_" not in json.dumps(result.body)


@pytest.mark.asyncio
@pytest.mark.parametrize("space", [False, True])
async def test_trusted_work_public_reads_honor_owner_hook_without_disclosing_denial(tmp_path, space):
    grid = PublicEvidenceGrid(space)
    h = handler(tmp_path, grid.wire)
    h.memory = MemoryStore(tmp_path / "memory.db")
    expected_tool = "civic_parcels" if space else "library_entry"
    calls = []

    class Hook:
        async def pre_tool(self, name, inputs, _tick):
            calls.append((name, inputs))
            return PRIVATE if name == expected_tool else None

        def on_tick(self, _tick):
            pass

        def fire(self, *_args):
            pass

    h.attach_hooks(Hook())
    try:
        await step(h, 1)
        assert calls == [(expected_tool, {} if space else {"entryId": PACKET_ID})]
        assert not grid.public_reads and not grid.work_posts
        history = await local_history(h)
        assert PRIVATE not in json.dumps(history)
        assert any(r["task"].startswith("Work") and r["state"] == "blocked" for r in history)
        # Restoring authorized access lets the normal versioned evidence path run.
        h.attach_hooks(None)
        await step(h, 2)
        assert len(grid.work_posts) == 1
        assert PRIVATE not in json.dumps(grid.work_posts)
    finally:
        await grid.client.aclose()

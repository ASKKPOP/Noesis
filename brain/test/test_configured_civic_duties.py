"""Actual Python configured autonomy scheduler and exact civic request boundaries."""
from __future__ import annotations

import asyncio
import hashlib
import json
import os
from pathlib import Path
from types import SimpleNamespace

import httpx
import pytest
import yaml
from aiohttp import web
from hypothesis import HealthCheck, example, given, seed, settings, strategies as st

from noesis_brain.governance.configured_duties import Payment, PaymentJournal, decode_proposals, observed_due_paid, scoped_reveal_statuses, select_payment
from noesis_brain.governance.commit_reveal import compute_commit_hash
from noesis_brain.governance.state import CommittedBallot, GovernanceState
from noesis_brain.llm.ollama import OllamaAdapter
from noesis_brain.psyche import load_psyche
from noesis_brain.rpc.handler import BrainHandler
from noesis_brain.telos import TelosManager
from noesis_brain.thymos import ThymosTracker
from noesis_brain.wire.client import GridWireClient

SEED = int(os.environ.get("PBT_SEED", "1729"))
CASES = int(os.environ.get("PBT_CASES", "1000"))
ME = "did:civic:noesis:test"
VOTER = "did:noesis:nous:test"
PEER = "did:civic:noesis:peer"
DUE = "11111111-1111-4111-8111-111111111111"
NONCE = "ab" * 16
SOPHIA = Path(__file__).parent.parent / "data" / "nous" / "sophia.yaml"


def snapshot(balance=100, credit=40, wei=80, labor=30, debt=25, *, denied=False, expired=False):
    return {
        "account": {"civic_did": ME, "balance_wei": str(balance)},
        "credit": {"civic_did": ME, "credit_balance": str(credit)},
        "dues": {"civic_did": ME, "dues": [{"due_id": DUE, "period": "1", "amount_wei": str(wei),
                                           "amount_credit": str(labor), "due_tick": 5, "status": "assessed",
                                           "paid_in": None}], "count": 1, "standing": "denied" if denied else "met",
                 "lifetime_tick": 6 if expired else 5, "obligation_cas_version": 1},
        "ious": {"civic_did": ME, "i_owe": [{"iou_id": "iou:1", "amount_wei": str(debt),
                                            "counterparty_civic_did": PEER, "created_tick": 0}],
                 "owed_to_me": [], "obligation_cas_version": 1},
    }


def reveal_row(pid, nonce=NONCE):
    return {"proposal_id": pid, "status": "reveal", "opened_at_tick": 0, "deadline_tick": 5,
            "reveal_deadline_tick": 20, "commit_count": 1, "reveal_count": 0, "outcome": None,
            "own_commit_hash": compute_commit_hash("yes", nonce, VOTER), "proposal_hash": "a" * 64,
            "body_text": None, "quorum_pct": 50, "supermajority_pct": 60}


def handler(tmp_path, wire, llm=None):
    data = yaml.safe_load(SOPHIA.read_text())
    h = BrainHandler(psyche=load_psyche(data=data), thymos=ThymosTracker.from_yaml(data.get("thymos", {})),
                     telos=TelosManager.from_yaml(data.get("telos", {})), llm=llm, did=VOTER,
                     governance_db_dir=tmp_path, configured_civic=True)
    h._grid_wire_client = wire
    return h


async def settled(h):
    await asyncio.gather(*(task for task in (h._civic_payment_task, h._civic_vote_task, h._civic_reveal_task)
                           if task is not None))


@pytest.fixture(scope="module", autouse=True)
def show_seed(pytestconfig):
    pytestconfig.get_terminal_writer().line(f"[P-PYCD-01/02] seed={SEED} cases={CASES}")


@seed(SEED)
@settings(max_examples=CASES, deadline=None, database=None)
@given(st.integers(0, 1000), st.integers(0, 1000), st.integers(1, 1000),
       st.integers(1, 1000), st.integers(1, 1000), st.booleans(), st.booleans())
@example(balance=0, credit=0, wei=1, labor=1, debt=1, denied=False, expired=False)
def test_p_pycd_01_funded_current_selection(balance, credit, wei, labor, debt, denied, expired):
    values = snapshot(balance, credit, wei, labor, debt, denied=denied, expired=expired)
    result = select_payment(ME, *values.values())
    if not expired and labor <= credit:
        assert result is not None and (result.operation, result.method, result.value) == ("dues_pay", "labor", labor)
    elif not expired and wei <= balance:
        assert result is not None and (result.operation, result.method, result.value) == ("dues_pay", "wei", wei)
    elif not denied and debt <= balance:
        assert result is not None and (result.operation, result.method, result.value) == ("iou_pay", "wei", debt)
    else:
        assert result is None
    values["ious"]["obligation_cas_version"] = True
    assert select_payment(ME, *values.values()) is None


@seed(SEED)
@settings(max_examples=CASES, deadline=None, database=None)
@given(st.integers(1, 1000), st.integers(100, 599), st.booleans())
@example(amt=1, code=200, correct=False)
def test_p_pycd_02_only_exact_receipt(amt, code, correct):
    """P-PYCD-02: only the exact payment receipt acknowledges its amount and identity."""
    values = snapshot(1000, 1000, 1, amt, 1)
    payment = select_payment(ME, *values.values())
    assert payment is not None
    receipt = {"ok": True, "due_id": DUE, "paid_in": "labor", "amount": str(amt if correct else amt+1),
               "civic_did": ME, "obligation_cas_version": 1}
    assert payment.acknowledged(code, receipt) == (correct and code == 200)
    values["dues"]["dues"][0].update(status="paid", paid_in="labor",
                                    amount_credit=str(amt if correct else amt + 1))
    assert observed_due_paid(payment, values["dues"]) == correct
    # Exact immutable direct-debtor receipt is distinct from outstanding list disappearance.
    owed = snapshot(1000, 0, 2000, 1, amt)
    iou = select_payment(ME, *owed.values())
    assert iou is not None and iou.operation == "iou_pay"
    historical = {"obligation_cas_version": 1, "civic_did": ME, "iou_id": "iou:1",
                  "counterparty_civic_did": PEER, "amount_wei": str(amt if correct else amt + 1),
                  "paid_tick": 5, "paid": True}
    assert iou.reconciled_iou(historical) == correct
    assert not iou.reconciled_iou(None)


class Grid:
    def __init__(self, *, iou=False):
        self.values = snapshot(100, 0 if iou else 40, 200 if iou else 80)
        self.posts = []
        self.reads = []
        self.mode = "ok"
        self.proposals = []
        self.current_tick = 5
        self.before_read = None
        self.iou_receipt = None
        self.revealed = set()
        self.wire = GridWireClient(grid_url="https://grid.test", brain_did=VOTER,
                                   token_manager=SimpleNamespace(get_valid_token=lambda: "fixture", _civic_did=ME))
        self.client = httpx.AsyncClient(transport=httpx.MockTransport(self.respond))
        self.wire._independent_client = self.client
        self.wire._client = self.client

    def respond(self, request):
        assert request.headers.get("authorization") == "Bearer fixture"
        path = request.url.path
        if request.method == "GET":
            self.reads.append(path)
            if self.before_read is not None:
                self.before_read(path)
            key = path.rsplit("/", 1)[-1]
            if key in self.values:
                if self.mode == "unavailable":
                    return httpx.Response(503)
                if self.mode == "wrong-role":
                    return httpx.Response(403)
                if key in ("dues", "ious"):
                    assert request.url.params.get("obligation_cas") == "1"
                if key == "ious" and "receipt_iou_id" in request.url.params:
                    assert request.url.params["receipt_iou_id"] == "iou:1"
                    return httpx.Response(200, json=self.iou_receipt) if self.iou_receipt else httpx.Response(404)
                return httpx.Response(200, json=self.values[key])
            if key == "proposals":
                if self.mode == "unavailable":
                    return httpx.Response(503)
                if self.mode == "wrong-role":
                    return httpx.Response(403)
                if request.url.params.get("commit_self") == "1":
                    assert request.headers["x-noesis-independent-ballot"] == "1"
                    return httpx.Response(200, json={"proposals": self.proposals, "commit_self_version": 1,
                                                     "voter_did": VOTER, "civic_did": ME, "current_tick": self.current_tick})
                return httpx.Response(200, json={"proposals": self.proposals})
            return httpx.Response(200, json={})
        body = json.loads(request.content)
        if path == "/api/v1/brain/actions":
            assert all(action["action_type"] == "noop" for action in body["actions"])
            return httpx.Response(200, json={})
        self.posts.append((path, body))
        if self.mode == "pre-send-failed":
            raise httpx.ConnectError("synthetic failure before effect")
        if path.endswith("/pay") and "/dues/" in path:
            due = self.values["dues"]["dues"][0]
            assert body["expected_civic_did"] == ME and body["obligation_cas_version"] == 1
            due["status"], due["paid_in"] = "paid", body["method"]
            receipt = {"ok": True, "due_id": DUE, "paid_in": body["method"], "amount": body["expected_amount"],
                       "civic_did": ME, "obligation_cas_version": 1}
        elif path.endswith("/pay"):
            assert body["expected_counterparty"] == PEER
            self.values["ious"]["i_owe"] = []
            receipt = {"paid": True, "iou_id": "iou:1", "amount_wei": body["expected_amount"],
                       "counterparty_civic_did": PEER, "civic_did": ME, "obligation_cas_version": 1}
            self.iou_receipt = {**receipt, "paid_tick": 5}
        elif path.endswith("/commit"):
            assert body["expected_proposal_hash"] == self.proposals[0]["proposal_hash"]
            self.proposals[0].update(own_commit_hash=body["commit_hash"], body_text=None, commit_count=1)
            receipt = {"commit_self_version": 1, "voter_did": VOTER, "civic_did": ME,
                       "proposal_id": self.proposals[0]["proposal_id"], "proposal_hash": body["expected_proposal_hash"],
                       "commit_hash": body["commit_hash"]}
        elif path.endswith("/reveal"):
            pid = path.split("/")[-3]
            if pid in self.revealed:
                return httpx.Response(409, json={"error": "already_revealed"})
            assert body == {"choice": "yes", "nonce": NONCE}
            self.revealed.add(pid)
            receipt = {}
        else:
            return httpx.Response(200, json={})
        if self.mode == "lost":
            raise httpx.ReadTimeout("synthetic lost receipt")
        return httpx.Response(201 if path.endswith("/commit") else 200, json=receipt)


@pytest.mark.asyncio
@pytest.mark.parametrize("iou", [False, True])
async def test_configured_payment_exact_wire_and_lost_receipt(tmp_path, iou):
    grid = Grid(iou=iou)
    grid.mode = "lost"
    h = handler(tmp_path, grid.wire)
    await h.on_tick({"tick": 50})
    await settled(h)
    assert len(grid.posts) == 1
    assert grid.posts[0][0].endswith("/ious/iou:1/pay" if iou else f"/dues/{DUE}/pay")
    assert h.civic_autonomy()["history"][-1]["state"] in ("dispatch_recorded", "blocked")
    # Restart and retry from the live snapshots, never from a queued mutation.
    restarted = handler(tmp_path, grid.wire)
    await restarted.on_tick({"tick": 100})
    await settled(restarted)
    assert len(grid.posts) == 1
    assert any("reconciled" in row["task"] and row["state"] == "done" for row in restarted.civic_autonomy()["history"])
    await grid.client.aclose()


@pytest.mark.asyncio
async def test_configured_pause_during_read_and_restart(tmp_path):
    grid = Grid()
    h = handler(tmp_path, grid.wire)
    def pause_once(path):
        if path.endswith("/credit") and not h.civic_autonomy()["paused"]:
            assert h.change_civic_pause(VOTER, 0, True)
    grid.before_read = pause_once
    await h.on_tick({"tick": 50})
    await settled(h)
    assert not grid.posts
    restarted = handler(tmp_path, grid.wire)
    assert restarted.civic_autonomy()["paused"]
    assert not restarted.change_civic_pause(VOTER, 0, False)  # stale revision
    await restarted.on_tick({"tick": 100})
    await settled(restarted)
    assert not grid.posts
    grid.before_read = None
    assert restarted.change_civic_pause(VOTER, 1, False)
    await restarted.on_tick({"tick": 150})
    await settled(restarted)
    assert len(grid.posts) == 1
    await grid.client.aclose()


@pytest.mark.asyncio
async def test_configured_informed_ballot_is_durable_and_does_not_retry(tmp_path):
    grid = Grid(iou=True)
    grid.values["ious"]["i_owe"] = []
    text = "Independent civic proposal."
    digest = hashlib.sha256(text.encode()).hexdigest()
    grid.proposals = [{"proposal_id": "p1", "status": "open", "opened_at_tick": 0, "deadline_tick": 5,
                       "reveal_deadline_tick": 20, "commit_count": 0, "reveal_count": 0, "outcome": None,
                       "own_commit_hash": None, "proposal_hash": digest, "body_text": text,
                       "quorum_pct": 50, "supermajority_pct": 60}]
    assert decode_proposals({"proposals": grid.proposals, "commit_self_version": 1, "voter_did": VOTER,
                             "civic_did": ME, "current_tick": 5}, VOTER, ME) is not None
    prompts = []
    async def local(req):
        payload = await req.json()
        prompts.append(payload)
        assert len(payload["messages"]) == 2 and "tools" not in payload
        assert json.loads(payload["messages"][1]["content"])["body_text"] == text
        return web.json_response({"message": {"content": '{"choice":"yes"}'}})
    app = web.Application()
    async def show_model(_):
        return web.json_response({"model_info": {"general.architecture": "fixture"}})
    app.router.add_post("/api/show", show_model)
    app.router.add_post("/api/chat", local)
    runner = web.AppRunner(app)
    await runner.setup()
    site = web.TCPSite(runner, "127.0.0.1", 0)
    await site.start()
    port = runner.addresses[0][1]
    model = OllamaAdapter(base_url=f"http://127.0.0.1:{port}")
    h = handler(tmp_path, grid.wire, model)
    grid.mode = "lost"
    try:
        await h.on_tick({"tick": 5})
        await settled(h)
        assert len(prompts) == 1
        assert len(grid.posts) == 1 and grid.posts[0][0].endswith("/commit")
        ballot = GovernanceState(tmp_path / "ballots.json").recall("p1")
        assert ballot is not None and ballot.choice == "yes"
        assert grid.posts[0][1]["commit_hash"] == compute_commit_hash("yes", ballot.nonce, VOTER)
        assert "nonce" not in grid.posts[0][1]
        assert any(a["state"] == "done" for a in h.civic_autonomy()["history"])
        restarted = handler(tmp_path, grid.wire, model)
        await restarted.on_tick({"tick": 6})
        await settled(restarted)
        assert len(grid.posts) == 1
    finally:
        await runner.cleanup()
        await model._client.aclose()
        await grid.client.aclose()


@pytest.mark.asyncio
@pytest.mark.parametrize("name, metadata, expected_show", [
    ("qwen3:cloud", {"model_info": {"arch": "test"}}, 0),
    ("qwen3:4b-cloud", {"model_info": {"arch": "test"}}, 0),
    ("renamed-local", {"model_info": {"arch": "test"}, "remote_host": "https://cloud.invalid"}, 1),
    ("renamed-local", {"model_info": {"arch": "test"}, "remote_model": "upstream"}, 1),
    ("unknown-local", {}, 1),
])
async def test_private_ballot_does_not_send_to_cloud_or_unverified_model(name, metadata, expected_show):
    shown = []
    prompts = []
    async def show(req):
        shown.append(await req.json())
        return web.json_response(metadata)
    async def chat(req):
        prompts.append(await req.json())
        return web.json_response({"message": {"content": '{"choice":"yes"}'}})
    app = web.Application()
    app.router.add_post("/api/show", show)
    app.router.add_post("/api/chat", chat)
    runner = web.AppRunner(app)
    await runner.setup()
    await web.TCPSite(runner, "127.0.0.1", 0).start()
    model = OllamaAdapter(model=name, base_url=f"http://127.0.0.1:{runner.addresses[0][1]}")
    try:
        assert await model.generate_private_ballot("synthetic restricted proposal") is None
        assert shown == [{"model": name}] * expected_show
        assert not prompts
    finally:
        await model._client.aclose()
        await runner.cleanup()


def test_corrupt_ballot_file_cannot_reserve(tmp_path):
    path = tmp_path / "ballots.json"
    path.write_text("bad json")
    state = GovernanceState(path)
    assert not state.reserve_commit("p1", CommittedBallot("yes", NONCE))
    assert path.read_text() == "bad json"


@pytest.mark.asyncio
async def test_configured_reveal_uses_actual_saved_valid_ballot(tmp_path):
    grid = Grid(iou=True)
    grid.values["ious"]["i_owe"] = []
    grid.current_tick = 19
    grid.proposals = [reveal_row("p1"), reveal_row("p2", "cd" * 16), reveal_row("p3", "cd" * 16)]
    h = handler(tmp_path, grid.wire)
    h._governance_state.remember("p1", "yes", NONCE)
    h._governance_state.remember("p2", "yes", "invalid")
    h._governance_state.remember("p3", "yes", NONCE)
    await h.on_tick({"tick": 50})
    await settled(h)
    assert grid.posts == [("/api/v1/governance/proposals/p1/ballots/reveal", {"choice": "yes", "nonce": NONCE})]
    reopened = GovernanceState(tmp_path / "ballots.json")
    assert reopened.recall("p1") is None and reopened.recall("p2") is not None and reopened.recall("p3") is not None
    await grid.client.aclose()


@seed(SEED)
@settings(max_examples=CASES, deadline=None, database=None)
@given(st.text(alphabet=st.characters(blacklist_categories=("Cs",)), min_size=1, max_size=30),
       st.integers(0, 10), st.integers(0, 10), st.booleans(), st.booleans(), st.booleans())
@example(text="proposal", revision=1, observed=0, paused=False, same_grid=True, correct_hash=True)
def test_p_pycd_03_informed_view_and_authority(text, revision, observed, paused, same_grid, correct_hash):
    digest = hashlib.sha256(text.encode()).hexdigest()
    row = {"proposal_id": "p1", "status": "open", "opened_at_tick": 0, "deadline_tick": 5,
           "reveal_deadline_tick": 20, "commit_count": 0, "reveal_count": 0, "outcome": None,
           "own_commit_hash": None, "proposal_hash": digest if correct_hash else "f" * 64,
           "body_text": text, "quorum_pct": 50, "supermajority_pct": 60}
    view = {"proposals": [row], "commit_self_version": 1, "voter_did": VOTER,
            "civic_did": ME, "current_tick": 5}
    assert (decode_proposals(view, VOTER, ME) is not None) == correct_hash
    reveal = reveal_row("p1", NONCE if correct_hash else "cd" * 16)
    view.update(proposals=[reveal], current_tick=19)
    assert scoped_reveal_statuses(view, VOTER, ME, {"p1": CommittedBallot("yes", NONCE)}) == (
        {"p1": "reveal"} if correct_hash else {"p1": "hold"}
    )

    view["current_tick"] = 20 + revision
    assert scoped_reveal_statuses(view, VOTER, ME, {"p1": CommittedBallot("yes", NONCE)}) == (
        {"p1": "expired"} if revision > 0 else ({"p1": "reveal"} if correct_hash else {"p1": "hold"})
    )

    # P-PYCD-03: actual revision and identity guard used after model work and at authenticated send.
    # Only this guard's inputs are populated; the method neither reads disk nor calls Grid.
    h = BrainHandler.__new__(BrainHandler)
    wire = object()
    h._configured_civic = True
    h._civic_mode = "automatic"
    h._civic_paused = paused
    h._civic_revision = revision
    h._grid_wire_client = wire if same_grid else object()
    assert h._civic_current(wire, observed) == (not paused and revision == observed and same_grid)


@pytest.mark.asyncio
async def test_configured_iou_disappearance_without_exact_receipt_holds_pending(tmp_path):
    grid = Grid(iou=True)
    grid.mode = "lost"
    h = handler(tmp_path, grid.wire)
    await h.on_tick({"tick": 50})
    await settled(h)
    assert len(grid.posts) == 1
    # A disappearance alone proves nothing about a direct settlement.
    grid.iou_receipt = None
    reopened = handler(tmp_path, grid.wire)
    await reopened.on_tick({"tick": 100})
    await settled(reopened)
    assert len(grid.posts) == 1
    assert reopened._civic_payments.load() is not None
    assert any("uncertain" in row["task"] for row in reopened.civic_autonomy()["history"])
    await grid.client.aclose()


@pytest.mark.asyncio
async def test_uncertain_iou_does_not_block_newly_funded_due(tmp_path):
    grid = Grid(iou=True)
    grid.mode = "pre-send-failed"
    h = handler(tmp_path, grid.wire)
    await h.on_tick({"tick": 50})
    await settled(h)
    assert len(grid.posts) == 1 and "/ious/" in grid.posts[0][0]
    bound = h._civic_payments.load()
    assert bound is not None and bound.operation == "iou_pay"
    grid.values["credit"]["credit_balance"] = "40"
    grid.mode = "ok"
    h = handler(tmp_path, grid.wire)
    await h.on_tick({"tick": 100})
    await settled(h)
    assert len(grid.posts) == 2 and "/dues/" in grid.posts[1][0]
    assert h._civic_payments.load_all() == (bound,)
    await h.on_tick({"tick": 150})
    await settled(h)
    assert len(grid.posts) == 3 and grid.posts[2] == grid.posts[0]
    assert h._civic_payments.load_all() == ()
    await grid.client.aclose()


# Real scheduler fixtures with an authenticated local operator and actual wire
# transport. "rollback" is the configured policy's pause/restore roundtrip.
# No release activation is implied by these individual fixtures.
CASES_REQUIRED = ["eligible", "wrong-role", "unavailable", "pause", "restart",
                  "retry", "rollback", "alert-delivery", "expiry", "reconciliation", "near-deadline"]


async def local_pause(h, paused):
    from aiohttp.test_utils import TestClient, TestServer
    from noesis_brain.http.server import BrainHttpServer
    secret = "fixture-secret"
    async with TestClient(TestServer(BrainHttpServer(h, secret, 0)._app)) as client:
        assert (await client.get("/local/autonomy")).status == 401
        before = h.civic_autonomy()
        response = await client.post("/local/autonomy", headers={"X-Brain-Secret": secret},
                                     json={"did": VOTER, "revision": before["revision"], "paused": paused})
        assert response.status == 200
        assert (await response.json())["paused"] == paused
        stale = await client.post("/local/autonomy", headers={"X-Brain-Secret": secret},
                                  json={"did": VOTER, "revision": before["revision"], "paused": not paused})
        assert stale.status == 409


async def local_history(h):
    from aiohttp.test_utils import TestClient, TestServer
    from noesis_brain.http.server import BrainHttpServer
    secret = "fixture-secret"
    async with TestClient(TestServer(BrainHttpServer(h, secret, 0)._app)) as client:
        assert (await client.get("/local/autonomy")).status == 401
        response = await client.get("/local/autonomy", headers={"X-Brain-Secret": secret})
        assert response.status == 200
        return (await response.json())["history"]


async def tick(h, value):
    await h.on_tick({"tick": value})
    await settled(h)


@pytest.mark.parametrize("case", CASES_REQUIRED)
@pytest.mark.asyncio
async def test_stage0_dues_pay(tmp_path, case):
    grid = Grid()
    grid.values["ious"]["i_owe"] = []
    h = handler(tmp_path, grid.wire)
    try:
        if case == "eligible":
            grid.values["dues"]["lifetime_tick"] = 4
        elif case in ("wrong-role", "unavailable", "alert-delivery"):
            grid.mode = "wrong-role" if case == "wrong-role" else "unavailable"
        elif case == "pause":
            await local_pause(h, True)
        elif case in ("restart", "reconciliation"):
            grid.mode = "lost"
        elif case == "retry":
            grid.mode = "pre-send-failed"
        elif case == "rollback":
            grid.mode = "pre-send-failed"
            await tick(h, 50)
            assert len(grid.posts) == 1 and h._civic_payments.load() is not None
            await local_pause(h, True)
            await tick(h, 75)
            assert len(grid.posts) == 1
            # Reload the durable policy then restore the prior enabled owner state
            # at a fresh revision, preserving the exact unpaid projection.
            h = handler(tmp_path, grid.wire)
            assert h.civic_autonomy()["paused"] and h._civic_payments.load() is not None
            await local_pause(h, False)
            grid.mode = "ok"
        elif case == "expiry":
            grid.values["dues"]["lifetime_tick"] = 6
        await tick(h, 100)
        if case in ("wrong-role", "unavailable", "pause", "alert-delivery", "expiry"):
            assert not grid.posts
            assert any(row["state"] == "blocked" for row in await local_history(h))
        else:
            assert len(grid.posts) == (2 if case == "rollback" else 1)
            if case == "rollback":
                assert grid.posts[0] == grid.posts[1]
            assert grid.posts[0][0] == f"/api/v1/civic/dues/{DUE}/pay"
            assert grid.posts[0][1] == {"method": "labor", "expected_amount": "30",
                                        "expected_civic_did": ME, "obligation_cas_version": 1}
            if case in ("restart", "reconciliation"):
                assert h._civic_payments.load() is not None
                # Restart preserved the pending exact payment and authoritative Grid paid state.
                if case == "restart":
                    h = handler(tmp_path, grid.wire)
                grid.mode = "ok"
                await tick(h, 150)
                assert len(grid.posts) == 1
                assert h._civic_payments.load() is None
                assert any("reconciled" in row["task"] and row["state"] == "done" for row in await local_history(h))
            elif case == "retry":
                count = grid.reads.count("/api/v1/civic/dues")
                assert h._civic_payments.load() is not None
                grid.mode = "ok"
                await tick(h, 150)
                assert len(grid.posts) == 2 and grid.posts[0] == grid.posts[1]
                assert grid.reads.count("/api/v1/civic/dues") > count
                assert h._civic_payments.load() is None
            else:
                assert h._civic_payments.load() is None
                assert any(row["state"] == "done" for row in await local_history(h))
        # Local configured-policy rollback preserves the exact durable unpaid obligation.
        # Paired Stage 0 cutover rollback remains a separate activation verification.
        print(f"NOESIS_STAGE0_FIXTURE_PASS dues_pay {case}")
    finally:
        await grid.client.aclose()


@pytest.mark.parametrize("case", CASES_REQUIRED)
@pytest.mark.asyncio
async def test_stage0_governance_ballot_reveal(tmp_path, case):
    grid = Grid(iou=True)
    grid.values["ious"]["i_owe"] = []
    grid.current_tick = 19
    grid.proposals = [reveal_row("p1")]
    h = handler(tmp_path, grid.wire)
    h._governance_state.remember("p1", "yes", NONCE)
    try:
        if case in ("wrong-role", "unavailable", "alert-delivery"):
            grid.mode = "wrong-role" if case == "wrong-role" else "unavailable"
        elif case == "pause":
            await local_pause(h, True)
        elif case == "restart":
            h = handler(tmp_path, grid.wire)
        elif case == "retry":
            grid.mode = "pre-send-failed"
        elif case == "reconciliation":
            grid.mode = "lost"
        elif case == "rollback":
            await local_pause(h, True)
            await tick(h, 10)
            assert not grid.posts
            h = handler(tmp_path, grid.wire)
            assert h.civic_autonomy()["paused"] and h._governance_state.recall("p1") == CommittedBallot("yes", NONCE)
            await local_pause(h, False)
        elif case == "expiry":
            grid.current_tick = 21
        await tick(h, 19 if case == "near-deadline" else 20)
        if case in ("wrong-role", "unavailable", "pause", "alert-delivery", "expiry"):
            assert not grid.posts
            assert any(row["state"] == "blocked" for row in await local_history(h))
            assert h._governance_state.recall("p1") == CommittedBallot("yes", NONCE)
            if case == "expiry":
                assert any("expired" in row["task"] for row in await local_history(h))
                grid.proposals = []
                await tick(h, 30)
                assert h._governance_state.recall("p1") is None
                assert not grid.posts
        else:
            assert grid.posts == [("/api/v1/governance/proposals/p1/ballots/reveal", {"choice": "yes", "nonce": NONCE})]
            if case in ("retry", "reconciliation"):
                assert h._governance_state.recall("p1") is not None
                grid.mode = "ok"
                await tick(h, 30)
                assert len(grid.posts) == 2 and grid.posts[0] == grid.posts[1]
            assert h._governance_state.recall("p1") is None
            assert GovernanceState(tmp_path / "ballots.json").recall("p1") is None
            assert any(row["state"] == "done" for row in await local_history(h))
        # Configured-policy rollback only; paired Stage 0 cutover tested separately.
        print(f"NOESIS_STAGE0_FIXTURE_PASS governance_ballot_reveal {case}")
    finally:
        await grid.client.aclose()


@pytest.mark.parametrize("case", [*CASES_REQUIRED[:-1], "no-applicable-deadline"])
@pytest.mark.asyncio
async def test_stage0_iou_pay(tmp_path, case):
    grid = Grid(iou=True)
    h = handler(tmp_path, grid.wire)
    try:
        if case in ("wrong-role", "unavailable", "alert-delivery"):
            grid.mode = "wrong-role" if case == "wrong-role" else "unavailable"
        elif case == "pause":
            await local_pause(h, True)
        elif case in ("restart", "reconciliation", "expiry"):
            grid.mode = "lost"
        elif case == "retry":
            grid.mode = "pre-send-failed"
        elif case == "rollback":
            grid.mode = "pre-send-failed"
            await tick(h, 50)
            assert len(grid.posts) == 1 and h._civic_payments.load() is not None
            await local_pause(h, True)
            await tick(h, 75)
            assert len(grid.posts) == 1
            h = handler(tmp_path, grid.wire)
            assert h.civic_autonomy()["paused"] and h._civic_payments.load() is not None
            await local_pause(h, False)
            grid.mode = "ok"
        await tick(h, 100)
        if case in ("wrong-role", "unavailable", "pause", "alert-delivery"):
            assert not grid.posts
            assert any(row["state"] == "blocked" for row in await local_history(h))
        else:
            assert grid.posts == [("/api/v1/civic/ious/iou:1/pay",
                                  {"expected_amount": "25", "expected_civic_did": ME,
                                   "expected_counterparty": PEER, "obligation_cas_version": 1})] * (2 if case == "rollback" else 1)
            if case in ("restart", "reconciliation", "expiry"):
                assert h._civic_payments.load() is not None
                if case == "restart":
                    h = handler(tmp_path, grid.wire)
                if case == "expiry":
                    # No deadline is attached to an IOU. A vanished obligation without
                    # settlement authority is ineligible rather than inferred paid.
                    grid.iou_receipt = None
                grid.mode = "ok"
                await tick(h, 150)
                assert len(grid.posts) == 1
                if case == "expiry":
                    assert h._civic_payments.load() is not None
                    assert any(row["state"] == "blocked" for row in await local_history(h))
                else:
                    assert h._civic_payments.load() is None
                    assert any("reconciled" in row["task"] and row["state"] == "done" for row in await local_history(h))
            elif case == "retry":
                assert h._civic_payments.load() is not None
                grid.mode = "ok"
                await tick(h, 150)
                assert len(grid.posts) == 2 and grid.posts[0] == grid.posts[1]
                assert h._civic_payments.load() is None
            else:
                assert h._civic_payments.load() is None
                assert any(row["state"] == "done" for row in await local_history(h))
        print(f"NOESIS_STAGE0_FIXTURE_PASS iou_pay {case}")
    finally:
        await grid.client.aclose()


@pytest.mark.parametrize("case", CASES_REQUIRED)
@pytest.mark.asyncio
async def test_stage0_governance_ballot_commit(tmp_path, case):
    grid = Grid(iou=True)
    grid.values["ious"]["i_owe"] = []
    text = "A proposal not containing private home instructions."
    digest = hashlib.sha256(text.encode()).hexdigest()
    grid.proposals = [{"proposal_id": "p1", "status": "open", "opened_at_tick": 0,
                       "deadline_tick": 5, "reveal_deadline_tick": 20, "commit_count": 0, "reveal_count": 0,
                       "outcome": None, "own_commit_hash": None, "proposal_hash": digest, "body_text": text,
                       "quorum_pct": 50, "supermajority_pct": 60}]
    prompts = []
    async def local(req):
        payload = await req.json()
        prompts.append(payload)
        assert len(payload["messages"]) == 2 and "tools" not in payload
        assert json.loads(payload["messages"][1]["content"])["body_text"] == text
        if case == "expiry":
            grid.current_tick = 6
            grid.proposals[0].update(status="reveal", body_text=None)
        if case == "pause":
            # Change owner authority while a valid local decision is in flight.
            await local_pause(h, True)
        return web.json_response({"message": {"content": '{"choice":"yes"}'}})
    app = web.Application()
    async def show_model(_):
        return web.json_response({"model_info": {"general.architecture": "fixture"}})
    app.router.add_post("/api/show", show_model)
    app.router.add_post("/api/chat", local)
    runner = web.AppRunner(app)
    await runner.setup()
    site = web.TCPSite(runner, "127.0.0.1", 0)
    await site.start()
    model = OllamaAdapter(base_url=f"http://127.0.0.1:{runner.addresses[0][1]}")
    h = handler(tmp_path, grid.wire, model)
    try:
        if case in ("wrong-role", "unavailable", "alert-delivery"):
            grid.mode = "wrong-role" if case == "wrong-role" else "unavailable"
        elif case in ("restart", "reconciliation"):
            grid.mode = "lost"
        elif case == "retry":
            grid.mode = "pre-send-failed"
        elif case == "rollback":
            grid.mode = "lost"
            await tick(h, 3)
            assert len(grid.posts) == 1 and h._governance_state.recall("p1") is not None
            await local_pause(h, True)
            await tick(h, 4)
            assert len(grid.posts) == 1
            saved = h._governance_state.recall("p1")
            h = handler(tmp_path, grid.wire, model)
            assert h.civic_autonomy()["paused"] and h._governance_state.recall("p1") == saved
            await local_pause(h, False)
            grid.mode = "ok"
        elif case == "eligible":
            grid.current_tick = 4
        await tick(h, 5)
        if case in ("wrong-role", "unavailable", "pause", "expiry", "alert-delivery"):
            assert not grid.posts
            assert not h._governance_state.all_committed()
            assert any(row["state"] == "blocked" for row in await local_history(h))
        else:
            assert len(grid.posts) == 1 and grid.posts[0][0].endswith("/commit")
            ballot = h._governance_state.recall("p1")
            assert ballot is not None and ballot.choice == "yes"
            assert grid.posts[0][1] == {"voter_did": VOTER, "commit_hash": compute_commit_hash("yes", ballot.nonce, VOTER),
                                       "expected_proposal_hash": digest, "commit_self_version": 1}
            if case in ("restart", "retry", "reconciliation"):
                if case == "restart":
                    h = handler(tmp_path, grid.wire, model)
                grid.mode = "ok"
                await tick(h, 6)
                assert len(grid.posts) == 1 and len(prompts) == 1
                assert h._governance_state.recall("p1") == ballot
            if case == "retry":
                assert any(row["state"] == "dispatch_recorded" for row in await local_history(h))
            else:
                assert any(row["state"] == "done" for row in await local_history(h))
        print(f"NOESIS_STAGE0_FIXTURE_PASS governance_ballot_commit {case}")
    finally:
        await runner.cleanup()
        await model._client.aclose()
        await grid.client.aclose()


@pytest.fixture
def pending_journal(tmp_path):
    initial = Payment("dues_pay", DUE, "labor", 30, ME)
    journal = PaymentJournal(tmp_path / "civic-payment-pending.json")
    assert journal.reserve(initial)
    return journal, initial


@seed(SEED)
@settings(max_examples=CASES, deadline=None, database=None,
          suppress_health_check=[HealthCheck.function_scoped_fixture])
@given(st.integers(1, 1000), st.sampled_from(["labor", "wei"]), st.booleans())
@example(value=30, method="labor", other=False)
@example(value=31, method="labor", other=False)
def test_p_pycd_04_pending_projection_cannot_be_replaced(pending_journal, value, method, other):
    # P-PYCD-04: mismatched projections may never overwrite the durable pending payment.
    journal, initial = pending_journal
    candidate = Payment("dues_pay", DUE, method, value, PEER if other else ME)
    assert journal.reserve(candidate) == (candidate == initial)
    if candidate != initial:
        assert not journal.complete(candidate)
    # Reload the actual owner-only record each generated step. Failed alternatives
    # cannot replace it; successful receipt/settlement reconciliation is exercised
    # by the live configured handler fixtures.
    assert PaymentJournal(journal.path).load() == initial


@seed(SEED)
@settings(max_examples=CASES, deadline=None, database=None,
          suppress_health_check=[HealthCheck.function_scoped_fixture])
@given(st.integers(1, 1000), st.integers(2, 1000))
def test_p_pycd_04_independent_pending_keys(pending_journal, value, number):
    journal, initial = pending_journal
    other = Payment("iou_pay", f"iou:{number}", "wei", value, ME, PEER)
    assert journal.reserve(other)
    assert set(journal.load_all()) == {initial, other}
    assert journal.complete(other)
    assert journal.load_all() == (initial,)

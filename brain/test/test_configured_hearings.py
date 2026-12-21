"""Configured runtime and authenticated disclosure transport, exact hearing source."""

import asyncio
import json
import os
import httpx
import pytest
from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer
from hypothesis import given, settings, seed, strategies as st
from noesis_brain.governance.configured_hearings import SYSTEM, canonical, digest, valid, receipt
from noesis_brain.http.server import BrainHttpServer
from noesis_brain.llm.ollama import OllamaAdapter
from test.test_configured_civic_duties import Grid, ME, handler, local_history

SESSION = "11111111-1111-4111-8111-111111111111"
BILL = "22222222-2222-4222-8222-222222222222"
PROPOSAL = "33333333-3333-4333-8333-333333333333"
STATEMENT = "I support this exact bill as written."
PUBLIC = '{"action":"open_deck","deck":2}'


def proposal(kind):
    bill = {
        "bill_id": BILL,
        "grid_name": "genesis",
        "author_civic_did_hash": digest(ME),
        "title": "Open deck",
        "title_hash": digest("Open deck"),
        "body_text": PUBLIC,
        "body_hash": digest(PUBLIC),
        "category": "zoning",
        "created_at_tick": 5,
    }
    candidate = {
        "session_id": SESSION,
        "bill": bill,
        "bill_sha256": digest(canonical(bill)),
        "opened_tick": 10,
        "deadline_tick": 20,
        "closed_tick": 21 if kind == "proposal" else None,
    }
    return {"candidate": candidate, "hearing_sha256": digest(canonical(candidate))}


def result_receipt(kind, key, p):
    base = {
        "action": "session_argument" if kind == "argument" else "governance_propose",
        "civic_did": ME,
        "operation_key": key,
        "session_id": SESSION,
        "hearing_sha256": p["hearing_sha256"],
    }
    return {
        **base,
        **(
            {"argument_sha256": digest(STATEMENT), "posted_tick": 20}
            if kind == "argument"
            else {
                "proposal_id": PROPOSAL,
                "proposal_sha256": digest(PUBLIC),
                "opened_tick": 99,
                "deadline_tick": 109,
            }
        ),
    }


class HearingGrid(Grid):
    def __init__(self, case, kind):
        super().__init__(iou=True)
        self.case = case
        self.kind = kind
        self.attempts = []
        self.receipt = None
        self.expired = False

    def respond(self, req):
        path = req.url.path
        if (
            path
            not in (
                "/api/v1/polis/bills",
                f"/api/v1/gov/session/{SESSION}/argument",
                "/api/v1/governance/proposals",
            )
            or req.method == "GET"
            and path == "/api/v1/governance/proposals"
        ):
            return super().respond(req)
        assert req.headers["authorization"] == "Bearer fixture"
        base = {"hearing_cas_version": 1, "civic_did": ME}
        if req.method == "GET":
            assert req.url.params["hearing_cas"] == self.kind
            if self.case == "wrong-role":
                return httpx.Response(403, json={})
            if self.case == "unavailable":
                return httpx.Response(503, json={})
            if "receipt_operation_key" in req.url.params:
                assert req.url.params["receipt_operation_key"] == self.attempts[0]["operation_key"]
                return (
                    httpx.Response(200, json={**base, "receipt": self.receipt})
                    if self.receipt
                    else httpx.Response(404, json={"error": "hearing_receipt_not_found"})
                )
            current = (
                20
                if self.kind == "argument" and self.case == "near-deadline"
                else (15 if self.kind == "argument" else 99)
            )
            return httpx.Response(
                200,
                json={
                    **base,
                    "kind": "nous",
                    "current_tick": current,
                    "candidates": [] if self.expired or self.receipt else [proposal(self.kind)],
                },
            )
        body = json.loads(req.content)
        assert self.h._hearing_journal.load()[0]["state"] == "pending"
        assert body == {
            "hearing_cas_version": 1,
            "operation_key": body["operation_key"],
            "expected_hearing_sha256": proposal(self.kind)["hearing_sha256"],
            **(
                {"argument": STATEMENT}
                if self.kind == "argument"
                else {"session_id": SESSION, "body_text": PUBLIC}
            ),
        }
        assert path == (
            f"/api/v1/gov/session/{SESSION}/argument"
            if self.kind == "argument"
            else "/api/v1/governance/proposals"
        )
        self.attempts.append(body)
        if self.case == "retry":
            return httpx.Response(409, json={})
        self.receipt = result_receipt(self.kind, body["operation_key"], proposal(self.kind))
        if self.case in ("restart", "reconciliation"):
            raise httpx.ReadTimeout("synthetic receipt loss")
        return httpx.Response(201, json={**base, "ok": True, "receipt": self.receipt})


CASES = (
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
)


@pytest.mark.parametrize(
    "case,kind",
    [
        (c, k)
        for k in ("argument", "proposal")
        for c in (*CASES, "near-deadline" if k == "argument" else "no-applicable-deadline")
    ],
)
@pytest.mark.asyncio
async def test_stage0_hearing(tmp_path, case, kind):
    grid = HearingGrid(case, kind)

    async def show(_):
        return web.json_response({"model_info": {"general.architecture": "fixture"}})

    async def chat(req):
        payload = await req.json()
        assert payload["messages"][0]["content"] == SYSTEM and "tools" not in payload
        assert json.loads(payload["messages"][1]["content"]) == {
            "workflow": kind,
            "hearing": proposal(kind),
        }
        if case == "pause":
            assert grid.h.change_civic_pause(grid.h.did, grid.h._civic_revision, True)
        return web.json_response(
            {
                "message": {
                    "content": "invalid"
                    if case == "alert-delivery"
                    else json.dumps({"choice": "support" if kind == "argument" else "propose"})
                }
            }
        )

    app = web.Application()
    app.router.add_post("/api/show", show)
    app.router.add_post("/api/chat", chat)
    runner = web.AppRunner(app)
    await runner.setup()
    site = web.TCPSite(runner, "127.0.0.1", 0)
    await site.start()
    model = OllamaAdapter(base_url=f"http://127.0.0.1:{runner.addresses[0][1]}")
    grid.h = handler(tmp_path, grid.wire, model)
    offset = 12 if kind == "argument" else 37

    async def fire(tick):
        grid.h._last_econ_tick = tick
        grid.h._last_social_tick = tick
        grid.h._last_reveal_tick = tick
        grid.h._start_configured_civic(tick)
        await asyncio.gather(
            *(t for t in (grid.h._hearing_task, grid.h._procurement_task) if t is not None)
        )

    secret = {"X-Brain-Secret": "owner"}
    path = "/local/autonomy/hearing"
    try:
        await fire(offset)
        assert not grid.attempts
        if case in ("wrong-role", "unavailable", "alert-delivery"):
            assert not grid.h._hearing_journal.load()
            assert any(
                "hearing" in r["task"].lower() and r["state"] == "blocked"
                for r in await local_history(grid.h)
            )
        elif case == "pause":
            assert grid.h._civic_paused and not grid.h._hearing_journal.load()
        else:
            async with TestClient(TestServer(BrainHttpServer(grid.h, "owner", 0)._app)) as client:
                assert (await client.get(path)).status == 401
                response = await client.get(path, headers=secret)
                assert response.status == 200
                review = await response.json()
                job = review["jobs"][0]
                assert job["state"] == "review"
                command = {
                    "did": review["did"],
                    "revision": review["revision"],
                    "operation_key": job["operation_key"],
                    "hearing_sha256": job["proposal"]["hearing_sha256"],
                    "approve": True,
                }
                assert (
                    await client.post(
                        path, headers=secret, json={**command, "hearing_sha256": "f" * 64}
                    )
                ).status == 409
                assert (await client.post(path, headers=secret, json=command)).status == 200
            if case == "rollback":
                assert grid.h.change_civic_pause(grid.h.did, grid.h._civic_revision, True)
                assert grid.h.change_civic_pause(grid.h.did, grid.h._civic_revision, False)
            if case == "expiry":
                grid.expired = True
            await fire(offset + 50)
            if case == "rollback":
                assert not grid.attempts
            elif case == "expiry":
                assert not grid.attempts and grid.h._hearing_journal.load()[0]["state"] == "expired"
            else:
                assert len(grid.attempts) == 1
                if case in ("restart", "reconciliation"):
                    grid.h = handler(tmp_path, grid.wire, model)
                    await fire(offset + 100)
                    assert (
                        len(grid.attempts) == 1
                        and grid.h._hearing_journal.load()[0]["state"] == "complete"
                    )
                elif case == "retry":
                    await fire(offset + 100)
                    assert (
                        len(grid.attempts) == 1
                        and grid.h._hearing_journal.load()[0]["state"] == "held"
                    )
                else:
                    assert grid.h._hearing_journal.load()[0]["state"] == "complete"
        print(
            f"NOESIS_STAGE0_FIXTURE_PASS {'session_argument' if kind == 'argument' else 'governance_propose'} {case}"
        )
    finally:
        await model._client.aclose()
        await runner.cleanup()
        await grid.client.aclose()


SEED = int(os.environ.get("PBT_SEED", "1729"))
RUNS = int(os.environ.get("PBT_CASES", "1000"))


@pytest.fixture(scope="module", autouse=True)
def show_seed(pytestconfig):
    pytestconfig.get_terminal_writer().line(f"[P-POLISAUTO-03/04] seed={SEED} cases={RUNS}")


@seed(SEED)
@settings(max_examples=RUNS, database=None, deadline=None)
@given(
    st.sampled_from(["argument", "proposal"]), st.booleans(), st.booleans(), st.integers(0, 100000)
)
def test_polis_hearing_generated(kind, changed, caller, posted):
    p = proposal(kind)
    if changed:
        p["candidate"]["bill"]["body_text"] = "private text"
    assert valid(p, "genesis", ME, kind) == (not changed)
    p = proposal(kind)
    key = "44444444-4444-4444-8444-444444444444"
    job = {
        "kind": kind,
        "choice": "support" if kind == "argument" else "propose",
        "civic": ME,
        "operation_key": key,
        "proposal": p,
    }
    r = result_receipt(kind, key, p)
    if caller:
        r["civic_did"] = "other"
    if kind == "argument":
        r["posted_tick"] = posted
    else:
        r["opened_tick"] = posted
        r["deadline_tick"] = posted + 10
    assert receipt({"hearing_cas_version": 1, "civic_did": ME, "receipt": r}, job, False) == (
        not caller and (10 <= posted <= 20 if kind == "argument" else posted >= 21)
    )


def test_duplicate_local_hearing_operation_holds(tmp_path):
    from noesis_brain.governance.configured_hearings import HearingJournal

    journal = HearingJournal(tmp_path / "hearings.json")
    common = {
        "did": "did:noesis:nous:hearing",
        "civic": ME,
        "grid": "genesis",
        "operation_key": "55555555-5555-4555-8555-555555555555",
        "state": "review",
        "revision": 0,
    }
    journal.write(
        [
            {**common, "kind": "argument", "proposal": proposal("argument"), "choice": "support"},
            {**common, "kind": "proposal", "proposal": proposal("proposal"), "choice": "propose"},
        ]
    )
    with pytest.raises(ValueError, match="Duplicate hearing record"):
        journal.load()

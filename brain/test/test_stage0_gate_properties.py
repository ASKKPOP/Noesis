"""P-STAGE0GATE-05: this Brain never sends an act Stage 0 closes to a Nous, whatever menu its Grid offers, and
sends everything else unchanged. PBT_SEED repeats a run; PBT_CASES sets the cases per property (default 1000)."""
from __future__ import annotations

import asyncio
import json
import os
import random
import re
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, MagicMock

import httpx
import pytest
import yaml
from hypothesis import HealthCheck, given, seed, settings, strategies as st

from noesis_brain import stage0_gate
from noesis_brain.llm.types import LLMResponse
from noesis_brain.psyche import load_psyche
from noesis_brain.rpc.handler import BrainHandler
from noesis_brain.rpc.types import ActionType
from noesis_brain.telos import TelosManager
from noesis_brain.thymos import ThymosTracker
from noesis_brain.tools.grid_catalog import GridTools
from noesis_brain.wire.client import GridWireClient
from noesis_brain.wire.queue import WireQueue

SEED = int(os.environ.get("PBT_SEED") or random.SystemRandom().randrange(2**32))
CASES = int(os.environ.get("PBT_CASES") or 1000)
print(f"[pbt] stage0 gate: seed={SEED} cases={CASES}")


def checked(fn: Any) -> Any:
    return seed(SEED)(settings(max_examples=CASES, deadline=None, database=None, suppress_health_check=list(HealthCheck))(fn))


# Written out from the approved report, not read from the table under test.
BLOCKED = """parcel_purchase parcel_build parcel_build_from_blueprint parcel_interior_extend parcel_entry_policy parcel_name
parcel_bind_shop parcel_unbind_shop parcel_give_to_polis parcel_invite parcel_role_grant parcel_role_revoke board_post board_claim
board_complete conversation_inbox_reply conversation_post approval_request act_speak act_direct_message act_set_visibility
act_join_group act_leave_group community_found community_post community_decide community_dissolve library_contribute library_cite
market_create_listing market_bid market_accept_bid market_reject_bid registry_register_business registry_type_b_sponsor
treasury_donate portal_request_grid""".split()
CLOSED_VERBS = ["speak", "direct_message", "set_visibility", "join_group", "leave_group", "trade_request",
                "whisper_send", "skill_taught", "lore_contribute", "lore_cited", "lore_request", "lore_response"]
OPEN_VERBS = ["move", "vote_commit", "vote_reveal", "propose", "tool_used", "noop"]
ROOT = Path(__file__).parent.parent
POLICY = json.loads((ROOT / "src/noesis_brain/tools/stage0_policy.generated.json").read_text())
SOPHIA = yaml.safe_load((ROOT / "data/nous/sophia.yaml").read_text())
PEER = "did:civic:noesis:hermes"


def _wire(answer: Any, queue: WireQueue | None = None) -> tuple[GridWireClient, list[tuple[int, httpx.Request]]]:
    tokens = MagicMock()
    tokens.get_valid_token.return_value = "t"
    wire = GridWireClient(grid_url="https://grid.noesis.test", token_manager=tokens, brain_did="did:noesis:sophia", queue=queue)
    seen: list[tuple[int, httpx.Request]] = []

    def handle(request: httpx.Request) -> httpx.Response:
        status, body = answer(request)
        seen.append((status, request))
        if status == 0:
            raise httpx.ConnectError("down")
        return httpx.Response(status, json=body)

    wire._client = httpx.AsyncClient(transport=httpx.MockTransport(handle))
    return wire, seen


def _sent(seen: list[tuple[int, httpx.Request]]) -> list[tuple[int, str, int]]:
    out = []
    for status, request in seen:
        body = json.loads(request.content)
        for a in [*body.get("actions", []), *(e["payload"] for e in body.get("events", []))]:
            out.append((status, a["action_type"], a["metadata"]["n"]))
    return out


def test_the_table_is_the_reports() -> None:
    assert len(BLOCKED) == 37
    assert sorted(r["name"] for r in POLICY if r["classification"] == "blocked") == sorted(BLOCKED)
    assert stage0_gate._VERBS == set(CLOSED_VERBS)


@checked
@given(st.lists(st.tuples(st.sampled_from(POLICY), st.booleans()), min_size=1, max_size=12))
def test_p_stage0gate_05_any_menu_offers_and_sends_only_what_is_open(picks: list[tuple[dict[str, Any], bool]]) -> None:
    tools, still_open = [], []
    for n, (row, renamed) in enumerate(picks):  # an older Grid offers everything; a renamed tool keeps its route or verb
        method, path = row["route"].split(" ", 1)
        tool = {"name": f"tool_{n}" if renamed else row["name"], "kind": "act", "method": method, "path": path, "input_schema": row["inputSchema"]}
        if row["wireAction"]:
            tool["wire_action"] = row["wireAction"]
        tools.append(tool)
        if row["name"] not in BLOCKED:
            still_open.append(tool["name"])

    async def run() -> None:
        wire, seen = _wire(lambda r: (200, {"tools": tools, "refusals": {}}))
        grid = GridTools(wire)
        await grid.refresh()
        assert [s.name for s in grid.specs()] == list(dict.fromkeys(still_open))
        for row, _ in picks:  # and a request made some other way stops at the door
            if row["name"] in BLOCKED:
                method, path = row["route"].split(" ", 1)
                body = {"tick": 1, "actions": [{"action_type": row["wireAction"]}]} if row["wireAction"] else {}
                status, text = await grid._get(method, re.sub(r":\w+", "x1", path), [], body)
                assert (status, json.loads(text)) == (403, {"error": "stage0_blocked"})
        assert len(seen) == 1  # the catalog read
    asyncio.run(run())


@checked
@given(st.sampled_from([r for r in POLICY if not r["wireAction"]]), st.from_regex(r"[A-Za-z0-9:_-]{1,20}", fullmatch=True))
def test_p_stage0gate_05_a_request_is_refused_exactly_when_its_route_is_blocked(row: dict[str, Any], ident: str) -> None:
    method, route = row["route"].split(" ", 1)
    path = "/".join(ident if part.startswith(":") else part for part in route.split("/"))
    assert stage0_gate.refuses(method, path) is (row["name"] in BLOCKED)
    assert not stage0_gate.refuses("GET", path)
    assert not stage0_gate.refuses("POST", "/api/v1/civic/community-publisher/send")


_verbs = st.lists(st.sampled_from(CLOSED_VERBS + OPEN_VERBS), max_size=6)


@checked
@given(old=_verbs, batches=st.lists(st.tuples(_verbs, st.sampled_from([200, 0, 503, 403])), min_size=1, max_size=5))
def test_p_stage0gate_05_no_closed_act_leaves_live_or_from_an_old_queue(old: list[str], batches: list[tuple[list[str], int]]) -> None:
    async def run() -> None:
        def act(verb: str, n: int) -> dict[str, Any]:
            return {"action_type": verb, "channel": "", "text": "PRIVATE", "metadata": {"n": n}}
        queue = WireQueue(":memory:")
        status = 200
        wire, seen = _wire(lambda r: (status, {}), queue)
        expected = set()
        for n, verb in enumerate(old):  # kept before the rule
            queue.enqueue(brain_did="did:noesis:sophia", tick=0, event_type=verb, payload=act(verb, n))
            expected |= {n} if verb in OPEN_VERBS else set()
        for t, (verbs, status) in enumerate(batches, 1):
            await wire.post_actions([act(v, 100 * t + n) for n, v in enumerate(verbs)], tick=t)
            if status != 403:  # a 403 is final: said and dropped, as before
                expected |= {100 * t + n for n, v in enumerate(verbs) if v in OPEN_VERBS}
        status = 200
        await wire.post_actions([act("noop", 9_999)], tick=99)
        sent = _sent(seen)
        assert all(verb in OPEN_VERBS for _, verb, _ in sent)
        assert {n for s, _, n in sent if s == 200} == expected | {9_999}
        assert queue.size() == 0
    asyncio.run(run())


def _mind(reply: dict[str, Any], proposals: list[dict[str, Any]]) -> tuple[BrainHandler, Any, list[str]]:
    h = BrainHandler(
        psyche=load_psyche(data=SOPHIA), thymos=ThymosTracker.from_yaml(SOPHIA.get("thymos", {})),
        telos=TelosManager.from_yaml(SOPHIA.get("telos", {})), llm=AsyncMock(), did="did:noesis:sophia",
    )
    remembered: list[str] = []
    h.memory = MagicMock()
    h.memory.recent = MagicMock(return_value=[])
    h.memory.record_event = MagicMock(side_effect=lambda **kw: remembered.append(kw["content"]))
    h.llm.generate = AsyncMock(return_value=LLMResponse(text=json.dumps(reply), model="m", provider="mock", usage={}))
    h._cached_peer_weights = {PEER: 0.9}
    h._skill_store = MagicMock()
    h._skill_store.retrieve = MagicMock(return_value=[SimpleNamespace(name="s", description="d", instructions="i", triggers=[], to_prompt_block=lambda: "s")])
    h._lore_store = MagicMock()
    wire = MagicMock(spec=GridWireClient)
    wire.fetch_open_proposals = AsyncMock(return_value=proposals)
    wire.fetch_relationships = AsyncMock(return_value=[{"did": PEER, "warmth": "hot"}])
    wire.fetch_groups_list = AsyncMock(return_value=[{"group_id": "g", "display_name": "G", "domain": "d"}])
    wire.fetch_places = AsyncMock(return_value={"roster": [], "regions": [], "connections": []})
    h._grid_wire_client = wire
    return h, wire, remembered


_reply = st.sampled_from([
    {"action": "message_peer", "peer_did": PEER, "text": "hello"}, {"action": "share_skill", "peer_did": PEER, "skill_name": "s"},
    {"action": "contribute_lore", "title": "t", "content": "c", "category": "observation"}, {"action": "join_group", "group_id": "g"},
    {"action": "vote", "proposal_id": "p1", "choice": "yes"}, {"action": "none"},
])


@checked
@given(reply=_reply, vote_open=st.booleans(), tick=st.integers(1000, 2000))
def test_p_stage0gate_05_a_cycle_asks_for_and_remembers_only_open_acts(reply: dict[str, Any], vote_open: bool, tick: int) -> None:
    async def run() -> None:
        proposals = [{"proposal_id": "p1", "status": "open", "deadline_tick": 5000}] if vote_open else []
        h, wire, remembered = _mind(reply, proposals)
        await h._run_social_cycle(tick)
        assert h.llm.generate.await_count == int(vote_open)  # no ballot to cast: no model time
        if vote_open:
            prompt = h.llm.generate.await_args[0][0]
            assert re.findall(r'"action": "(\w+)"', prompt) == ["vote", "none"]
        voted = vote_open and reply["action"] == "vote"
        assert [a.action_type for a in h._pending_actions] == ([ActionType.VOTE_COMMIT] if voted else [])
        assert remembered == (["Committed my ballot on proposal p1"] if voted else [])
        h._lore_store.add.assert_not_called()

        h, wire, remembered = _mind({"action": "speak", "text": "hello"}, [])
        await h._run_decision_cycle(tick)
        assert '"speak"' not in h.llm.generate.await_args[0][0]
        h._property_cycle_enabled = True
        assert not h._should_run_conversation_cycle(tick) and not h._should_run_property_cycle(tick)
        assert remembered == []
    asyncio.run(run())


def test_off_the_grid_it_may_still_want_to_say_something() -> None:
    h, _, remembered = _mind({"action": "speak", "text": "hello"}, [])
    h._grid_wire_client = None
    asyncio.run(h._run_decision_cycle(1000))
    assert '"speak"' in h.llm.generate.await_args[0][0]
    assert remembered == ['Wanted to say: "hello"']


@pytest.mark.parametrize("table", ["_TOOLS", "_VERBS", "_ROUTES"])
def test_the_checks_can_fail(table: str, monkeypatch: pytest.MonkeyPatch) -> None:
    """Emptying any one table lets something through that the properties above would see."""
    monkeypatch.setattr(stage0_gate, table, frozenset() if table != "_ROUTES" else ())
    leaks = [not stage0_gate.refuses_tool({"name": "act_speak"}), not stage0_gate.refuses_verb("speak"),
             not stage0_gate.refuses("POST", "/api/v1/civic/parcels/x/build")]
    assert any(leaks)

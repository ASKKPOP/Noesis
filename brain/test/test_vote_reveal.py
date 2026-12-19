"""D-VOTE-01 — the Brain reveals a ballot it holds when the Grid says the time has
come (status 'reveal'), keeps it on disk across a restart, and keeps it until the
Grid has taken it. P-VOTE-05.
"""
import asyncio
import stat
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock

import httpx
import pytest
import yaml

from noesis_brain.governance.state import CommittedBallot, GovernanceState
from noesis_brain.psyche import load_psyche
from noesis_brain.rpc.handler import BrainHandler
from noesis_brain.telos import TelosManager
from noesis_brain.thymos import ThymosTracker
from noesis_brain.wire.client import GridWireClient

SOPHIA_YAML = Path(__file__).parent.parent / "data" / "nous" / "sophia.yaml"
NONCE = "ab" * 16
OPEN = {"proposal_id": "prop-1", "status": "open", "deadline_tick": 100}
REVEAL = {"proposal_id": "prop-1", "status": "reveal", "deadline_tick": 100}


def _handler(data_dir=None, wire=None) -> BrainHandler:
    with open(SOPHIA_YAML) as f:
        data = yaml.safe_load(f)
    h = BrainHandler(
        psyche=load_psyche(data=data),
        thymos=ThymosTracker.from_yaml(data.get("thymos", {})),
        telos=TelosManager.from_yaml(data.get("telos", {})),
        llm=None,  # revealing needs no model
        did="did:noesis:sophia",
        governance_db_dir=data_dir,
    )
    h._grid_wire_client = wire
    return h


def _wire(listed, taken=True):
    w = MagicMock()
    w.fetch_proposal_list = AsyncMock(return_value=listed)
    w.reveal_ballot = AsyncMock(return_value=taken)
    return w


def reserved_ballot(pid, choice, nonce):
    state = GovernanceState()
    state.remember(pid, choice, nonce)
    reservation = state.reserve_reveal(pid, state.recall(pid), "reveal")
    assert reservation is not None
    return state, reservation, lambda: True


def _assert_reveal(mock, state, pid, choice, nonce):
    mock.assert_awaited_once()
    observed_state, reservation, current = mock.await_args.args
    assert observed_state is state
    assert (reservation.proposal_id, reservation.ballot) == (pid, CommittedBallot(choice, nonce))
    assert current()


# ── when ─────────────────────────────────────────────────────────────────────
@pytest.mark.asyncio
async def test_reveals_when_the_grid_says_so_whatever_the_brain_tick():
    h = _handler(wire=_wire([REVEAL]))
    h._governance_state.remember("prop-1", "yes", NONCE)

    await h._run_reveal_cycle(5)  # the Brain's own tick is far before the deadline

    _assert_reveal(h._grid_wire_client.reveal_ballot, h._governance_state, "prop-1", "yes", NONCE)
    assert h._governance_state.recall("prop-1") is None


@pytest.mark.asyncio
async def test_does_not_reveal_while_ballots_can_still_be_cast():
    h = _handler(wire=_wire([OPEN]))
    h._governance_state.remember("prop-1", "yes", NONCE)

    await h._run_reveal_cycle(10_000)

    h._grid_wire_client.reveal_ballot.assert_not_awaited()
    assert h._governance_state.recall("prop-1") == CommittedBallot("yes", NONCE)


# ── keeping the ballot ───────────────────────────────────────────────────────
@pytest.mark.asyncio
async def test_keeps_the_ballot_until_the_grid_takes_it():
    h = _handler(wire=_wire([REVEAL], taken=False))
    h._governance_state.remember("prop-1", "no", NONCE)

    await h._run_reveal_cycle(101)
    assert h._governance_state.recall("prop-1") is not None

    h._grid_wire_client.reveal_ballot.return_value = True
    await h._run_reveal_cycle(111)
    assert h._governance_state.recall("prop-1") is None


@pytest.mark.asyncio
async def test_keeps_the_ballot_when_the_list_cannot_be_read():
    h = _handler(wire=_wire(None))
    h._governance_state.remember("prop-1", "no", NONCE)

    await h._run_reveal_cycle(101)

    assert h._governance_state.recall("prop-1") is not None


@pytest.mark.asyncio
async def test_drops_a_ballot_whose_proposal_is_no_longer_listed():
    h = _handler(wire=_wire([]))  # read fine: tallied or gone
    h._governance_state.remember("prop-1", "no", NONCE)

    await h._run_reveal_cycle(300)

    h._grid_wire_client.reveal_ballot.assert_not_awaited()
    assert h._governance_state.recall("prop-1") is None


# ── restart ──────────────────────────────────────────────────────────────────
@pytest.mark.asyncio
async def test_a_restart_keeps_the_ballot(tmp_path):
    _handler(data_dir=tmp_path)._governance_state.remember("prop-1", "abstain", NONCE)

    restarted = _handler(data_dir=tmp_path, wire=_wire([REVEAL]))
    await restarted._run_reveal_cycle(101)

    _assert_reveal(restarted._grid_wire_client.reveal_ballot, restarted._governance_state, "prop-1", "abstain", NONCE)
    assert _handler(data_dir=tmp_path)._governance_state.all_committed() == {}


def test_the_ballot_file_is_the_owners_alone(tmp_path):
    state = GovernanceState(tmp_path / "ballots.json")
    state.remember("prop-1", "yes", NONCE)
    assert stat.S_IMODE((tmp_path / "ballots.json").stat().st_mode) == 0o600


@pytest.mark.parametrize("text", [
    "", "{", "[]", "null", '{"p": 1}', '{"p": {"choice": "maybe", "nonce": "x"}}',
    '{"p": {"choice": "yes"}}', '{"p": {"choice": ["yes"], "nonce": "x"}}',
])
def test_a_damaged_ballot_file_starts_empty(tmp_path, text):
    path = tmp_path / "ballots.json"
    path.write_text(text)
    assert GovernanceState(path).all_committed() == {}


# ── the tick ─────────────────────────────────────────────────────────────────
@pytest.mark.asyncio
async def test_a_tick_reveals_without_a_model_and_not_on_every_tick():
    h = _handler(wire=_wire([REVEAL], taken=False))
    h._governance_state.remember("prop-1", "yes", NONCE)

    for tick in range(100, 120):
        await h.on_tick({"tick": tick, "epoch": 0})
        await asyncio.sleep(0)
        await asyncio.sleep(0)

    assert h._grid_wire_client.reveal_ballot.await_count == 2  # ticks 100 and 110


# ── the wire ─────────────────────────────────────────────────────────────────
def _client(handle) -> GridWireClient:
    tokens = MagicMock()
    tokens.get_valid_token.return_value = "t"
    client = GridWireClient(grid_url="https://grid.test", token_manager=tokens, brain_did="did:noesis:sophia")
    client._client = httpx.AsyncClient(transport=httpx.MockTransport(handle))
    return client


@pytest.mark.asyncio
@pytest.mark.parametrize("status,body,taken", [
    (201, b"{}", True), (204, b"", True),
    (409, b'{"error":"already_revealed"}', True),
    (409, b"{}", False),
    (409, b'{"error":"civic_did_frozen"}', False),
    (409, b'{"error":"already_revealed","other":0}', False),
    (409, b'{"error":"already_revealed","error":"already_revealed"}', False),
    (409, b'{"error":{"error":"already_revealed"}}', False),
    (409, b'[{"error":"already_revealed"}]', False),
    (409, b'{not json', False),
    (409, b'{"error":"already_revealed"} trailing', False),
    (409, b'\xef\xbb\xbf{"error":"already_revealed"}', False),
    (400, b'{"error":"already_revealed"}', False),
    (401, b"", False), (404, b"", False), (422, b"", False), (500, b"", False),
])
async def test_reveal_ballot_reads_the_grids_answer(status, body, taken):
    seen = []

    def handle(request):
        seen.append((request.method, request.url.path, request.read()))
        return httpx.Response(status, content=body)

    assert await _client(handle).reveal_ballot(*reserved_ballot("prop-1", "yes", NONCE)) is taken
    method, path, body = seen[0]
    assert (method, path) == ("POST", "/api/v1/governance/proposals/prop-1/ballots/reveal")
    assert body.replace(b" ", b"") == b'{"choice":"yes","nonce":"' + NONCE.encode() + b'"}'


@pytest.mark.asyncio
async def test_reveal_ballot_never_raises():
    def handle(request):
        raise httpx.ConnectError("down")

    assert await _client(handle).reveal_ballot(*reserved_ballot("prop-1", "yes", NONCE)) is False


# P-GOALACK-01/02: a denial leaves the real ballot file and its choice/nonce alone,
# and a later exact receipt can finish the reveal after a restart.
@pytest.mark.asyncio
async def test_denied_reveal_keeps_ballot_on_disk_then_exact_receipt_completes(tmp_path, caplog):
    status = 409
    body = b'{"error":"civic_did_frozen","private":"BALLOT_PRIVATE_FIXTURE"}'

    def handle(request):
        if request.method == "GET":
            return httpx.Response(200, json={"proposals": [REVEAL]})
        return httpx.Response(status, content=body)

    client = _client(handle)
    first = _handler(data_dir=tmp_path, wire=client)
    first._governance_state.remember("prop-1", "yes", NONCE)
    before = (tmp_path / "ballots.json").read_bytes()
    await first._run_reveal_cycle(101)
    assert (tmp_path / "ballots.json").read_bytes() == before
    assert "BALLOT_PRIVATE_FIXTURE" not in caplog.text
    assert "status=409" in caplog.text
    restarted = _handler(data_dir=tmp_path, wire=client)
    assert restarted._governance_state.recall("prop-1") == CommittedBallot("yes", NONCE)
    body = b'{"error":"already_revealed"}'
    await restarted._run_reveal_cycle(111)
    assert _handler(data_dir=tmp_path)._governance_state.all_committed() == {}
    await client.aclose()


@pytest.mark.asyncio
async def test_reveal_transport_error_keeps_private_exception_out_of_log(caplog):
    def handle(request):
        raise httpx.ConnectError("BALLOT_PRIVATE_EXCEPTION")

    client = _client(handle)
    assert await client.reveal_ballot(*reserved_ballot("prop-1", "yes", NONCE)) is False
    assert "BALLOT_PRIVATE_EXCEPTION" not in caplog.text
    assert "reveal request failed" in caplog.text
    await client.aclose()


@pytest.mark.asyncio
@pytest.mark.parametrize("response,listed", [
    (httpx.Response(200, json={"proposals": [REVEAL]}), [REVEAL]),
    (httpx.Response(200, json={"proposals": []}), []),
    (httpx.Response(200, json={}), None),
    (httpx.Response(200, text="<html>"), None),
    (httpx.Response(503, json={"proposals": []}), None),
])
async def test_fetch_proposal_list_tells_empty_from_unread(response, listed):
    client = _client(lambda request: response)
    assert await client.fetch_proposal_list() == listed
    assert await client.fetch_open_proposals() == (listed or [])


@pytest.mark.asyncio
async def test_goal_reveal_replacement_during_list_never_sends_old_ballot(tmp_path):
    h = _handler(data_dir=tmp_path, wire=_wire([REVEAL]))
    state = h._governance_state
    state.remember("prop-1", "yes", NONCE)

    async def list_after_replacement():
        state.remember("prop-1", "no", "bc" * 16)
        return [REVEAL]

    h._grid_wire_client.fetch_proposal_list.side_effect = list_after_replacement
    await h._run_reveal_cycle(100)
    h._grid_wire_client.reveal_ballot.assert_not_awaited()
    assert state.recall("prop-1") == CommittedBallot("no", "bc" * 16)


@pytest.mark.asyncio
async def test_goal_reveal_late_ack_keeps_replacement(tmp_path):
    h = _handler(data_dir=tmp_path, wire=_wire([REVEAL]))
    state = h._governance_state
    state.remember("prop-1", "yes", NONCE)

    async def post_after_replacement(*args):
        state.remember("prop-1", "no", "bc" * 16)
        return True

    h._grid_wire_client.reveal_ballot.side_effect = post_after_replacement
    await h._run_reveal_cycle(100)
    assert state.recall("prop-1") == CommittedBallot("no", "bc" * 16)
    assert GovernanceState(tmp_path / "ballots.json").recall("prop-1") == state.recall("prop-1")


@pytest.mark.asyncio
async def test_goal_reveal_concurrent_cycles_and_cancellation(tmp_path):
    h = _handler(data_dir=tmp_path, wire=_wire([REVEAL]))
    state = h._governance_state
    state.remember("prop-1", "yes", NONCE)
    sent = asyncio.Event()
    wait = asyncio.Event()

    async def blocked_post(*args):
        sent.set()
        await wait.wait()
        return True

    h._grid_wire_client.reveal_ballot.side_effect = blocked_post
    first = asyncio.create_task(h._run_reveal_cycle(100))
    await asyncio.wait_for(sent.wait(), timeout=2)
    await h._run_reveal_cycle(110)
    h._grid_wire_client.reveal_ballot.assert_awaited_once()
    first.cancel()
    with pytest.raises(asyncio.CancelledError):
        await first
    assert state.recall("prop-1") == CommittedBallot("yes", NONCE)
    h._grid_wire_client.reveal_ballot.side_effect = None
    await h._run_reveal_cycle(120)
    assert h._grid_wire_client.reveal_ballot.await_count == 2
    assert state.recall("prop-1") is None


@pytest.mark.asyncio
async def test_goal_reveal_absence_after_replacement_keeps_ballot(tmp_path):
    h = _handler(data_dir=tmp_path, wire=_wire([]))
    state = h._governance_state
    state.remember("prop-1", "yes", NONCE)

    async def absent_after_replacement():
        state.remember("prop-1", "no", "bc" * 16)
        return []

    h._grid_wire_client.fetch_proposal_list.side_effect = absent_after_replacement
    await h._run_reveal_cycle(100)
    assert state.recall("prop-1") == CommittedBallot("no", "bc" * 16)


@pytest.mark.asyncio
async def test_goal_reveal_disk_mismatch_refuses_network(tmp_path):
    h = _handler(data_dir=tmp_path, wire=_wire([REVEAL]))
    state = h._governance_state
    state.remember("prop-1", "yes", NONCE)
    GovernanceState(tmp_path / "ballots.json").remember("prop-1", "no", "bc" * 16)
    await h._run_reveal_cycle(100)
    h._grid_wire_client.reveal_ballot.assert_not_awaited()
    assert state.recall("prop-1") == CommittedBallot("yes", NONCE)


@pytest.mark.asyncio
async def test_goal_reveal_replaced_wire_cannot_send_or_discard(tmp_path):
    first = _wire([])
    h = _handler(data_dir=tmp_path, wire=first)
    state = h._governance_state
    state.remember("prop-1", "yes", NONCE)

    async def switched_grid():
        h._grid_wire_client = _wire([REVEAL])
        return []

    first.fetch_proposal_list.side_effect = switched_grid
    await h._run_reveal_cycle(100)
    first.reveal_ballot.assert_not_awaited()
    assert state.recall("prop-1") == CommittedBallot("yes", NONCE)


@pytest.mark.asyncio
@pytest.mark.parametrize("bad", [
    [None], [{"proposal_id": 7, "status": "reveal"}],
    [{"proposal_id": "other"}], [{"proposal_id": "other", "status": "tallied"}],
    [REVEAL, OPEN], [OPEN, OPEN], [{"proposal_id": "", "status": "open"}],
])
async def test_goal_reveal_malformed_list_keeps_all_ballots(bad, tmp_path):
    h = _handler(data_dir=tmp_path, wire=_wire(bad))
    h._governance_state.remember("prop-1", "yes", NONCE)
    await h._run_reveal_cycle(100)
    h._grid_wire_client.reveal_ballot.assert_not_awaited()
    assert h._governance_state.recall("prop-1") == CommittedBallot("yes", NONCE)


@pytest.mark.asyncio
@pytest.mark.parametrize("body", [
    '{"proposals":[],"proposals":[]}',
    '{"proposals":[{"proposal_id":"p","status":"open","status":"reveal"}]}',
    '{"proposals":[{"proposal_id":"p","proposal_id":"q","status":"reveal"}]}',
    '[[{"proposal_id":"p","status":"reveal"}]]',
    '{"proposals":[["p","reveal"]]}',
])
async def test_goal_reveal_fetch_rejects_ambiguous_raw_fields(body):
    client = _client(lambda request: httpx.Response(200, text=body))
    assert await client.fetch_proposal_list() is None
    await client.aclose()


@pytest.mark.asyncio
async def test_goal_reveal_strict_list_does_not_change_legacy_social_sight():
    rows = [{"proposal_id": 7, "status": "open"}, REVEAL]
    client = _client(lambda request: httpx.Response(200, json={"proposals": rows}))
    assert await client.fetch_proposal_list() is None
    assert await client.fetch_open_proposals() == rows
    await client.aclose()

"""P-WIREPATH-01, P-P2PPATH-01, P-CHATSTREAM-01, P-CHATSTREAM-02 property + regression tests.

Exercises the REAL production code:
  - wire/client.py: _encode_path_segment, economic_route, GridWireClient.fetch_relationships,
                    GridWireClient.post_economic_action
  - wire/p2p.py:    BrainP2PClient.get_peer_status, get_peer_public_key, get_peer_kem_key,
                    _post_signal, handle_signal_received
  - http/local_chat.py: handle_local_chat_stream, handle_local_chat_stop
  - rpc/handler.py:     BrainHandler.local_chat (_chat_lock), request_chat_stop

Seed PBT_SEED; cases PBT_CASES (default 1000).
"""
from __future__ import annotations

import asyncio
import base64
import os
import random
from typing import Any
from unittest.mock import AsyncMock, MagicMock

import httpx
import pytest
from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer
from hypothesis import HealthCheck, given, seed, settings
from hypothesis import strategies as st
from nacl.signing import SigningKey

from noesis_brain.http.local_chat import handle_local_chat_stop, handle_local_chat_stream
from noesis_brain.http.server import BrainHttpServer
from noesis_brain.llm.types import LLMResponse, ToolCall
from noesis_brain.rpc.types import Action, ActionType
from noesis_brain.wire.client import (
    ECONOMIC_ROUTES,
    GridWireClient,
    _encode_path_segment,
    economic_route,
)
from noesis_brain.wire.p2p import BrainP2PClient, encrypt_sdp_for_peer

from test.peer_inbox_support import make_handler
from test.test_grid_relay_properties import CATALOG, _Client, _Wire

SEED = int(os.environ.get("PBT_SEED") or random.SystemRandom().randrange(2**32))
CASES = int(os.environ.get("PBT_CASES") or 1000)
SETTINGS = settings(
    max_examples=CASES, deadline=None, suppress_health_check=list(HealthCheck)
)
print(f"[test_wire_chat_guards_properties] PBT_SEED={SEED} PBT_CASES={CASES}")

_CRAFTED_PAYLOADS = [
    "../../brain/actions#",
    "foo?bar=1",
    "a/b",
    "a\\b",
    "\\",
    "%2e%2e",
    "%2fadmin",
    ".",
    "..",
    "foo..bar",
    "",
    "   ",
    "did:civic:a b",
    "did:civic:a\nb",
    "did:civic:a\x00b",
    "did:civic:a\x7fb",
    "#frag",
    "?query=1",
]

_FORBIDDEN_CHARS = ("/", "\\", "?", "#", "%")

_SAFE_SEGMENT_ALPHABET = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789:_-~"

_crafted_str = st.one_of(
    st.sampled_from(_CRAFTED_PAYLOADS),
    # Inject a forbidden character into arbitrary prefix/suffix
    st.builds(
        lambda a, bad, b: f"{a}{bad}{b}",
        st.text(alphabet=_SAFE_SEGMENT_ALPHABET, max_size=8),
        st.sampled_from(["/", "\\", "?", "#", "%", "..", " ", "\n", "\r", "\t", "\x00", "\x1f", "\x7f"]),
        st.text(alphabet=_SAFE_SEGMENT_ALPHABET, max_size=8),
    ),
)

_safe_segment = st.text(alphabet=_SAFE_SEGMENT_ALPHABET, min_size=1, max_size=32)

_PARAM_ACTIONS: list[tuple[ActionType, str]] = [
    (ActionType.PAY_DUE, "due_id"),
    (ActionType.PAY_IOU, "iou_id"),
    (ActionType.BID_RFP, "notice_id"),
    (ActionType.TAKE_JOB, "notice_id"),
    (ActionType.POST_CONVERSATION, "partner_did"),
]


def _mock_token_manager() -> Any:
    tm = MagicMock()
    tm.get_valid_token.return_value = "tok"
    tm._civic_did = "did:civic:noesis:self"
    return tm


def _wire_with_spy() -> tuple[GridWireClient, MagicMock]:
    http = MagicMock(spec=httpx.AsyncClient)
    resp = MagicMock(spec=httpx.Response)
    resp.status_code = 200
    resp.json.return_value = {"edges": []}
    http.get = AsyncMock(return_value=resp)
    http.post = AsyncMock(return_value=resp)
    wire = GridWireClient(
        grid_url="https://grid.noesis.test",
        token_manager=_mock_token_manager(),
        brain_did="did:noesis:nous:self",
    )
    wire._client = http
    return wire, http


def _p2p_with_spy() -> tuple[BrainP2PClient, MagicMock]:
    http = MagicMock(spec=httpx.AsyncClient)
    resp = MagicMock(spec=httpx.Response)
    resp.status_code = 200
    resp.json.return_value = {}
    http.get = AsyncMock(return_value=resp)
    http.post = AsyncMock(return_value=resp)
    p2p = BrainP2PClient(
        grid_url="https://grid.noesis.test",
        token_manager=_mock_token_manager(),
        civic_did="did:civic:noesis:self",
        signing_key=SigningKey.generate(),
        client=http,
    )
    return p2p, http


# ── P-WIREPATH-01: Hypothesis property tests ─────────────────────────────────


@seed(SEED)
@SETTINGS
@given(_crafted_str, st.sampled_from(_PARAM_ACTIONS))
def test_p_wirepath_01_economic_route_rejects_crafted_segments(
    bad: str, action_and_param: tuple[ActionType, str]
) -> None:
    action_type, param = action_and_param
    with pytest.raises(ValueError):
        _encode_path_segment(bad, param)
    with pytest.raises(ValueError):
        economic_route(action_type, **{param: bad})


@seed(SEED)
@SETTINGS
@given(_safe_segment, st.sampled_from(_PARAM_ACTIONS))
def test_p_wirepath_01_economic_route_preserves_route_structure(
    seg: str, action_and_param: tuple[ActionType, str]
) -> None:
    action_type, param = action_and_param
    _, template = ECONOMIC_ROUTES[action_type]
    method, resolved = economic_route(action_type, **{param: seg})
    assert method == "POST"
    # Segment count must match template exactly — no extra slashes injected
    assert resolved.count("/") == template.count("/")
    assert "?" not in resolved
    assert "#" not in resolved
    assert "\\" not in resolved
    assert ".." not in resolved


@seed(SEED)
@SETTINGS
@given(_crafted_str)
def test_p_wirepath_01_fetch_relationships_never_sends_crafted_did(bad: str) -> None:
    wire, http = _wire_with_spy()
    out = asyncio.run(wire.fetch_relationships(bad))
    assert out == []
    http.get.assert_not_called()


# ── P-P2PPATH-01: Hypothesis property tests ──────────────────────────────────


@seed(SEED)
@SETTINGS
@given(_crafted_str)
def test_p_p2ppath_01_p2p_client_rejects_crafted_peer_did(bad: str) -> None:
    p2p, http = _p2p_with_spy()

    async def _check() -> None:
        assert await p2p.get_peer_status(bad) == {"status": "offline"}
        assert await p2p.get_peer_public_key(bad) is None
        assert await p2p.get_peer_kem_key(bad) == (False, None)
        with pytest.raises(ValueError):
            await p2p._post_signal(bad, b"ciphertext")

    asyncio.run(_check())
    http.get.assert_not_called()
    http.post.assert_not_called()


# ── P-WIREPATH-01 / P-P2PPATH-01: Explicit unit regression tests ─────────────


@pytest.mark.parametrize("bad", _CRAFTED_PAYLOADS + [None, True, 1.5, ["a"]])
def test_wire_and_p2p_reject_known_malicious_payloads(bad: Any) -> None:
    with pytest.raises(ValueError):
        _encode_path_segment(bad, "id")
    for action_type, param in _PARAM_ACTIONS:
        with pytest.raises(ValueError):
            economic_route(action_type, **{param: bad})

    wire, wire_http = _wire_with_spy()
    action = Action(action_type=ActionType.PAY_DUE, metadata={"due_id": bad, "method": "wei"})
    assert asyncio.run(wire.post_economic_action(action)) is False
    wire_http.post.assert_not_called()

    assert asyncio.run(wire.fetch_relationships(bad)) == []
    wire_http.get.assert_not_called()

    p2p, p2p_http = _p2p_with_spy()
    assert asyncio.run(p2p.get_peer_status(bad)) == {"status": "offline"}
    assert asyncio.run(p2p.get_peer_public_key(bad)) is None
    assert asyncio.run(p2p.get_peer_kem_key(bad)) == (False, None)
    with pytest.raises(ValueError):
        asyncio.run(p2p._post_signal(bad, b"blob"))
    p2p_http.get.assert_not_called()
    p2p_http.post.assert_not_called()


def test_economic_route_accepts_int_row_ids_but_rejects_int_dids() -> None:
    assert economic_route(ActionType.PAY_DUE, due_id=7) == (
        "POST",
        "/api/v1/civic/dues/7/pay",
    )
    with pytest.raises(ValueError):
        economic_route(ActionType.POST_CONVERSATION, partner_did=123)
    with pytest.raises(ValueError):
        _encode_path_segment(123, "peer_did")


@pytest.mark.asyncio
async def test_p2p_handle_signal_received_drops_forged_from_did() -> None:
    sk = SigningKey.generate()
    raw = bytes(sk.verify_key)
    x_b64 = base64.urlsafe_b64encode(raw).rstrip(b"=").decode()
    jwk = {"kty": "OKP", "crv": "Ed25519", "x": x_b64}
    blob_b64 = base64.b64encode(encrypt_sdp_for_peer("v=0\r\n", jwk)).decode()

    inbox_resp = MagicMock(spec=httpx.Response)
    inbox_resp.status_code = 200
    inbox_resp.json.return_value = {
        "signals": [
            {
                "connectionId": "conn-forged",
                "fromDid": "../../brain/actions#",
                "encryptedBlob": blob_b64,
            }
        ]
    }
    http = MagicMock(spec=httpx.AsyncClient)
    http.get = AsyncMock(return_value=inbox_resp)
    http.post = AsyncMock()
    p2p = BrainP2PClient(
        grid_url="https://grid.noesis.test",
        token_manager=_mock_token_manager(),
        civic_did="did:civic:noesis:self",
        signing_key=sk,
        client=http,
    )
    p2p._process_remote_sdp = AsyncMock()  # type: ignore[method-assign]
    await p2p.handle_signal_received({"type": "p2p.signal_received"})
    p2p._process_remote_sdp.assert_not_awaited()
    http.post.assert_not_called()


# ── P-CHATSTREAM-01..02: Disconnect cancellation & concurrency serialization ─


class _SlowToolModel:
    supports_tools = True

    def __init__(self, rounds: int, delay: float = 0.0) -> None:
        self.rounds = rounds
        self.delay = delay
        self.calls = 0

    async def generate_with_tools(
        self, messages: list[dict[str, Any]], tools: list[Any], opts: Any
    ) -> LLMResponse:
        self.calls += 1
        if self.delay > 0:
            await asyncio.sleep(self.delay)
        if self.calls <= self.rounds:
            return LLMResponse(
                text=f"step {self.calls}",
                model="m",
                provider="mock",
                usage={},
                stop_reason="tool_use",
                tool_calls=[ToolCall(id=f"c{self.calls}", name="civic_account", input={})],
            )
        return LLMResponse(
            text="done", model="m", provider="mock", usage={}, stop_reason="end_turn"
        )


@pytest.mark.asyncio
async def test_p_chatstream_01_disconnect_cancels_tool_loop_and_keeps_streaming_until_done() -> None:
    """When resp.write raises ConnectionResetError on disconnect:
    1. handler.request_chat_stop() is called and task is cancelled BEFORE awaiting task.
    2. No further tool iterations run after disconnect.
    3. handler._chat_streaming stays True while task is still cleaning up, and becomes False after.
    """
    h = make_handler("did:noesis:nous:june")
    h._grid_wire_client = _Wire(_Client(CATALOG, [(200, "{}")] * 10))

    teardown_started = asyncio.Event()
    allow_teardown_finish = asyncio.Event()
    streaming_during_teardown: list[bool] = []
    stop_flag_during_teardown: list[bool] = []
    tool_rounds_started = 0

    class _DisconnectModel:
        supports_tools = True

        async def generate_with_tools(
            self, messages: list[dict[str, Any]], tools: list[Any], opts: Any
        ) -> LLMResponse:
            nonlocal tool_rounds_started
            tool_rounds_started += 1
            if tool_rounds_started == 1:
                return LLMResponse(
                    text="working",
                    model="m",
                    provider="mock",
                    usage={},
                    stop_reason="tool_use",
                    tool_calls=[ToolCall(id="c1", name="civic_account", input={})],
                )
            # Second round blocks until cancelled; on cancellation, pause briefly so we can
            # assert _chat_streaming is STILL True and /local/chat/stop returns stopping=True!
            try:
                await asyncio.sleep(10)
            except asyncio.CancelledError:
                streaming_during_teardown.append(h._chat_streaming)
                stop_flag_during_teardown.append(h._chat_stop)
                teardown_started.set()
                await allow_teardown_finish.wait()
                raise
            return LLMResponse(
                text="never", model="m", provider="mock", usage={}, stop_reason="end_turn"
            )

    h.llm = _DisconnectModel()

    writes = 0
    orig_write = web.StreamResponse.write

    async def _disconnect_on_second_write(self_resp: web.StreamResponse, data: bytes) -> None:
        nonlocal writes
        writes += 1
        if writes >= 2:
            raise ConnectionResetError("client hung up")
        await orig_write(self_resp, data)

    handler_exited = asyncio.Event()

    async def _stream_route(req: web.Request) -> web.StreamResponse:
        try:
            return await handle_local_chat_stream(req, h, "s")
        finally:
            handler_exited.set()

    async def _stop_route(req: web.Request) -> web.Response:
        return await handle_local_chat_stop(req, h, "s")

    app = web.Application()
    app.router.add_post("/local/chat/stream", _stream_route)
    app.router.add_post("/local/chat/stop", _stop_route)

    monkey = pytest.MonkeyPatch()
    monkey.setattr(web.StreamResponse, "write", _disconnect_on_second_write)
    try:
        async with TestClient(TestServer(app)) as client:
            stream_task = asyncio.create_task(
                client.post(
                    "/local/chat/stream",
                    json={"text": "run tools"},
                    headers={"X-Brain-Secret": "s"},
                )
            )
            await asyncio.wait_for(teardown_started.wait(), timeout=5.0)
            # During teardown, task is NOT done yet → _chat_streaming MUST still be True
            # and POST /local/chat/stop MUST return {"stopping": True}!
            assert streaming_during_teardown == [True]
            assert stop_flag_during_teardown == [True]
            stop_resp = await client.post("/local/chat/stop", headers={"X-Brain-Secret": "s"})
            assert await stop_resp.json() == {"stopping": True}

            allow_teardown_finish.set()
            await asyncio.wait_for(handler_exited.wait(), timeout=5.0)
            try:
                resp = await asyncio.wait_for(stream_task, timeout=5.0)
                await resp.read()
            except Exception:
                pass

            # After task completes, _chat_streaming MUST be False and /local/chat/stop -> False
            assert h._chat_streaming is False
            stop_after = await client.post("/local/chat/stop", headers={"X-Brain-Secret": "s"})
            assert await stop_after.json() == {"stopping": False}
            assert tool_rounds_started == 2
    finally:
        monkey.undo()


@pytest.mark.asyncio
async def test_p_chatstream_02_concurrent_local_chat_serializes_and_stop_is_lock_free() -> None:
    """Two concurrent local_chat turns must serialize via _chat_lock (never overlap or clobber
    _last_chat_actions / _chat_stop / _pending_setting), while request_chat_stop() remains lock-free.
    """
    h = make_handler("did:noesis:nous:june")
    h._grid_wire_client = _Wire(_Client(CATALOG, [(200, "{}")] * 10))

    in_flight = 0
    max_in_flight = 0
    first_entered = asyncio.Event()
    allow_first_finish = asyncio.Event()

    class _OverlapDetectModel:
        supports_tools = True

        async def generate_with_tools(
            self, messages: list[dict[str, Any]], tools: list[Any], opts: Any
        ) -> LLMResponse:
            nonlocal in_flight, max_in_flight
            in_flight += 1
            max_in_flight = max(max_in_flight, in_flight)
            try:
                if not first_entered.is_set():
                    first_entered.set()
                    await allow_first_finish.wait()
                return LLMResponse(
                    text=f"reply-{len(messages)}",
                    model="m",
                    provider="mock",
                    usage={},
                    stop_reason="end_turn",
                )
            finally:
                in_flight -= 1

    h.llm = _OverlapDetectModel()

    t1 = asyncio.create_task(h.local_chat("first", []))
    await asyncio.wait_for(first_entered.wait(), timeout=5.0)
    t2 = asyncio.create_task(h.local_chat("second", []))
    await asyncio.sleep(0.02)

    # Lock-free stop while t1 holds _chat_lock and t2 waits on _chat_lock
    h.request_chat_stop()
    assert h._chat_stop is True
    assert not t1.done() and not t2.done()

    allow_first_finish.set()
    r1, r2 = await asyncio.gather(t1, t2)
    assert isinstance(r1, str) and isinstance(r2, str)
    assert max_in_flight == 1


@seed(SEED)
@SETTINGS
@given(
    st.integers(min_value=1, max_value=4),
    st.integers(min_value=1, max_value=3),
    st.booleans(),
)
def test_p_chatstream_02_concurrent_batch_never_overlaps(
    num_clients: int, rounds: int, fire_stop: bool
) -> None:
    """Hypothesis PBT: N concurrent local_chat calls never overlap in-flight."""

    async def _run() -> None:
        h = make_handler("did:noesis:nous:june")
        h._grid_wire_client = _Wire(_Client(CATALOG, [(200, "{}")] * (num_clients * rounds + 4)))

        in_flight = 0
        max_in_flight = 0

        class _QuickModel:
            supports_tools = True

            async def generate_with_tools(
                self, messages: list[dict[str, Any]], tools: list[Any], opts: Any
            ) -> LLMResponse:
                nonlocal in_flight, max_in_flight
                in_flight += 1
                max_in_flight = max(max_in_flight, in_flight)
                try:
                    await asyncio.sleep(0)
                    if fire_stop:
                        h.request_chat_stop()
                    return LLMResponse(
                        text="ok",
                        model="m",
                        provider="mock",
                        usage={},
                        stop_reason="end_turn",
                    )
                finally:
                    in_flight -= 1

        h.llm = _QuickModel()
        results = await asyncio.gather(
            *(h.local_chat(f"msg-{i}", []) for i in range(num_clients))
        )
        assert len(results) == num_clients
        assert max_in_flight == 1
        assert h._chat_streaming is False

    asyncio.run(_run())


@pytest.mark.asyncio
async def test_p_chatstream_01_server_route_stop_reflects_streaming_state() -> None:
    """Smoke check on full BrainHttpServer: /local/chat/stop returns False when idle."""
    h = make_handler("did:noesis:nous:june")
    async with TestClient(
        TestServer(BrainHttpServer(handler=h, secret="s", port=0)._app)
    ) as client:
        resp = await client.post("/local/chat/stop", headers={"X-Brain-Secret": "s"})
        assert resp.status == 200
        assert await resp.json() == {"stopping": False}

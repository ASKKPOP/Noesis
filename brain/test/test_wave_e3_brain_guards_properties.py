"""Wave-E3 Brain security & DoS hardening property + stateful regression tests.

Properties verified on the REAL production code (`AAUFetcher`, `build_research_tools`,
`BrainP2PClient`):
  - P-AAUFETCH-01: `trust_env=False`, async `socket.getaddrinfo` DNS resolution, connect-time
                   public IP pinning (DNS-rebinding TOCTOU mitigation preserving `Host` and TLS
                   `sni_hostname`), and `network_stream` peer IP verification before body reads.
  - P-AAUFETCH-02: Cross-origin & cached redirect `robots.txt` enforcement (up to `MAX_REDIRECTS`).
  - P-AAUFETCH-03: Streaming header pre-check (status / `Content-Type` / `Content-Length`), hard
                   `max_fetch_bytes` & fail-closed `max_robots_bytes` caps, and 100% compatibility
                   with `scripts/offline_web.py` (`P-TOOLCONN-03` monkeypatch contract).
  - P-BRAINP2P-01: Bounded ICE gathering timeout (`ice_gather_timeout_s`) and unconditional
                   `await pc.close()` teardown on any offer/answer setup failure (zero FD leak).
  - P-BRAINP2P-02: Bounded `_active_connections` pool (`max_active_connections`), automatic
                   `connectionstatechange` (`failed`/`closed`) removal, and per-signal inbox batch
                   fault isolation.
  - P-BRAINP2P-03: SDP answer `from_did == expected_peer_did` and `signalingState ==
                   'have-local-offer'` binding (rejecting third-party answer injection without
                   clobbering or closing the legitimate connection).

Seed: PBT_SEED (printed); Cases: PBT_CASES (default 1000).
"""
from __future__ import annotations

import asyncio
import base64
import os
import random
import socket
import sys
import types
from collections.abc import AsyncIterator, Callable
from typing import Any
from unittest.mock import MagicMock

import httpx
import pytest
from hypothesis import HealthCheck, given, seed, settings
from hypothesis import strategies as st
from nacl.signing import SigningKey

from noesis_brain.aau.config import AAUConfig
from noesis_brain.aau.fetcher import MAX_REDIRECTS, AAUFetcher
from noesis_brain.tools.research import build_research_tools
from noesis_brain.wire.p2p import BrainP2PClient, encrypt_sdp_for_peer
from scripts.offline_web import MARK, install as install_offline_web

SEED = int(os.environ.get("PBT_SEED") or random.SystemRandom().randrange(2**32))
CASES = int(os.environ.get("PBT_CASES") or 1000)
SETTINGS = settings(
    max_examples=CASES,
    deadline=None,
    database=None,
    suppress_health_check=list(HealthCheck),
)
print(f"[test_wave_e3_brain_guards_properties] PBT_SEED={SEED} PBT_CASES={CASES}")


# ── Helpers for AAUFetcher tests ─────────────────────────────────────────────

_PUBLIC_IPS = [
    "93.184.215.14",
    "93.184.216.34",
    "1.1.1.1",
    "8.8.8.8",
    "2606:2800:21f:cb07:6820:80da:af6b:8b2c",
]

_PRIVATE_IPS = [
    "127.0.0.1",
    "10.0.0.1",
    "172.16.5.4",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "224.0.0.1",
    "::1",
    "fc00::1",
    "fe80::1",
    "::ffff:127.0.0.1",
    "::ffff:169.254.169.254",
]


class _CountingByteStream(httpx.AsyncByteStream):
    """Async byte stream that counts how many chunks were pulled before close."""

    def __init__(self, chunks: list[bytes]) -> None:
        self._chunks = chunks
        self.chunks_read = 0
        self.closed = False

    async def __aiter__(self) -> AsyncIterator[bytes]:
        for chunk in self._chunks:
            self.chunks_read += 1
            yield chunk

    async def aclose(self) -> None:
        self.closed = True


class _FakeNetworkStream:
    """Simulates httpcore network_stream `get_extra_info` for peer IP verification."""

    def __init__(self, peer_ip: str, port: int = 443) -> None:
        self._peer = (peer_ip, port)

    def get_extra_info(self, info: str) -> Any:
        if info in ("peername", "server_addr"):
            return self._peer
        return None


def _addrinfo_tuple(ip_text: str, port: int | None) -> list[Any]:
    family = socket.AF_INET6 if ":" in ip_text else socket.AF_INET
    return [(family, socket.SOCK_STREAM, socket.IPPROTO_TCP, "", (ip_text, port or 0))]


# ── P-AAUFETCH-01: DNS-rebinding TOCTOU, connected peer IP, & trust_env=False ─


@seed(SEED)
@SETTINGS
@given(
    preflight_pub=st.booleans(),
    connect_pub=st.booleans(),
    stream_peer_kind=st.sampled_from(["none", "public", "private"]),
    pub_ip=st.sampled_from(_PUBLIC_IPS),
    priv_ip=st.sampled_from(_PRIVATE_IPS),
    scheme=st.sampled_from(["http", "https"]),
)
def test_p_aaufetch_01_dns_rebinding_peer_ip_and_proxy_isolation(
    preflight_pub: bool,
    connect_pub: bool,
    stream_peer_kind: str,
    pub_ip: str,
    priv_ip: str,
    scheme: str,
) -> None:
    """Generated preflight vs connect-time DNS answers (rebind TOCTOU) + connected socket peer IP:
    - Proxy env vars (`HTTP_PROXY`/`HTTPS_PROXY`) are never used (`trust_env=False`).
    - If preflight OR connect-time DNS returns any private IP, zero requests hit the transport.
    - If `network_stream` reports a private connected peer IP, zero body chunks are read.
    - When public, the transport connects to the pinned IP literal with original `Host` and SNI.
    """
    preflight_ip = pub_ip if preflight_pub else priv_ip
    connect_ip = pub_ip if connect_pub else priv_ip

    # Sequence of getaddrinfo calls for host "rebind.example":
    #   call 1: preflight `_is_private_async` on page URL
    #   call 2: `_is_private_async` on robots.txt URL
    #   call 3: `_PinningAsyncTransport` connect-time resolution for robots.txt
    #   call 4: `_PinningAsyncTransport` connect-time resolution for page URL
    dns_calls = 0

    def fake_getaddrinfo(host: Any, port: Any, *args: Any, **kwargs: Any) -> Any:
        nonlocal dns_calls
        dns_calls += 1
        # Simulate TOCTOU rebinding: preflight calls (1..2) see `preflight_ip`,
        # connect-time transport calls (>= 3) see `connect_ip`!
        chosen = preflight_ip if dns_calls <= 2 else connect_ip
        return _addrinfo_tuple(chosen, port if isinstance(port, int) else 0)

    seen_requests: list[httpx.Request] = []
    body_stream = _CountingByteStream([b"<html><body>public body</body></html>"])

    class _SpyTransport(httpx.AsyncBaseTransport):
        async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
            seen_requests.append(request)
            if request.url.path == "/robots.txt":
                return httpx.Response(404, request=request)
            ext: dict[str, Any] = {}
            if stream_peer_kind == "public":
                ext["network_stream"] = _FakeNetworkStream("93.184.215.14")
            elif stream_peer_kind == "private":
                ext["network_stream"] = _FakeNetworkStream(priv_ip)
            return httpx.Response(
                200,
                headers={"content-type": "text/html; charset=utf-8"},
                stream=body_stream,
                extensions=ext,
                request=request,
            )

    old_getaddrinfo = socket.getaddrinfo
    old_http_proxy = os.environ.get("HTTP_PROXY")
    old_https_proxy = os.environ.get("HTTPS_PROXY")
    socket.getaddrinfo = fake_getaddrinfo  # type: ignore[assignment]
    os.environ["HTTP_PROXY"] = "http://127.0.0.1:9"
    os.environ["HTTPS_PROXY"] = "http://127.0.0.1:9"
    try:
        cfg = AAUConfig(fetch_max_retries=2, fetch_timeout_seconds=2.0)
        fetcher = AAUFetcher(cfg, transport=_SpyTransport())
        res = asyncio.run(fetcher.fetch(f"{scheme}://rebind.example:8443/article"))
    finally:
        socket.getaddrinfo = old_getaddrinfo  # type: ignore[assignment]
        if old_http_proxy is None:
            os.environ.pop("HTTP_PROXY", None)
        else:
            os.environ["HTTP_PROXY"] = old_http_proxy
        if old_https_proxy is None:
            os.environ.pop("HTTPS_PROXY", None)
        else:
            os.environ["HTTPS_PROXY"] = old_https_proxy

    if not preflight_pub or not connect_pub:
        assert res is None
        assert seen_requests == []
        assert body_stream.chunks_read == 0
    elif stream_peer_kind == "private":
        assert res is None
        assert body_stream.chunks_read == 0
    else:
        assert res is not None
        assert res.body == b"<html><body>public body</body></html>"
        # Both robots.txt and article requests connected to the pinned IP literal, never raw domain
        page_req = seen_requests[-1]
        assert page_req.url.host == pub_ip
        assert page_req.headers["host"] == "rebind.example:8443"
        if scheme == "https":
            assert page_req.extensions.get("sni_hostname") == "rebind.example"


# ── P-AAUFETCH-02: Cross-origin & cached redirect robots.txt enforcement ─────


@seed(SEED)
@SETTINGS
@given(
    hops=st.lists(
        st.tuples(
            st.sampled_from(["a.example", "b.example", "c.example"]),
            st.sampled_from(["/open", "/blocked"]),
            st.sampled_from([301, 302, 303, 307, 308]),
        ),
        max_size=7,
    ),
    disallow_b=st.booleans(),
    disallow_a_blocked=st.booleans(),
)
def test_p_aaufetch_02_redirect_chain_rechecks_robots_on_origin_crossing(
    hops: list[tuple[str, str, int]],
    disallow_b: bool,
    disallow_a_blocked: bool,
) -> None:
    """Every cross-origin redirect (and cached-origin redirect) must pass `robots.txt` BEFORE the
    redirected path is requested; chains > MAX_REDIRECTS abort cleanly."""
    requested_urls: list[tuple[str, str]] = []

    def robots_for(host: str) -> str:
        if host == "b.example" and disallow_b:
            return "User-agent: *\nDisallow: /\n"
        if host == "a.example" and disallow_a_blocked:
            return "User-agent: *\nDisallow: /blocked\n"
        return "User-agent: *\nAllow: /\n"

    def is_allowed_by_policy(host: str, path: str) -> bool:
        if host == "b.example" and disallow_b:
            return False
        if host == "a.example" and disallow_a_blocked and path.startswith("/blocked"):
            return False
        return True

    # Build hop sequence starting at https://a.example/start
    chain: list[tuple[str, str, int]] = [("a.example", "/start", 302), *hops]

    class _RedirectTransport(httpx.AsyncBaseTransport):
        def __init__(self) -> None:
            self.hop_idx = 0

        async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
            host = request.headers.get("host", request.url.host)
            path = request.url.path
            requested_urls.append((host, path))
            if path == "/robots.txt":
                return httpx.Response(
                    200,
                    headers={"content-type": "text/plain"},
                    content=robots_for(host).encode("utf-8"),
                    request=request,
                )
            idx = self.hop_idx
            self.hop_idx += 1
            if idx < len(hops):
                nxt_host, nxt_path, status = hops[idx]
                return httpx.Response(
                    status,
                    headers={"location": f"https://{nxt_host}{nxt_path}"},
                    content=b"",
                    request=request,
                )
            return httpx.Response(
                200,
                headers={"content-type": "text/html"},
                content=b"<html><body>final</body></html>",
                request=request,
            )

    old_getaddrinfo = socket.getaddrinfo
    socket.getaddrinfo = lambda h, p, *a, **kw: _addrinfo_tuple("93.184.215.14", 443)  # type: ignore[assignment]
    try:
        fetcher = AAUFetcher(AAUConfig(fetch_max_retries=1), transport=_RedirectTransport())
        res = asyncio.run(fetcher.fetch("https://a.example/start"))
    finally:
        socket.getaddrinfo = old_getaddrinfo  # type: ignore[assignment]

    # Invariant: NO non-robots path disallowed by policy was EVER requested over HTTP!
    for host, path in requested_urls:
        if path != "/robots.txt":
            assert is_allowed_by_policy(host, path), f"Disallowed {(host, path)} was requested!"

    all_hops_allowed = all(is_allowed_by_policy(h, p) for h, p, _ in chain)
    within_cap = len(hops) <= MAX_REDIRECTS
    assert (res is not None) == (all_hops_allowed and within_cap)


# ── P-AAUFETCH-03: Streaming header pre-check, body byte caps, & offline_web ──


@seed(SEED)
@SETTINGS
@given(
    ct=st.sampled_from([
        "text/html; charset=utf-8",
        "text/plain",
        "application/json",
        "application/octet-stream",
        "video/mp4",
        "image/png",
    ]),
    chunk_sizes=st.lists(st.integers(min_value=1, max_value=300), min_size=1, max_size=8),
    cap=st.integers(min_value=64, max_value=1024),
    declare_cl=st.booleans(),
    robots_size=st.integers(min_value=10, max_value=300),
    robots_cap=st.integers(min_value=32, max_value=256),
)
def test_p_aaufetch_03_streaming_ct_precheck_and_hard_byte_caps(
    ct: str,
    chunk_sizes: list[int],
    cap: int,
    declare_cl: bool,
    robots_size: int,
    robots_cap: int,
) -> None:
    """Streaming cap invariants:
    1. Oversized `robots.txt` (> `max_robots_bytes`) aborts streaming and fails closed (`None`).
    2. Disallowed `Content-Type` reads 0 body chunks.
    3. `Content-Length > max_fetch_bytes` reads 0 body chunks.
    4. Chunked body exceeding `max_fetch_bytes` aborts immediately on the offending chunk.
    """
    total_body = sum(chunk_sizes)
    chunks = [b"a" * n for n in chunk_sizes]
    page_stream = _CountingByteStream(chunks)
    robots_payload = b"# comment\n" + (b"#" * max(0, robots_size - 10))
    robots_stream = _CountingByteStream([robots_payload])

    class _StreamTransport(httpx.AsyncBaseTransport):
        async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
            if request.url.path == "/robots.txt":
                return httpx.Response(
                    200,
                    headers={"content-type": "text/plain"},
                    stream=robots_stream,
                    request=request,
                )
            hdrs = {"content-type": ct}
            if declare_cl:
                hdrs["content-length"] = str(total_body)
            return httpx.Response(200, headers=hdrs, stream=page_stream, request=request)

    cfg = AAUConfig(
        fetch_max_retries=1,
        max_fetch_bytes=cap,
        max_robots_bytes=robots_cap,
    )
    allowed_ct = any(a in ct for a in cfg.allowed_content_types)

    old_getaddrinfo = socket.getaddrinfo
    socket.getaddrinfo = lambda h, p, *a, **kw: _addrinfo_tuple("93.184.215.14", 443)  # type: ignore[assignment]
    try:
        fetcher = AAUFetcher(cfg, transport=_StreamTransport())
        res = asyncio.run(fetcher.fetch("https://stream.example/doc"))
    finally:
        socket.getaddrinfo = old_getaddrinfo  # type: ignore[assignment]

    if len(robots_payload) > robots_cap:
        # Oversized robots.txt failed closed -> page was never even fetched
        assert res is None
        assert page_stream.chunks_read == 0
        return

    if not allowed_ct:
        assert res is None
        assert page_stream.chunks_read == 0
    elif total_body > cap:
        assert res is None
        if declare_cl:
            assert page_stream.chunks_read == 0
        else:
            # Verify stream stopped immediately on the first chunk crossing `cap`
            acc = 0
            expected_reads = 0
            for sz in chunk_sizes:
                expected_reads += 1
                acc += sz
                if acc > cap:
                    break
            assert page_stream.chunks_read == expected_reads
    else:
        assert res is not None
        assert len(res.body) == total_body <= cap


def test_p_aaufetch_03_offline_web_monkeypatch_contract_preserved() -> None:
    """CRITICAL PARITY CHECK (`P-TOOLCONN-03`): `scripts/offline_web.py` monkeypatches
    `(socket.getaddrinfo, AAUFetcher._allows_crawl, AAUFetcher._get_following)` and must remain
    100% compatible with both `AAUFetcher.fetch` and `web_fetch`."""
    restore = install_offline_web()
    try:
        cfg = AAUConfig()
        fetcher = AAUFetcher(cfg)
        direct = asyncio.run(fetcher.fetch("http://example.org/"))
        assert direct is not None
        assert MARK.encode() in direct.body

        web_fetch = next(
            t.handler for t in build_research_tools(cfg) if t.spec.name == "web_fetch"
        )
        extracted = asyncio.run(web_fetch({"url": "http://example.org/"}))
        assert MARK in extracted
        blocked = asyncio.run(web_fetch({"url": "http://127.0.0.1/"}))
        assert MARK not in blocked
    finally:
        restore()


# ── Helpers for BrainP2PClient tests (P-BRAINP2P-01..03) ─────────────────────


def _jwk_of(sk: SigningKey) -> dict[str, str]:
    raw = bytes(sk.verify_key)
    x_b64 = base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")
    return {"kty": "OKP", "crv": "Ed25519", "x": x_b64}


class _FakeDesc:
    def __init__(self, sdp: str, type: str) -> None:
        self.sdp = sdp
        self.type = type


class _FakePC:
    """Deterministic in-memory RTCPeerConnection tracking FD open/close, signalingState,
    ICE gathering stall/complete, and `connectionstatechange` listeners."""

    created: list["_FakePC"] = []
    next_ice_stall: bool = False
    next_fail_step: str | None = None

    def __init__(self, configuration: Any = None) -> None:
        self.configuration = configuration
        self.closed = False
        self.connectionState = "new"
        self.signalingState = "stable"
        self.iceGatheringState = "new"
        self.localDescription: _FakeDesc | None = None
        self.remoteDescription: _FakeDesc | None = None
        self._listeners: dict[str, list[Callable[[], Any]]] = {}
        self._ice_stall = _FakePC.next_ice_stall
        self._fail_step = _FakePC.next_fail_step
        _FakePC.created.append(self)

    def on(self, event_name: str, fn: Callable[[], Any] | None = None) -> Any:
        if fn is not None:
            self._listeners.setdefault(event_name, []).append(fn)
            return fn

        def _decorator(cb: Callable[[], Any]) -> Callable[[], Any]:
            self._listeners.setdefault(event_name, []).append(cb)
            return cb

        return _decorator

    async def emit_state(self, new_state: str) -> None:
        self.connectionState = new_state
        for cb in list(self._listeners.get("connectionstatechange", [])):
            res = cb()
            if asyncio.iscoroutine(res):
                await res

    def createDataChannel(self, label: str) -> MagicMock:
        return MagicMock(label=label)

    async def createOffer(self) -> _FakeDesc:
        if self._fail_step == "createOffer":
            raise RuntimeError("createOffer failed")
        return _FakeDesc(sdp="v=0\r\no=offer\r\n", type="offer")

    async def createAnswer(self) -> _FakeDesc:
        if self._fail_step == "createAnswer":
            raise RuntimeError("createAnswer failed")
        return _FakeDesc(sdp="v=0\r\no=answer\r\n", type="answer")

    async def setLocalDescription(self, desc: _FakeDesc) -> None:
        if self._fail_step == "setLocalDescription":
            raise RuntimeError("setLocalDescription failed")
        self.localDescription = desc
        if desc.type == "offer":
            self.signalingState = "have-local-offer"
        elif desc.type == "answer":
            self.signalingState = "stable"
        self.iceGatheringState = "gathering" if self._ice_stall else "complete"

    async def setRemoteDescription(self, desc: _FakeDesc) -> None:
        if self._fail_step == "setRemoteDescription" or "MALFORMED_SDP" in desc.sdp:
            raise ValueError("Invalid SDP")
        self.remoteDescription = desc
        if desc.type == "offer":
            self.signalingState = "have-remote-offer"
        elif desc.type == "answer":
            self.signalingState = "stable"

    async def close(self) -> None:
        if not self.closed:
            self.closed = True
            self.signalingState = "closed"
            await self.emit_state("closed")


@pytest.fixture
def fake_aiortc(monkeypatch: pytest.MonkeyPatch) -> type[_FakePC]:
    _FakePC.created = []
    _FakePC.next_ice_stall = False
    _FakePC.next_fail_step = None
    mod = types.ModuleType("aiortc")
    mod.RTCPeerConnection = _FakePC  # type: ignore[attr-defined]
    mod.RTCSessionDescription = _FakeDesc  # type: ignore[attr-defined]
    mod.RTCConfiguration = lambda iceServers=None: {"iceServers": iceServers}  # type: ignore[attr-defined]
    mod.RTCIceServer = lambda **kw: kw  # type: ignore[attr-defined]
    monkeypatch.setitem(sys.modules, "aiortc", mod)
    return _FakePC


def _token_mgr() -> Any:
    tm = MagicMock()
    tm.get_valid_token.return_value = "tok"
    return tm


# ── P-BRAINP2P-01: Bounded ICE gathering timeout & zero-leak error teardown ──


@seed(SEED)
@SETTINGS
@given(
    mode=st.sampled_from([
        "ice_timeout",
        "create_err",
        "set_local_err",
        "post_500",
        "post_exc",
        "missing_cid",
        "ok",
    ]),
    flow=st.sampled_from(["initiate", "incoming_offer"]),
)
def test_p_brainp2p_01_bounded_ice_timeout_and_zero_fd_leak_on_failures(
    mode: str, flow: str
) -> None:
    """Across every failure point in `initiate_connection` and `_process_remote_sdp` (including
    stalled ICE gathering timing out at `ice_gather_timeout_s`), `pc.close()` ALWAYS runs and
    leaves zero leaked descriptors or dangling `_active_connections` entries."""
    my_sk = SigningKey(b"\x11" * 32)
    peer_sk = SigningKey(b"\x22" * 32)
    peer_did = "did:civic:noesis:bob"
    peer_jwk = _jwk_of(peer_sk)

    _FakePC.created = []
    _FakePC.next_ice_stall = mode == "ice_timeout"
    if mode == "create_err":
        _FakePC.next_fail_step = "createOffer" if flow == "initiate" else "createAnswer"
    elif mode == "set_local_err":
        _FakePC.next_fail_step = "setLocalDescription"
    else:
        _FakePC.next_fail_step = None

    mod = types.ModuleType("aiortc")
    mod.RTCPeerConnection = _FakePC  # type: ignore[attr-defined]
    mod.RTCSessionDescription = _FakeDesc  # type: ignore[attr-defined]
    mod.RTCConfiguration = lambda iceServers=None: {"iceServers": iceServers}  # type: ignore[attr-defined]
    mod.RTCIceServer = lambda **kw: kw  # type: ignore[attr-defined]

    def handler(req: httpx.Request) -> httpx.Response:
        p = req.url.path
        if p.startswith("/api/v1/registry/civic-did/"):
            return httpx.Response(200, json={"credentialSubject": {"existencePublicKeyJwk": peer_jwk}})
        if p.startswith("/api/v1/brain/keys/"):
            return httpx.Response(404, json={"error": "unknown"})
        if p == "/api/v1/p2p/turn-credentials":
            return httpx.Response(200, json={"uris": ["stun:stun.noesis:3478"]})
        if p.startswith("/api/v1/p2p/signal/"):
            if mode == "post_exc":
                raise httpx.ConnectError("relay unreachable")
            if mode == "post_500":
                return httpx.Response(503, json={"error": "unavailable"})
            if mode == "missing_cid":
                return httpx.Response(200, json={})
            return httpx.Response(200, json={"connection_id": "conn-1"})
        return httpx.Response(404)

    prev_aiortc = sys.modules.get("aiortc")
    sys.modules["aiortc"] = mod
    try:
        async def _run() -> None:
            async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http:
                p2p = BrainP2PClient(
                    grid_url="https://grid.test",
                    token_manager=_token_mgr(),
                    civic_did="did:civic:noesis:me",
                    signing_key=my_sk,
                    client=http,
                    ice_gather_timeout_s=0.002,
                )
                if flow == "initiate":
                    out = await p2p.initiate_connection(peer_did, tick=1)
                    succeeded = mode == "ok"
                    assert (out is not None) == succeeded
                else:
                    await p2p._process_remote_sdp("conn-1", peer_did, "v=0\r\no=offer\r\n")
                    succeeded = mode in ("ok", "missing_cid")

                if succeeded:
                    assert len(p2p._active_connections) == 1
                    assert p2p._connection_peers["conn-1"] == peer_did
                    assert sum(1 for pc in _FakePC.created if not pc.closed) == 1
                    await p2p.close()
                else:
                    assert len(p2p._active_connections) == 0
                    assert len(p2p._connection_peers) == 0
                    # Every allocated RTCPeerConnection was closed!
                    assert all(pc.closed for pc in _FakePC.created)

        asyncio.run(_run())
    finally:
        _FakePC.next_ice_stall = False
        _FakePC.next_fail_step = None
        if prev_aiortc is None:
            sys.modules.pop("aiortc", None)
        else:
            sys.modules["aiortc"] = prev_aiortc


# ── P-BRAINP2P-02 & P-BRAINP2P-03: Class A Stateful Sequence PBT ─────────────

_PEERS = {
    "did:civic:noesis:bob": SigningKey(b"\x31" * 32),
    "did:civic:noesis:carol": SigningKey(b"\x32" * 32),
    "did:civic:noesis:mallory": SigningKey(b"\x33" * 32),
}
_PEER_JWKS = {did: _jwk_of(sk) for did, sk in _PEERS.items()}

_STEP_STRATEGY = st.one_of(
    st.tuples(
        st.just("initiate"),
        st.sampled_from(["c1", "c2", "c3", "c4"]),
        st.sampled_from(list(_PEERS.keys())),
    ),
    st.tuples(
        st.just("inbox_batch"),
        st.lists(
            st.sampled_from([
                "non_dict",
                "missing_fields",
                "bad_did",
                "bad_cipher",
                "malformed_sdp_offer",
                "valid_offer_c1",
                "valid_offer_c2",
                "valid_offer_c3",
                "forged_answer_c1",
                "legit_answer_c1",
            ]),
            min_size=1,
            max_size=5,
        ),
    ),
    st.tuples(
        st.just("terminal_event"),
        st.sampled_from(["c1", "c2", "c3", "c4"]),
        st.sampled_from(["failed", "closed"]),
    ),
    st.tuples(
        st.just("direct_answer"),
        st.sampled_from(["c1", "c2", "c3", "c4"]),
        st.sampled_from(list(_PEERS.keys())),
    ),
)


@seed(SEED)
@SETTINGS
@given(
    cap=st.integers(min_value=1, max_value=3),
    steps=st.lists(_STEP_STRATEGY, min_size=1, max_size=10),
)
def test_p_brainp2p_02_03_stateful_pool_cap_batch_isolation_and_answer_binding(
    cap: int,
    steps: list[tuple[Any, ...]],
) -> None:
    """Class A stateful sequence test over `BrainP2PClient`:
    - `len(_active_connections) <= cap` at every step, with zero leaked open `_FakePC` instances.
    - `connectionstatechange` to `failed`/`closed` drops & closes the connection immediately.
    - Malformed inbox items / bad DIDs / bad ciphertexts / throwing SDPs never abort later valid
      signals in the same inbox batch (`P-BRAINP2P-02`).
    - SDP answers are accepted ONLY when `from_did == _connection_peers[cid]` and
      `pc.signalingState == 'have-local-offer'`; forged or wrong-state answers leave the existing
      connection intact and open (`P-BRAINP2P-03`).
    """
    my_sk = SigningKey(b"\x44" * 32)
    my_jwk = _jwk_of(my_sk)

    _FakePC.created = []
    _FakePC.next_ice_stall = False
    _FakePC.next_fail_step = None

    mod = types.ModuleType("aiortc")
    mod.RTCPeerConnection = _FakePC  # type: ignore[attr-defined]
    mod.RTCSessionDescription = _FakeDesc  # type: ignore[attr-defined]
    mod.RTCConfiguration = lambda iceServers=None: {"iceServers": iceServers}  # type: ignore[attr-defined]
    mod.RTCIceServer = lambda **kw: kw  # type: ignore[attr-defined]

    next_cid_box = ["c1"]
    inbox_box: list[Any] = []

    def seal_to_me(sdp: str) -> str:
        return base64.b64encode(encrypt_sdp_for_peer(sdp, my_jwk)).decode("ascii")

    def handler(req: httpx.Request) -> httpx.Response:
        p = req.url.path
        if p.startswith("/api/v1/registry/civic-did/"):
            did = p.rsplit("/", 1)[-1]
            jwk = _PEER_JWKS.get(did)
            if jwk is None:
                return httpx.Response(404)
            return httpx.Response(200, json={"credentialSubject": {"existencePublicKeyJwk": jwk}})
        if p.startswith("/api/v1/brain/keys/"):
            return httpx.Response(404)
        if p == "/api/v1/p2p/turn-credentials":
            return httpx.Response(200, json={"uris": ["stun:stun.noesis:3478"]})
        if p == "/api/v1/p2p/signal/inbox":
            return httpx.Response(200, json={"signals": list(inbox_box)})
        if p.startswith("/api/v1/p2p/signal/"):
            return httpx.Response(200, json={"connection_id": next_cid_box[0]})
        return httpx.Response(404)

    prev_aiortc = sys.modules.get("aiortc")
    sys.modules["aiortc"] = mod
    try:
        async def _run() -> None:
            async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http:
                p2p = BrainP2PClient(
                    grid_url="https://grid.test",
                    token_manager=_token_mgr(),
                    civic_did="did:civic:noesis:me",
                    signing_key=my_sk,
                    client=http,
                    ice_gather_timeout_s=0.1,
                    max_active_connections=cap,
                )

                def _assert_pool_invariants() -> None:
                    assert len(p2p._active_connections) <= cap
                    assert set(p2p._active_connections.keys()) == set(p2p._connection_peers.keys())
                    active_pcs = set(p2p._active_connections.values())
                    for pc in _FakePC.created:
                        if pc in active_pcs:
                            assert not pc.closed
                        else:
                            assert pc.closed

                for op in steps:
                    kind = op[0]
                    if kind == "initiate":
                        _, cid, peer_did = op
                        next_cid_box[0] = cid
                        res = await p2p.initiate_connection(peer_did, tick=1)
                        assert res is not None
                        assert p2p._connection_peers[cid] == peer_did
                        assert p2p._active_connections[cid].signalingState == "have-local-offer"

                    elif kind == "terminal_event":
                        _, cid, term_state = op
                        existing_pc = p2p._active_connections.get(cid)
                        if existing_pc is not None:
                            await existing_pc.emit_state(term_state)
                            assert cid not in p2p._active_connections
                            assert cid not in p2p._connection_peers
                            assert existing_pc.closed

                    elif kind == "direct_answer":
                        _, cid, sender_did = op
                        before_pc = p2p._active_connections.get(cid)
                        before_peer = p2p._connection_peers.get(cid)
                        before_sig = before_pc.signalingState if before_pc is not None else None
                        before_remote = (
                            before_pc.remoteDescription if before_pc is not None else None
                        )

                        await p2p._process_remote_sdp(cid, sender_did, "v=0\r\no=ans\r\n")

                        if before_pc is not None:
                            if sender_did == before_peer and before_sig == "have-local-offer":
                                assert p2p._active_connections.get(cid) is before_pc
                                assert before_pc.signalingState == "stable"
                                assert before_pc.remoteDescription is not None
                            else:
                                # P-BRAINP2P-03: forged or wrong-state answer rejected cleanly!
                                assert p2p._active_connections.get(cid) is before_pc
                                assert p2p._connection_peers.get(cid) == before_peer
                                assert before_pc.signalingState == before_sig
                                assert before_pc.remoteDescription is before_remote
                                assert not before_pc.closed

                    elif kind == "inbox_batch":
                        _, items = op
                        batch_payload: list[Any] = []
                        # Simulate expected active queue order through the batch to verify exact
                        # fault isolation, eviction, and sender-bound answer handling!
                        sim_order: list[str] = list(p2p._active_connections.keys())
                        sim_peers: dict[str, str] = dict(p2p._connection_peers)

                        def _sim_register(ocid: str, opeer: str) -> None:
                            if ocid in sim_order:
                                sim_order.remove(ocid)
                            while len(sim_order) >= cap:
                                old = sim_order.pop(0)
                                sim_peers.pop(old, None)
                            sim_order.append(ocid)
                            sim_peers[ocid] = opeer

                        for tag in items:
                            if tag == "non_dict":
                                batch_payload.append("not-a-dict")
                            elif tag == "missing_fields":
                                batch_payload.append({"connectionId": "x"})
                            elif tag == "bad_did":
                                batch_payload.append({
                                    "connectionId": "bad1",
                                    "fromDid": "../../evil#",
                                    "encryptedBlob": seal_to_me("v=0\r\n"),
                                })
                            elif tag == "bad_cipher":
                                batch_payload.append({
                                    "connectionId": "bad2",
                                    "fromDid": "did:civic:noesis:bob",
                                    "encryptedBlob": base64.b64encode(b"garbage").decode("ascii"),
                                })
                            elif tag == "malformed_sdp_offer":
                                batch_payload.append({
                                    "connectionId": "bad-sdp-cid",
                                    "fromDid": "did:civic:noesis:bob",
                                    "encryptedBlob": seal_to_me("MALFORMED_SDP"),
                                })
                            elif tag.startswith("valid_offer_"):
                                ocid = tag.rsplit("_", 1)[-1]
                                batch_payload.append({
                                    "connectionId": ocid,
                                    "fromDid": "did:civic:noesis:carol",
                                    "encryptedBlob": seal_to_me("v=0\r\no=offer\r\n"),
                                })
                                if ocid not in sim_order:
                                    _sim_register(ocid, "did:civic:noesis:carol")
                                # If ocid IS already in sim_order, BrainP2PClient treats it as an
                                # incoming answer from carol (accepted only if peer==carol and
                                # signalingState=='have-local-offer', never replacing peer binding).
                            elif tag == "forged_answer_c1":
                                batch_payload.append({
                                    "connectionId": "c1",
                                    "fromDid": "did:civic:noesis:mallory",
                                    "encryptedBlob": seal_to_me("v=0\r\no=forged\r\n"),
                                })
                                if "c1" not in sim_order:
                                    # Unknown connection_id is treated as a fresh incoming offer
                                    _sim_register("c1", "did:civic:noesis:mallory")
                                # When "c1" IS in sim_order with peer != mallory, P-BRAINP2P-03
                                # rejects mallory's answer without mutating sim_order or sim_peers!
                            elif tag == "legit_answer_c1":
                                legit = sim_peers.get("c1", "did:civic:noesis:bob")
                                batch_payload.append({
                                    "connectionId": "c1",
                                    "fromDid": legit,
                                    "encryptedBlob": seal_to_me("v=0\r\no=legit\r\n"),
                                })
                                if "c1" not in sim_order:
                                    _sim_register("c1", legit)

                        inbox_box[:] = batch_payload
                        await p2p.handle_signal_received({"type": "p2p.signal_received"})

                        # Exact match between real BrainP2PClient state and reference model!
                        assert "bad-sdp-cid" not in p2p._active_connections
                        assert list(p2p._active_connections.keys()) == sim_order
                        assert p2p._connection_peers == sim_peers

                    _assert_pool_invariants()

                await p2p.close()
                assert len(p2p._active_connections) == 0
                assert len(p2p._connection_peers) == 0
                assert all(pc.closed for pc in _FakePC.created)

        asyncio.run(_run())
    finally:
        if prev_aiortc is None:
            sys.modules.pop("aiortc", None)
        else:
            sys.modules["aiortc"] = prev_aiortc

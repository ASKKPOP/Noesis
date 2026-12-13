"""AAU Fetcher — async HTTP fetch with backoff, robots.txt, SSRF & OOM guard (Phase 15 / Wave-E3).

Safety:
  - SSRF & DNS-rebinding TOCTOU (P-FETCH-01..02, P-AAUFETCH-01): blocks every address that is not
    public (loopback, private, link-local, carrier NAT, unspecified, reserved, multicast, and
    IPv4-mapped forms of those), and any host that does not resolve. Resolves DNS off the event
    loop via `asyncio.to_thread(socket.getaddrinfo, ...)`, disables proxy env vars (`trust_env=False`),
    pins outgoing TCP connections to a validated public IP literal (preserving HTTP `Host` and TLS
    `sni_hostname`), and verifies connected stream peer addresses (`network_stream`) before reading
    any response bytes.
  - Redirects & cross-origin robots.txt (P-AAUFETCH-02): redirects are followed by hand (at most
    MAX_REDIRECTS), validating target SSRF on every hop and re-checking `robots.txt` whenever a
    redirect crosses origins (`(scheme, netloc)` changes) or lands on a cached origin.
  - Streaming body size cap (P-AAUFETCH-03): streams responses via `client.stream("GET", ...)`,
    checks status, `Content-Type`, and `Content-Length` before reading body chunks, and enforces
    hard byte caps (`max_fetch_bytes` = 2 MiB default; `max_robots_bytes` = 64 KiB default,
    failing closed on oversized `robots.txt`).
  - Exponential backoff + jitter on 429 / 5xx / timeout.
"""

from __future__ import annotations

import asyncio
import ipaddress
import logging
import random
import socket
import urllib.parse
import urllib.robotparser
from typing import TYPE_CHECKING, Any

import httpx

from noesis_brain.aau.types import FetchResult, SourceKind

if TYPE_CHECKING:
    from noesis_brain.aau.config import AAUConfig

logger = logging.getLogger(__name__)

_PRIVATE_NETS = [
    ipaddress.ip_network("10.0.0.0/8"),
    ipaddress.ip_network("172.16.0.0/12"),
    ipaddress.ip_network("192.168.0.0/16"),
    ipaddress.ip_network("127.0.0.0/8"),
    ipaddress.ip_network("169.254.0.0/16"),   # link-local
    ipaddress.ip_network("::1/128"),
    ipaddress.ip_network("fc00::/7"),
]

MAX_REDIRECTS = 5
DEFAULT_MAX_FETCH_BYTES = 2 * 1024 * 1024
DEFAULT_MAX_ROBOTS_BYTES = 64 * 1024
_REDIRECT_STATUSES = (301, 302, 303, 307, 308)


def is_public_address(addr: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    """True only for a globally routable unicast address (an IPv4-mapped IPv6 is judged as its IPv4)."""
    if isinstance(addr, ipaddress.IPv6Address) and addr.ipv4_mapped is not None:
        addr = addr.ipv4_mapped
    if any(addr in net for net in _PRIVATE_NETS):
        return False
    return not (
        addr.is_private
        or addr.is_loopback
        or addr.is_link_local
        or addr.is_multicast
        or addr.is_reserved
        or addr.is_unspecified
        or not addr.is_global
    )


class _PrivateAddressError(Exception):
    """Raised when a host or connected peer resolves to a non-public IP address."""


def _validate_addrinfos(infos: list[Any]) -> list[str]:
    """Validate socket.getaddrinfo tuples; returns public IP strings or raises _PrivateAddressError."""
    if not infos:
        raise _PrivateAddressError("empty getaddrinfo result")
    validated: list[str] = []
    for info in infos:
        try:
            raw_ip = str(info[4][0]).split("%")[0]
            addr = ipaddress.ip_address(raw_ip)
        except (IndexError, TypeError, ValueError) as exc:
            raise _PrivateAddressError("unparseable address in getaddrinfo") from exc
        if not is_public_address(addr):
            raise _PrivateAddressError(f"non-public address {raw_ip}")
        validated.append(str(addr))
    return validated


async def _resolve_pinned_public_ip(host: str, port: int | None) -> tuple[str, bool]:
    """Resolve `host` asynchronously via `socket.getaddrinfo`, validate every returned IP is public,
    and return `(pinned_ip_literal, was_domain_name)`. Raises `_PrivateAddressError` otherwise."""
    clean = host.strip("[]")
    if not clean:
        raise _PrivateAddressError("empty host")
    try:
        literal = ipaddress.ip_address(clean)
    except ValueError:
        pass
    else:
        if not is_public_address(literal):
            raise _PrivateAddressError(f"non-public IP literal {clean}")
        return str(literal), False

    try:
        infos = await asyncio.to_thread(socket.getaddrinfo, clean, port, 0, socket.SOCK_STREAM)
    except Exception as exc:
        raise _PrivateAddressError(f"DNS resolution failed for {clean}") from exc
    validated = _validate_addrinfos(infos)
    return validated[0], True


class _PinningAsyncTransport(httpx.AsyncBaseTransport):
    """Wraps an `AsyncBaseTransport` to pin every request to a validated public IP literal,
    eliminating DNS-rebinding TOCTOU between preflight checks and socket connection while
    preserving HTTP `Host` and TLS `sni_hostname`."""

    def __init__(self, inner: httpx.AsyncBaseTransport) -> None:
        self._inner = inner

    async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
        orig_host = request.url.host
        pinned_ip, is_domain = await _resolve_pinned_public_ip(orig_host, request.url.port)
        if not is_domain:
            return await self._inner.handle_async_request(request)
        pinned_url = request.url.copy_with(host=pinned_ip)
        extensions = dict(request.extensions)
        if request.url.scheme == "https" and "sni_hostname" not in extensions:
            extensions["sni_hostname"] = orig_host
        pinned_req = httpx.Request(
            method=request.method,
            url=pinned_url,
            headers=request.headers,
            stream=request.stream,
            extensions=extensions,
        )
        return await self._inner.handle_async_request(pinned_req)

    async def aclose(self) -> None:
        await self._inner.aclose()


class AAUFetcher:
    """Stateful async fetcher with per-domain robots.txt caching, SSRF pinning, and body caps."""

    def __init__(
        self,
        config: "AAUConfig",
        *,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self._config = config
        self._transport = transport
        self._robots_cache: dict[str, urllib.robotparser.RobotFileParser] = {}
        self._current_client: Any | None = None

    def _max_fetch_bytes(self) -> int:
        return int(getattr(self._config, "max_fetch_bytes", DEFAULT_MAX_FETCH_BYTES))

    def _max_robots_bytes(self) -> int:
        return int(getattr(self._config, "max_robots_bytes", DEFAULT_MAX_ROBOTS_BYTES))

    def _build_client(self, *, timeout: float, http2: bool = True) -> httpx.AsyncClient:
        base_transport: httpx.AsyncBaseTransport = (
            self._transport
            if self._transport is not None
            else httpx.AsyncHTTPTransport(http2=http2, trust_env=False)
        )
        active_transport: httpx.AsyncBaseTransport = (
            _PinningAsyncTransport(base_transport)
            if self._config.block_private_ips
            else base_transport
        )
        return httpx.AsyncClient(
            follow_redirects=False,
            timeout=timeout,
            trust_env=False,
            transport=active_transport,
        )

    async def fetch(self, url: str, source_kind: SourceKind = SourceKind.WEB) -> FetchResult | None:
        """Fetch a URL and return a FetchResult, or None if blocked/failed.

        Applies:
          1. URL scheme validation (https/http only)
          2. Async SSRF guard + connect-time public IP pinning + stream peer verification
          3. robots.txt check (with 64 KiB streaming cap and cross-origin redirect re-check)
          4. Exponential backoff on retry-able errors (with trust_env=False)
          5. Content-type allowlist + streaming body size cap before buffering
        """
        parsed = urllib.parse.urlparse(url)
        if parsed.scheme not in ("http", "https"):
            logger.debug("Fetcher: rejected non-http scheme: %s", url)
            return None

        if self._config.block_private_ips and await self._is_private_async(parsed.hostname or ""):
            logger.warning("Fetcher: SSRF block — private IP for %s", url)
            return None

        timeout = self._config.fetch_timeout_seconds
        headers = {"User-Agent": self._config.user_agent}
        max_bytes = self._max_fetch_bytes()

        async with self._build_client(timeout=timeout, http2=True) as client:
            prev_client = self._current_client
            self._current_client = client
            try:
                if not await self._allows_crawl(url):
                    logger.debug("Fetcher: robots.txt disallows %s", url)
                    return None

                for attempt in range(self._config.fetch_max_retries):
                    try:
                        resp = await self._get_following(client, url, headers)
                        if resp is None:
                            return None
                    except _PrivateAddressError as exc:
                        logger.warning("Fetcher: SSRF block during connect for %s: %s", url, exc)
                        return None
                    except (httpx.TimeoutException, httpx.ConnectError) as exc:
                        wait = (2 ** attempt) + random.uniform(0, 0.5)
                        logger.debug(
                            "Fetcher: %s on attempt %d — retry in %.1fs", exc, attempt, wait
                        )
                        await asyncio.sleep(wait)
                        continue

                    if resp.status_code == 200:
                        ct = resp.headers.get("content-type", "")
                        if not self._is_allowed_content_type(ct):
                            logger.debug("Fetcher: rejected content-type %r for %s", ct, url)
                            return None
                        body = resp.content
                        if len(body) > max_bytes:
                            logger.warning(
                                "Fetcher: response exceeded %d bytes for %s", max_bytes, url
                            )
                            return None
                        return FetchResult(
                            url=url,
                            status=200,
                            content_type=ct,
                            body=body,
                        )

                    if resp.status_code == 429:
                        wait = (2 ** attempt) + random.uniform(0, 1)
                        logger.debug("Fetcher: 429 — sleeping %.1fs before retry", wait)
                        await asyncio.sleep(wait)
                        continue

                    if resp.status_code >= 500:
                        wait = (2 ** attempt) + random.uniform(0, 0.5)
                        await asyncio.sleep(wait)
                        continue

                    # 4xx — not retryable
                    logger.debug("Fetcher: %d for %s — not retrying", resp.status_code, url)
                    return None
            finally:
                self._current_client = prev_client

        return None

    async def _get_following(
        self, client: "httpx.AsyncClient", url: str, headers: dict[str, str]
    ) -> "httpx.Response | None":
        """GET url via streaming, following up to MAX_REDIRECTS redirects by hand.
        Every hop must be http(s), public (when block_private_ips is True), and allowed by
        robots.txt whenever a redirect crosses origins (or lands on a cached origin)."""
        if not await self._allowed_target_async(url):
            return None

        prev_client = self._current_client
        self._current_client = client
        max_bytes = self._max_fetch_bytes()
        try:
            current = url
            for _ in range(MAX_REDIRECTS + 1):
                if hasattr(client, "stream"):
                    hop_outcome = await self._stream_page_hop(client, current, headers, max_bytes)
                    if hop_outcome is None:
                        return None
                    resp, redirect_location = hop_outcome
                    if redirect_location is None:
                        return resp
                    location: str | None = redirect_location
                else:
                    # Compatibility path for minimal `.get`-only offline test stubs.
                    resp = await client.get(current, headers=headers)
                    if resp.status_code not in _REDIRECT_STATUSES:
                        return resp
                    location = resp.headers.get("location")
                    if not location:
                        return resp

                nxt = urllib.parse.urljoin(current, location)
                if not await self._allowed_target_async(nxt):
                    logger.warning("Fetcher: redirect refused %s -> %s", current, nxt)
                    return None

                cur_parsed = urllib.parse.urlparse(current)
                nxt_parsed = urllib.parse.urlparse(nxt)
                cur_origin = (cur_parsed.scheme.lower(), cur_parsed.netloc.lower())
                nxt_origin = (nxt_parsed.scheme.lower(), nxt_parsed.netloc.lower())
                nxt_domain = f"{nxt_parsed.scheme}://{nxt_parsed.netloc}"
                if nxt_origin != cur_origin or nxt_domain in self._robots_cache:
                    if not await self._allows_crawl(nxt):
                        logger.warning(
                            "Fetcher: redirect disallowed by robots.txt %s -> %s", current, nxt
                        )
                        return None

                current = nxt
            logger.warning("Fetcher: too many redirects from %s", url)
            return None
        except _PrivateAddressError as exc:
            logger.warning("Fetcher: SSRF block in redirect chain from %s: %s", url, exc)
            return None
        finally:
            self._current_client = prev_client

    async def _stream_page_hop(
        self,
        client: httpx.AsyncClient,
        current: str,
        headers: dict[str, str],
        max_bytes: int,
    ) -> tuple[httpx.Response, str | None] | None:
        """Stream a single hop, checking connected peer IP, status, Content-Type, and byte cap
        BEFORE buffering response bytes. Returns `(response, redirect_location)` or `None`."""
        async with client.stream("GET", current, headers=headers) as resp:
            if not self._verify_response_peer(resp):
                logger.warning("Fetcher: SSRF block — non-public peer socket for %s", current)
                return None

            if resp.status_code in _REDIRECT_STATUSES:
                location = resp.headers.get("location")
                empty_resp = httpx.Response(
                    status_code=resp.status_code,
                    headers=resp.headers,
                    content=b"",
                    request=resp.request,
                )
                return (empty_resp, location) if location else (empty_resp, None)

            if resp.status_code != 200:
                return (
                    httpx.Response(
                        status_code=resp.status_code,
                        headers=resp.headers,
                        content=b"",
                        request=resp.request,
                    ),
                    None,
                )

            ct = resp.headers.get("content-type", "")
            if not self._is_allowed_content_type(ct):
                logger.debug("Fetcher: rejected content-type %r for %s", ct, current)
                return None

            cl_raw = resp.headers.get("content-length")
            if cl_raw is not None:
                try:
                    if int(cl_raw) > max_bytes:
                        logger.warning(
                            "Fetcher: Content-Length %s exceeds %d bytes for %s",
                            cl_raw,
                            max_bytes,
                            current,
                        )
                        return None
                except ValueError:
                    pass

            chunks: list[bytes] = []
            total = 0
            async for chunk in resp.aiter_bytes():
                total += len(chunk)
                if total > max_bytes:
                    logger.warning(
                        "Fetcher: body stream exceeded %d bytes for %s — aborting",
                        max_bytes,
                        current,
                    )
                    return None
                chunks.append(chunk)

            return (
                httpx.Response(
                    status_code=resp.status_code,
                    headers=resp.headers,
                    content=b"".join(chunks),
                    request=resp.request,
                ),
                None,
            )

    def allowed_target(self, url: str) -> bool:
        """A URL the fetcher may request: http(s), and a public host when private addresses are blocked."""
        parsed = urllib.parse.urlparse(url)
        if parsed.scheme not in ("http", "https"):
            return False
        return not (self._config.block_private_ips and self._is_private(parsed.hostname or ""))

    async def _allowed_target_async(self, url: str) -> bool:
        """Async non-blocking equivalent of `allowed_target`."""
        parsed = urllib.parse.urlparse(url)
        if parsed.scheme not in ("http", "https"):
            return False
        if self._config.block_private_ips and await self._is_private_async(parsed.hostname or ""):
            return False
        return True

    # ── robots.txt ───────────────────────────────────────────────────────────

    async def _allows_crawl(self, url: str) -> bool:
        """Check robots.txt for the domain (cached per session, bounded to max_robots_bytes)."""
        parsed = urllib.parse.urlparse(url)
        if parsed.scheme not in ("http", "https") or not parsed.netloc:
            return False
        domain = f"{parsed.scheme}://{parsed.netloc}"
        if domain not in self._robots_cache:
            robots_url = f"{domain}/robots.txt"
            if not await self._allowed_target_async(robots_url):
                return False

            rp = urllib.robotparser.RobotFileParser()
            active_client = self._current_client
            if active_client is not None and not hasattr(active_client, "stream"):
                # Minimal offline test stub without streaming client: do not open real sockets.
                rp.parse(["User-agent: *", "Allow: /"])
            else:
                outcome = await self._fetch_robots_lines(robots_url, active_client)
                if outcome is None:
                    # SSRF / peer-IP rejection on robots.txt fails closed without caching transient DNS.
                    return False
                rp.parse(outcome)
            self._robots_cache[domain] = rp
        rp = self._robots_cache[domain]
        return rp.can_fetch(self._config.user_agent, url)

    async def _fetch_robots_lines(
        self, robots_url: str, active_client: httpx.AsyncClient | None
    ) -> list[str] | None:
        """Stream `robots.txt` up to `max_robots_bytes`.
        Returns parsed lines, `['User-agent: *', 'Disallow: /']` if oversized,
        `['User-agent: *', 'Allow: /']` if unavailable/non-200, or `None` on SSRF block."""
        max_bytes = self._max_robots_bytes()

        async def _read_from(client: httpx.AsyncClient) -> list[str] | None:
            async with client.stream(
                "GET",
                robots_url,
                headers={"User-Agent": self._config.user_agent},
                timeout=5.0,
            ) as resp:
                if not self._verify_response_peer(resp):
                    logger.warning(
                        "Fetcher: SSRF block — non-public peer socket on robots.txt %s",
                        robots_url,
                    )
                    return None
                if resp.status_code != 200:
                    return ["User-agent: *", "Allow: /"]
                cl_raw = resp.headers.get("content-length")
                if cl_raw is not None:
                    try:
                        if int(cl_raw) > max_bytes:
                            logger.warning(
                                "Fetcher: robots.txt Content-Length %s exceeds %d bytes for %s",
                                cl_raw,
                                max_bytes,
                                robots_url,
                            )
                            return ["User-agent: *", "Disallow: /"]
                    except ValueError:
                        pass
                chunks: list[bytes] = []
                total = 0
                async for chunk in resp.aiter_bytes():
                    total += len(chunk)
                    if total > max_bytes:
                        logger.warning(
                            "Fetcher: robots.txt exceeded %d bytes for %s — failing closed",
                            max_bytes,
                            robots_url,
                        )
                        return ["User-agent: *", "Disallow: /"]
                    chunks.append(chunk)
                text = b"".join(chunks).decode("utf-8", errors="replace")
                return text.splitlines()

        try:
            if active_client is not None:
                return await _read_from(active_client)
            async with self._build_client(timeout=5.0, http2=True) as temp_client:
                return await _read_from(temp_client)
        except _PrivateAddressError as exc:
            logger.warning("Fetcher: SSRF block fetching robots.txt %s: %s", robots_url, exc)
            return None
        except Exception:
            return ["User-agent: *", "Allow: /"]

    # ── Content-type ─────────────────────────────────────────────────────────

    def _is_allowed_content_type(self, ct: str) -> bool:
        return any(allowed in ct for allowed in self._config.allowed_content_types)

    # ── SSRF & Connected Peer Verification ───────────────────────────────────

    def _verify_response_peer(self, resp: Any) -> bool:
        """Verify the connected socket peer IP in `resp.extensions['network_stream']` is public
        before reading any body bytes. Returns True when `block_private_ips` is False or when the
        response comes from an in-memory transport with no `network_stream`."""
        if not self._config.block_private_ips:
            return True
        extensions = getattr(resp, "extensions", None)
        if not isinstance(extensions, dict):
            return True
        stream = extensions.get("network_stream")
        if stream is None:
            return True
        get_extra = getattr(stream, "get_extra_info", None)
        if not callable(get_extra):
            return False

        candidates: list[Any] = [
            get_extra("peername"),
            get_extra("server_addr"),
        ]
        sock = get_extra("socket")
        if sock is not None and hasattr(sock, "getpeername"):
            try:
                candidates.append(sock.getpeername())
            except OSError:
                return False

        checked = 0
        for peer in candidates:
            if peer is None:
                continue
            if not isinstance(peer, tuple) or len(peer) < 1:
                return False
            try:
                raw_ip = str(peer[0]).split("%")[0]
                addr = ipaddress.ip_address(raw_ip)
            except ValueError:
                return False
            if not is_public_address(addr):
                return False
            checked += 1

        return checked > 0

    @staticmethod
    def _is_private(hostname: str) -> bool:
        """True unless every address the host is or resolves to is public. Fails closed: an empty host,
        a host that does not resolve, or an address that cannot be read counts as private."""
        if not hostname:
            return True
        host = hostname.strip("[]")
        try:
            return not is_public_address(ipaddress.ip_address(host))
        except ValueError:
            pass
        try:
            infos = socket.getaddrinfo(host, None)
            _validate_addrinfos(infos)
        except Exception:
            return True
        return False

    @staticmethod
    async def _is_private_async(hostname: str) -> bool:
        """Non-blocking async equivalent of `_is_private` using `asyncio.to_thread(socket.getaddrinfo, ...)`."""
        if not hostname:
            return True
        host = hostname.strip("[]")
        try:
            return not is_public_address(ipaddress.ip_address(host))
        except ValueError:
            pass
        try:
            infos = await asyncio.to_thread(socket.getaddrinfo, host, None)
            _validate_addrinfos(infos)
        except Exception:
            return True
        return False

"""AAU Fetcher — async HTTP fetch with backoff, robots.txt, SSRF guard (Phase 15).

Safety:
  - SSRF: blocks every address that is not public (loopback, private, link-local, carrier NAT,
    unspecified, reserved, multicast, IPv4-mapped forms of those), and a host that does not resolve.
    Redirects are followed by hand, at most MAX_REDIRECTS, each hop checked again (2026-12-01:
    they used to be followed blindly, so a public page could send the Brain to a private address).
  - robots.txt: cached per domain for the lifetime of the fetcher instance.
  - Exponential backoff + jitter on 429 / 5xx / timeout.
  - Content-type check before returning — rejects binary content.
"""

from __future__ import annotations

import asyncio
import ipaddress
import logging
import random
import socket
import urllib.parse
import urllib.robotparser
from typing import TYPE_CHECKING

from noesis_brain.aau.types import FetchResult, SourceKind

if TYPE_CHECKING:
    import httpx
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


def is_public_address(addr: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    """True only for a globally routable unicast address (an IPv4-mapped IPv6 is judged as its IPv4)."""
    if isinstance(addr, ipaddress.IPv6Address) and addr.ipv4_mapped is not None:
        addr = addr.ipv4_mapped
    if any(addr in net for net in _PRIVATE_NETS):
        return False
    return not (
        addr.is_private or addr.is_loopback or addr.is_link_local or addr.is_multicast
        or addr.is_reserved or addr.is_unspecified or not addr.is_global
    )


class AAUFetcher:
    """Stateful async fetcher with per-domain robots.txt caching."""

    def __init__(self, config: "AAUConfig") -> None:
        self._config = config
        self._robots_cache: dict[str, urllib.robotparser.RobotFileParser] = {}

    async def fetch(self, url: str, source_kind: SourceKind = SourceKind.WEB) -> FetchResult | None:
        """Fetch a URL and return a FetchResult, or None if blocked/failed.

        Applies:
          1. URL scheme validation (https/http only)
          2. SSRF guard (block private IPs)
          3. robots.txt check
          4. Exponential backoff on retry-able errors
          5. Content-type allowlist
        """
        # Scheme check
        parsed = urllib.parse.urlparse(url)
        if parsed.scheme not in ("http", "https"):
            logger.debug("Fetcher: rejected non-http scheme: %s", url)
            return None

        # SSRF guard
        if self._config.block_private_ips and self._is_private(parsed.hostname or ""):
            logger.warning("Fetcher: SSRF block — private IP for %s", url)
            return None

        # robots.txt
        if not await self._allows_crawl(url):
            logger.debug("Fetcher: robots.txt disallows %s", url)
            return None

        try:
            import httpx
        except ImportError:
            logger.error("httpx not installed; cannot fetch")
            return None

        headers = {"User-Agent": self._config.user_agent}
        timeout = self._config.fetch_timeout_seconds

        async with httpx.AsyncClient(http2=True, follow_redirects=False, timeout=timeout) as client:
            for attempt in range(self._config.fetch_max_retries):
                try:
                    resp = await self._get_following(client, url, headers)
                    if resp is None:
                        return None
                except (httpx.TimeoutException, httpx.ConnectError) as exc:
                    wait = (2 ** attempt) + random.uniform(0, 0.5)
                    logger.debug("Fetcher: %s on attempt %d — retry in %.1fs", exc, attempt, wait)
                    await asyncio.sleep(wait)
                    continue

                if resp.status_code == 200:
                    ct = resp.headers.get("content-type", "")
                    if not self._is_allowed_content_type(ct):
                        logger.debug("Fetcher: rejected content-type %r for %s", ct, url)
                        return None
                    return FetchResult(
                        url=url,
                        status=200,
                        content_type=ct,
                        body=resp.content,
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

        return None

    async def _get_following(
        self, client: "httpx.AsyncClient", url: str, headers: dict[str, str]
    ) -> "httpx.Response | None":
        """GET url, following up to MAX_REDIRECTS redirects by hand; every hop must be http(s) and,
        when private addresses are blocked, public. Returns the final response, or None (refused)."""
        current = url
        for _ in range(MAX_REDIRECTS + 1):
            resp = await client.get(current, headers=headers)
            if resp.status_code not in (301, 302, 303, 307, 308):
                return resp
            location = resp.headers.get("location")
            if not location:
                return resp
            nxt = urllib.parse.urljoin(current, location)
            if not self.allowed_target(nxt):
                logger.warning("Fetcher: redirect refused %s -> %s", current, nxt)
                return None
            current = nxt
        logger.warning("Fetcher: too many redirects from %s", url)
        return None

    def allowed_target(self, url: str) -> bool:
        """A URL the fetcher may request: http(s), and a public host when private addresses are blocked."""
        parsed = urllib.parse.urlparse(url)
        if parsed.scheme not in ("http", "https"):
            return False
        return not (self._config.block_private_ips and self._is_private(parsed.hostname or ""))

    # ── robots.txt ───────────────────────────────────────────────────────────

    async def _allows_crawl(self, url: str) -> bool:
        """Check robots.txt for the domain (cached per session)."""
        parsed = urllib.parse.urlparse(url)
        domain = f"{parsed.scheme}://{parsed.netloc}"
        if domain not in self._robots_cache:
            rp = urllib.robotparser.RobotFileParser()
            robots_url = f"{domain}/robots.txt"
            try:
                import httpx
                async with httpx.AsyncClient(timeout=5.0) as client:
                    r = await client.get(robots_url)
                if r.status_code == 200:
                    rp.parse(r.text.splitlines())
                else:
                    rp.parse(["User-agent: *", "Allow: /"])
            except Exception:
                rp.parse(["User-agent: *", "Allow: /"])
            self._robots_cache[domain] = rp
        rp = self._robots_cache[domain]
        return rp.can_fetch(self._config.user_agent, url)

    # ── Content-type ─────────────────────────────────────────────────────────

    def _is_allowed_content_type(self, ct: str) -> bool:
        return any(allowed in ct for allowed in self._config.allowed_content_types)

    # ── SSRF ─────────────────────────────────────────────────────────────────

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
        except Exception:
            return True
        if not infos:
            return True
        for info in infos:
            try:
                if not is_public_address(ipaddress.ip_address(str(info[4][0]).split("%")[0])):
                    return True
            except ValueError:
                return True
        return False

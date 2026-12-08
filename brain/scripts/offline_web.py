"""A fixed web for the connector differential, so that no request leaves the machine (P-TOOLCONN-03).

``PUBLIC_HOST`` resolves to a fixed public address and every page the fetcher is allowed to ask for is
``PAGE``. The fetcher's scheme check and address guard stay real, so every other URL is judged exactly as
in production. The test installs this in its own process and in the tools connector's.
"""
from __future__ import annotations

import socket
from collections.abc import Callable
from typing import Any

import httpx

from noesis_brain.aau.fetcher import AAUFetcher

PUBLIC_HOST = "example.org"
ADDRESS = "93.184.215.14"
MARK = "The lighthouse keeper counted"
PAGE = (
    "<html><head><title>A fixed page</title></head><body><article><h1>A fixed page</h1>"
    + "".join(f"<p>{MARK} {n} boats before the evening tide and wrote each one down in the log.</p>" for n in range(1, 9))
    + "</article></body></html>"
).encode()


def install() -> Callable[[], None]:
    """Put the fixed web in place; the returned function puts the real one back."""
    real = (socket.getaddrinfo, AAUFetcher._allows_crawl, AAUFetcher._get_following)

    def getaddrinfo(host: Any, port: Any, *args: Any, **kwargs: Any) -> Any:
        if host == PUBLIC_HOST:
            return [(socket.AF_INET, socket.SOCK_STREAM, socket.IPPROTO_TCP, "", (ADDRESS, port or 0))]
        return real[0](host, port, *args, **kwargs)

    async def allows_crawl(self: AAUFetcher, url: str) -> bool:
        return True

    async def get_following(self: AAUFetcher, client: Any, url: str, headers: dict) -> httpx.Response:
        return httpx.Response(200, headers={"content-type": "text/html; charset=utf-8"}, content=PAGE)

    socket.getaddrinfo = getaddrinfo
    AAUFetcher._allows_crawl = allows_crawl  # type: ignore[method-assign]
    AAUFetcher._get_following = get_following  # type: ignore[method-assign]

    def restore() -> None:
        socket.getaddrinfo, AAUFetcher._allows_crawl, AAUFetcher._get_following = real

    return restore

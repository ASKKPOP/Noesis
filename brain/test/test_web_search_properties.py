"""P-WEBSEARCH-01 on the real noesis_brain.aau.discovery._ddg_search, with a stand-in for the ddgs engines
that answers each search with generated hits (2026-12-07: Sophia's web_search found no web pages; with ddgs
shipped, Brave and Yandex answer with relative "/go/v1/…" links no fetch can follow).

01: web_search's engine step returns exactly the hits whose link is an absolute http/https URL with a host,
in the engines' order, each of kind web; a relative link, another scheme, a link with no host, a link that
is not text, a hit with no link or that is not a mapping is dropped; an engine that fails gives no links,
never an error; the engines asked are always _DDG_BACKENDS.

Same rule as verification/lean/Verification/WebSearch.lean. Seed PBT_SEED; cases PBT_CASES (default 1000).
"""
from __future__ import annotations

import asyncio
import os
import random

from hypothesis import HealthCheck, given, seed, settings
from hypothesis import strategies as st

from noesis_brain.aau import discovery
from noesis_brain.aau.config import AAUConfig
from noesis_brain.aau.types import SourceKind

SEED = int(os.environ.get("PBT_SEED") or random.SystemRandom().randrange(2**32))
CASES = int(os.environ.get("PBT_CASES") or 1000)
SETTINGS = settings(max_examples=CASES, deadline=None, suppress_health_check=list(HealthCheck))
print(f"[test_web_search_properties] PBT_SEED={SEED} PBT_CASES={CASES}")

_label = st.text(alphabet="abcdefghijklmnopqrstuvwxyz0123456789", min_size=1, max_size=10)
_host = st.builds(lambda parts, tld: ".".join([*parts, tld]), st.lists(_label, min_size=1, max_size=3),
                  st.sampled_from(["com", "org", "io", "kr"]))
_path = st.text(alphabet="abcdefghijklmnopqrstuvwxyz0123456789-_/.%", max_size=30).map(lambda p: "/" + p)
_tail = st.one_of(st.just(""), _path, _path.map(lambda p: p + "?q=1"), st.just("#top"))

#: A hit whose link a fetch can follow, paired with True.
_kept = st.builds(lambda scheme, host, port, tail: ({"href": f"{scheme}://{host}{port}{tail}", "title": "t"}, True),
                  st.sampled_from(["http", "https", "HTTP", "Https"]), _host,
                  st.sampled_from(["", ":8080", ":443"]), _tail)
#: Anything else an engine might send, paired with False.
_dropped = st.one_of(
    st.builds(lambda p: {"href": "/go/v1/" + p}, _label),                         # Brave / Yandex redirect
    st.builds(lambda p: {"href": p}, _path),                                      # any relative path
    st.builds(lambda s, h: {"href": f"{s}://{h}/x"}, st.sampled_from(["ftp", "file", "javascript", "data"]), _host),
    st.builds(lambda p: {"href": "http://" + p}, st.sampled_from(["", "/x", ":80/x", "?q"])),  # no host
    st.builds(lambda h: {"href": "https://[" + h}, _label),                       # urlsplit raises
    st.builds(lambda v: {"href": v}, st.one_of(st.none(), st.integers(), st.lists(st.integers(), max_size=2))),
    st.just({"title": "no link"}),
    st.one_of(st.none(), st.integers(), st.text(max_size=5)),                     # not a mapping
).map(lambda h: (h, False))


class _Engines:
    """Stands in for ddgs.DDGS: answers a search with the generated hits, or fails."""

    asked: list[tuple[str, int, str]] = []

    def __init__(self, hits: list, fail: BaseException | None) -> None:
        self._hits, self._fail = hits, fail

    def __call__(self) -> _Engines:
        return self

    def __enter__(self) -> _Engines:
        return self

    def __exit__(self, *exc: object) -> bool:
        return False

    def text(self, query: str, max_results: int, backend: str = "auto") -> list:
        _Engines.asked.append((query, max_results, backend))
        if self._fail is not None:
            raise self._fail
        return list(self._hits)


@seed(SEED)
@SETTINGS
@given(st.lists(st.one_of(_kept, _dropped), max_size=12),
       st.one_of(st.none(), st.sampled_from([TimeoutError("timed out"), RuntimeError("No results found."),
                                             ValueError("bad"), OSError("refused")])),
       st.text(min_size=1, max_size=20))
def test_p_websearch_01_only_followable_links(pairs: list[tuple[object, bool]], fail: BaseException | None,
                                              query: str) -> None:
    import ddgs

    hits = [h for h, _ in pairs]
    engines = _Engines(hits, fail)
    original = ddgs.DDGS
    ddgs.DDGS = engines  # the code imports DDGS from ddgs at call time
    _Engines.asked = []
    try:
        got = asyncio.run(discovery._ddg_search(query, AAUConfig(ddg_sleep_seconds=0.0)))
    finally:
        ddgs.DDGS = original

    want = [] if fail is not None else [(h["href"], SourceKind.WEB) for h, keep in pairs if keep]  # type: ignore[index]
    assert got == want
    assert _Engines.asked == [(query, AAUConfig().max_urls_per_cycle * 2, discovery._DDG_BACKENDS)]

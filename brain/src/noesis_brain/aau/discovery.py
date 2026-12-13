"""AAU Discovery — find URLs from multiple zero-auth sources (Phase 15).

Sources (no API key required for basic use):
  - DuckDuckGo via ddgs (rate limit: ~30/min; enforced via sleep)
  - arXiv paper search via arxiv client
  - Wikipedia REST API summary
  - PyPI JSON API

All functions are synchronous wrappers for use inside asyncio.to_thread()
to avoid blocking the event loop (ddgs is not async-native).
"""

from __future__ import annotations

import asyncio
import json
import logging
import re
import urllib.parse
from typing import TYPE_CHECKING, Any

from noesis_brain.aau.types import LearnedFact, SourceKind

if TYPE_CHECKING:
    from noesis_brain.aau.config import AAUConfig
    from noesis_brain.aau.fetcher import AAUFetcher

logger = logging.getLogger(__name__)


async def discover_urls(
    query: str,
    config: "AAUConfig",
) -> list[tuple[str, SourceKind]]:
    """Return a list of (url, SourceKind) pairs for the given query.

    Combines DuckDuckGo web results with structured source APIs.
    Total results are capped at config.max_urls_per_cycle.
    """
    results: list[tuple[str, SourceKind]] = []

    # DuckDuckGo — general web search
    ddg_results = await _ddg_search(query, config)
    results.extend(ddg_results)

    if len(results) < config.max_urls_per_cycle:
        remaining = config.max_urls_per_cycle - len(results)

        # arXiv — if query looks technical/academic
        if config.enable_arxiv and _looks_academic(query) and remaining > 0:
            arxiv_results = await _arxiv_search(query, min(2, remaining), config)
            results.extend(arxiv_results)

        # Wikipedia — definitional queries
        if config.enable_wikipedia and remaining > 0:
            wiki_url = _wikipedia_url(query)
            if wiki_url:
                results.append((wiki_url, SourceKind.WIKIPEDIA))

    return results[: config.max_urls_per_cycle]


# The engines ddgs asks (ddgs 9.16, 2026-12-07): its text engines are Yahoo, DuckDuckGo, Mojeek, Startpage,
# Brave, Wikipedia and Grokipedia (Bing and Google are disabled upstream). Brave answers with relative
# "/go/v1/…" redirects no fetch can follow, and Wikipedia is added by discover_urls itself. ddgs tries the
# next engine when one fails. These engines are scraped without a key: one may throttle or answer nothing.
_DDG_BACKENDS = "yahoo,duckduckgo,mojeek,startpage"


def _web_links(hits: object) -> list[tuple[str, SourceKind]]:
    """P-WEBSEARCH-01: the hits' links a fetch can follow (absolute http/https URLs with a host), in the
    engines' order; anything else an engine sends (a relative link, another scheme, no link) is dropped."""
    if not isinstance(hits, list):
        return []
    links: list[tuple[str, SourceKind]] = []
    for hit in hits:
        href = hit.get("href") if isinstance(hit, dict) else None
        if not isinstance(href, str):
            continue
        try:
            parts = urllib.parse.urlsplit(href)
        except ValueError:
            continue
        if parts.scheme in ("http", "https") and parts.hostname:
            links.append((href, SourceKind.WEB))
    return links


async def _ddg_search(
    query: str, config: "AAUConfig"
) -> list[tuple[str, SourceKind]]:
    """Web text search via ddgs (no API key): DuckDuckGo and the other engines in _DDG_BACKENDS."""
    try:
        from ddgs import DDGS
    except ImportError:
        # A shipped Brain always has ddgs (a dependency); without it web_search finds no web pages.
        logger.warning("ddgs not installed; web_search has no web results")
        return []

    def _sync_search() -> list[tuple[str, SourceKind]]:
        with DDGS() as ddg:
            hits = list(ddg.text(query, max_results=config.max_urls_per_cycle * 2, backend=_DDG_BACKENDS))
        return _web_links(hits)

    try:
        results = await asyncio.to_thread(_sync_search)
        await asyncio.sleep(config.ddg_sleep_seconds)  # polite rate-limit delay
        return results
    except Exception as exc:
        # RatelimitException is caught here too
        logger.warning("DuckDuckGo search failed: %s", exc)
        return []


async def _arxiv_search(
    query: str, max_results: int, config: "AAUConfig"
) -> list[tuple[str, SourceKind]]:
    """arXiv paper search (official Atom API, no key)."""
    try:
        import arxiv
    except ImportError:
        return []

    def _sync_search() -> list[LearnedFact]:
        client = arxiv.Client()
        search = arxiv.Search(
            query=query,
            max_results=max_results,
            sort_by=arxiv.SortCriterion.Relevance,
        )
        facts = []
        for paper in client.results(search):
            facts.append(
                LearnedFact(
                    url=paper.entry_id,
                    title=paper.title,
                    content=(
                        f"# {paper.title}\n\n"
                        f"**Authors:** {', '.join(a.name for a in paper.authors[:3])}\n"
                        f"**Published:** {paper.published.date()}\n\n"
                        f"{paper.summary[:2800]}"
                    ),
                    source_kind=SourceKind.ARXIV,
                )
            )
        return facts

    try:
        facts = await asyncio.to_thread(_sync_search)
        # arXiv results are already fully extracted — no HTTP fetch needed
        # Return as sentinel URLs with ARXIV kind; fetcher will detect and pass through
        return [(f.url, SourceKind.ARXIV) for f in facts]
    except Exception as exc:
        logger.warning("arXiv search failed: %s", exc)
        return []


_PEP508_PACKAGE_RE = re.compile(r"^[A-Za-z0-9]([A-Za-z0-9._-]*[A-Za-z0-9])?$")


def _wikipedia_url(query: str) -> str | None:
    """Build Wikipedia REST API summary URL for a safe topic title (P-AAUBYPASS-01)."""
    if not isinstance(query, str):
        return None
    if any(ord(c) < 0x20 or ord(c) == 0x7F for c in query):
        return None
    cleaned = query.strip()
    if not cleaned:
        return None
    words = cleaned.split()
    if not words or len(words) > 6:
        return None
    title = "_".join(words)
    if title in (".", "..") or ".." in title or "/" in title or "\\" in title:
        return None
    encoded = urllib.parse.quote(title, safe="")
    return f"https://en.wikipedia.org/api/rest_v1/page/summary/{encoded}"


def _looks_academic(query: str) -> bool:
    """Heuristic: does the query look like it benefits from paper search?"""
    academic_signals = {
        "algorithm", "model", "neural", "learning", "paper", "research",
        "theory", "proof", "dataset", "benchmark", "architecture", "framework",
        "method", "approach", "analysis", "study",
    }
    words = set(query.lower().split())
    return bool(words & academic_signals)


async def fetch_pypi_info(
    package: str,
    config: "AAUConfig | None" = None,
    fetcher: "AAUFetcher | None" = None,
) -> LearnedFact | None:
    """Fetch PyPI package metadata through AAUFetcher after PEP 508 validation (P-AAUBYPASS-01)."""
    if not isinstance(package, str) or not _PEP508_PACKAGE_RE.fullmatch(package):
        return None

    if fetcher is None:
        from noesis_brain.aau.config import AAUConfig
        from noesis_brain.aau.fetcher import AAUFetcher

        cfg = config if config is not None else AAUConfig()
        active_fetcher: Any = AAUFetcher(cfg)
    else:
        active_fetcher = fetcher

    url = f"https://pypi.org/pypi/{package}/json"
    try:
        res = await active_fetcher.fetch(url, SourceKind.PYPI)
        if res is None or res.status != 200:
            return None
        d = json.loads(res.body.decode("utf-8", errors="replace"))
        if not isinstance(d, dict):
            return None
        info = d.get("info", {})
        if not isinstance(info, dict):
            info = {}
        content = (
            f"# {info.get('name', package)} {info.get('version', '')}\n\n"
            f"{info.get('summary', '')}\n\n"
            f"License: {info.get('license', 'unknown')}\n"
            f"Home: {info.get('project_url', info.get('home_page', ''))}"
        )
        return LearnedFact(
            url=url,
            title=f"{info.get('name', package)} (PyPI)",
            content=content,
            source_kind=SourceKind.PYPI,
        )
    except Exception as exc:
        logger.warning("PyPI fetch failed for %r: %s", package, exc)
        return None

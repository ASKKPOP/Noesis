"""Research tools — web_search + web_fetch, wrapping the existing aau/ layer.

These reuse aau's rate limiter, SSRF guard, robots.txt check, credential block,
and content-type allowlist — never reimplemented here. They turn the AAU
background-learning machinery into tools the model can call mid-reasoning.
"""
from __future__ import annotations

import asyncio
import hashlib
import json
import re
from dataclasses import dataclass, replace
from typing import Any, Protocol
from urllib.parse import urlsplit

from noesis_brain.aau.config import AAUConfig
from noesis_brain.aau.discovery import discover_urls
from noesis_brain.aau.extractor import AAUExtractor
from noesis_brain.aau.fetcher import AAUFetcher
from noesis_brain.aau.types import FetchResult, SourceKind
from noesis_brain.llm.types import ToolSpec
from noesis_brain.tools.registry import ToolHandler

# Keep fetched pages bounded so the tool loop's context stays manageable.
_FETCH_CHAR_CAP = 8000
# AAUExtractor._truncate backtracks to a sentence boundary at > max_chars // 2; capping at
# 2 * _FETCH_CHAR_CAP + 2 guarantees len(fact.content) > _FETCH_CHAR_CAP whenever raw text
# exceeds _FETCH_CHAR_CAP (preserving exact excerpt + excerpt_truncated in O(1) memory, P-MEMBOUND-01).
_EVIDENCE_CHAR_CAP = _FETCH_CHAR_CAP * 2 + 2
_PUBLIC_QUERY_CAP = 240
_PUBLIC_URL_CAP = 2048
_PUBLIC_EVIDENCE = {
    "type": "boolean",
    "description": (
        "Return a structured source record. Use only for inputs already established as public."
    ),
}


def _evidence_record(status: str, **fields: object) -> str:
    return json.dumps({"status": status, **fields}, ensure_ascii=False, separators=(",", ":"))


def _public_url(url: str) -> bool:
    # A public evidence URL must be reproducible without query parameters or credentials.
    if len(url) > _PUBLIC_URL_CAP or any(
        char.isspace() or ord(char) < 32 or ord(char) == 127 for char in url
    ):
        return False
    try:
        parsed = urlsplit(url)
        return bool(
            parsed.scheme == "https"
            and parsed.hostname
            and "@" not in parsed.netloc
            and parsed.port in (None, 443)
            and not parsed.query
            and not parsed.fragment
        )
    except ValueError:
        return False


@dataclass(frozen=True)
class ResearchTool:
    spec: ToolSpec
    handler: ToolHandler


class _FetcherLike(Protocol):
    async def fetch(self, url: str, source_kind: SourceKind) -> FetchResult | None: ...


def build_research_tools(config: AAUConfig, fetcher: _FetcherLike | None = None) -> list[ResearchTool]:
    """Build the web_search + web_fetch tool bundles bound to one AAUConfig."""
    fetch_client: _FetcherLike = fetcher if fetcher is not None else AAUFetcher(config)
    extractor = AAUExtractor(config)
    # The evidence handler applies its own bound after extraction, so it can report truncation.
    evidence_extractor = AAUExtractor(replace(config, max_content_chars=_EVIDENCE_CHAR_CAP))
    credentials = [re.compile(pattern, re.IGNORECASE) for pattern in config.credential_patterns]

    async def web_search(tool_input: dict[str, Any]) -> str:
        evidence = tool_input.get("public_evidence") is True
        raw_query = tool_input.get("query", "")
        if evidence and not isinstance(raw_query, str):
            return _evidence_record("invalid_query")
        query = str(raw_query).strip()
        if evidence and (
            not 0 < len(query) <= _PUBLIC_QUERY_CAP
            or any(pattern.search(query) for pattern in credentials)
        ):
            return _evidence_record("invalid_query")
        if not query:
            return "(empty query)"
        pairs = await discover_urls(query, config)
        if evidence:
            candidates = [
                {"url": url, "source_kind": kind.value}
                for url, kind in pairs
                if _public_url(url)
            ]
            return _evidence_record(
                "candidates" if candidates else "no_eligible_candidates", candidates=candidates
            )
        if not pairs:
            return f"(no results for {query!r})"
        return "\n".join(f"- {url} [{kind.value}]" for url, kind in pairs)

    async def web_fetch(tool_input: dict[str, Any]) -> str:
        evidence = tool_input.get("public_evidence") is True
        raw_url = tool_input.get("url", "")
        if evidence and (not isinstance(raw_url, str) or not _public_url(raw_url)):
            return _evidence_record("invalid_url")
        url = str(raw_url).strip()
        if not url:
            return "(empty url)"
        result = await fetch_client.fetch(url, SourceKind.WEB)
        if result is None:
            if evidence:
                return _evidence_record("fetch_unavailable")
            return "(no content retrieved — blocked, unreachable, or disallowed)"
        active_extractor = evidence_extractor if evidence else extractor
        fact = await asyncio.to_thread(active_extractor.extract, result)
        if fact is None:
            if evidence:
                return _evidence_record("no_readable_content")
            return "(fetched, but no readable content could be extracted)"
        excerpt = fact.truncated_content(_FETCH_CHAR_CAP)
        if not evidence:
            return excerpt
        return _evidence_record(
            "retrieved",
            requested_url=url,
            fetched_at=fact.fetched_at.isoformat(),
            content_type=result.content_type,
            source_kind=fact.source_kind.value,
            body_sha256=hashlib.sha256(result.body).hexdigest(),
            locator={"basis": "extracted_text", "start": 0, "end": len(excerpt)},
            excerpt_truncated=len(excerpt) < len(fact.content),
            excerpt=excerpt,
        )

    return [
        ResearchTool(
            spec=ToolSpec(
                name="web_search",
                description=(
                    "Search the live web for current information. Returns a list of "
                    "candidate URLs with their source kind. Follow up with web_fetch."
                ),
                input_schema={
                    "type": "object",
                    "properties": {
                        "query": {"type": "string", "description": "Search query."},
                        "public_evidence": _PUBLIC_EVIDENCE,
                    },
                    "required": ["query"],
                },
            ),
            handler=web_search,
        ),
        ResearchTool(
            spec=ToolSpec(
                name="web_fetch",
                description=(
                    "Fetch and extract readable text from one URL (SSRF/robots/credential "
                    "guarded). Output is truncated for context budget."
                ),
                input_schema={
                    "type": "object",
                    "properties": {
                        "url": {"type": "string", "description": "URL to fetch."},
                        "public_evidence": _PUBLIC_EVIDENCE,
                    },
                    "required": ["url"],
                },
            ),
            handler=web_fetch,
        ),
    ]

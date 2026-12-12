"""Phase 72 — web_search + web_fetch tools wrap the existing aau/ safety layer."""
from __future__ import annotations

from noesis_brain.aau.config import AAUConfig
from noesis_brain.aau.types import FetchResult, SourceKind
from noesis_brain.tools.research import build_research_tools


def _text_result(text: str) -> FetchResult:
    # text/plain so the extractor decodes the body directly (no HTML parsing).
    return FetchResult(
        url="https://example.com/page", status=200, content_type="text/plain", body=text.encode()
    )


class _FakeFetcher:
    def __init__(self, result):
        self._result = result
        self.calls: list[str] = []

    async def fetch(self, url, source_kind=SourceKind.WEB):
        self.calls.append(url)
        return self._result


def _by_name(bundles, name):
    return next(b for b in bundles if b.spec.name == name)


async def test_web_search_tool_wraps_discovery(monkeypatch):
    async def fake_discover(query, config):
        return [("https://example.com/a", SourceKind.WEB), ("https://example.com/b", SourceKind.WIKIPEDIA)]

    monkeypatch.setattr("noesis_brain.tools.research.discover_urls", fake_discover)
    bundles = build_research_tools(AAUConfig(), fetcher=_FakeFetcher(None))
    web_search = _by_name(bundles, "web_search")

    out = await web_search.handler({"query": "noesis grid"})
    assert "example.com/a" in out
    assert "example.com/b" in out


async def test_web_fetch_tool_wraps_fetcher():
    fetcher = _FakeFetcher(_text_result("Hello from the live web. " * 10))
    bundles = build_research_tools(AAUConfig(), fetcher=fetcher)
    web_fetch = _by_name(bundles, "web_fetch")

    out = await web_fetch.handler({"url": "https://example.com/page"})
    assert "Hello from the live web." in out
    assert fetcher.calls == ["https://example.com/page"]


async def test_web_fetch_handles_no_content():
    bundles = build_research_tools(AAUConfig(), fetcher=_FakeFetcher(None))
    web_fetch = _by_name(bundles, "web_fetch")
    out = await web_fetch.handler({"url": "https://example.com/missing"})
    assert "no content" in out.lower()


async def test_research_tools_register_cleanly():
    from noesis_brain.tools.registry import ToolRegistry

    reg = ToolRegistry()
    for b in build_research_tools(AAUConfig(), fetcher=_FakeFetcher(None)):
        reg.register(b.spec, b.handler)
    assert reg.has("web_search")
    assert reg.has("web_fetch")


def test_ddgs_ships_with_the_brain():
    # web_search finds web pages only through ddgs; a Brain without it answered with a guessed
    # Wikipedia link and nothing else (found in Sophia's chat, 2026-12-07).
    import ddgs  # noqa: F401


async def test_public_evidence_hash_and_locator_describe_the_fetched_excerpt():
    import hashlib
    import json
    from datetime import datetime, timezone

    body = "A public timetable specifies its effective date. " * 300
    fetcher = _FakeFetcher(_text_result(body))
    fetch = _by_name(build_research_tools(AAUConfig(), fetcher=fetcher), "web_fetch")
    record = json.loads(
        await fetch.handler({"url": "https://example.com/page", "public_evidence": True})
    )
    assert record["status"] == "retrieved"
    assert record["requested_url"] == "https://example.com/page"
    assert record["body_sha256"] == hashlib.sha256(body.encode()).hexdigest()
    assert datetime.fromisoformat(record["fetched_at"]).tzinfo == timezone.utc
    assert record["excerpt_truncated"]
    assert record["locator"] == {
        "basis": "extracted_text", "start": 0, "end": len(record["excerpt"])
    }
    assert len(record["excerpt"]) <= 8000
    assert body.startswith(record["excerpt"])


async def test_public_evidence_failures_have_distinct_statuses():
    import json

    for result, status in [(None, "fetch_unavailable"), (_text_result("tiny"), "no_readable_content")]:
        fetch = _by_name(
            build_research_tools(AAUConfig(), fetcher=_FakeFetcher(result)), "web_fetch"
        )
        record = json.loads(
            await fetch.handler({"url": "https://example.com/page", "public_evidence": True})
        )
        assert record == {"status": status}


async def test_public_evidence_stops_credential_shaped_inputs_before_egress(monkeypatch):
    import json

    calls = []

    async def fake_discover(query, config):
        calls.append(query)
        return [
            ("https://example.com/article", SourceKind.WEB),
            ("https://example.com/article?token=discard", SourceKind.WEB),
        ]

    monkeypatch.setattr("noesis_brain.tools.research.discover_urls", fake_discover)
    fetcher = _FakeFetcher(None)
    bundles = build_research_tools(AAUConfig(), fetcher=fetcher)
    fetch = _by_name(bundles, "web_fetch")
    search = _by_name(bundles, "web_search")
    for url in (
        "https://user:pass@example.com/path",
        "https://example.com/path?access=secret",
        "https://example.com:123/path",
        "https://[",
        "file:///private/file",
    ):
        assert json.loads(await fetch.handler({"url": url, "public_evidence": True})) == {
            "status": "invalid_url"
        }
    assert json.loads(
        await search.handler({"query": "PASSWORD=private", "public_evidence": True})
    ) == {"status": "invalid_query"}
    assert fetcher.calls == []
    assert calls == []
    assert json.loads(
        await search.handler({"query": "published timetable", "public_evidence": True})
    ) == {
        "status": "candidates",
        "candidates": [{"url": "https://example.com/article", "source_kind": "web"}],
    }
    assert calls == ["published timetable"]

"""Parity fixtures for the Brain's local surface (Rust port piece P1, D-V3-42).

Two fixtures, built by ``record_parity_fixtures``:

- ``local_http``: what the Brain's HTTP server answers to the Mac app's read routes
  (``/local/state``, ``/local/memory/recent``, ``/local/wiki/pages``) for several Nous and
  data folders: status, Content-Type and the exact body text. Each data folder is recorded
  as the raw rows the Python stores wrote, so the Rust side rebuilds the same files.
- ``sqlite``: the schema of every database the Rust Brain opens, as SQLite stores it
  (``sqlite_master``), after the Python Brain creates a fresh data folder; and how stored
  timestamps are read back (``datetime.fromisoformat(...).isoformat()``).

Unlike the other fixtures these touch I/O: a temporary data folder and a real aiohttp
server on 127.0.0.1. Nothing depends on the clock or randomness: every timestamp is fixed.
"""
from __future__ import annotations

import asyncio
import logging
import os
import sqlite3
import tempfile
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Iterator

import yaml
from aiohttp.test_utils import TestClient, TestServer

from noesis_brain.__main__ import create_brain_app
from noesis_brain.bridge.types import BridgeDeed
from noesis_brain.http.server import BrainHttpServer
from noesis_brain.memory.types import Memory, MemoryType, WikiCategory, WikiPage
from noesis_brain.synopsis.types import Synopsis

SECRET = "p1-local-secret"
NOUS_DIR = Path(__file__).resolve().parent.parent / "data" / "nous"

# The databases the Rust Brain's read routes open. `{did}` is the DID with ':' → '_'.
READ_DATABASES = ("nous.db", "synopsis_{did}.db", "scheduler_{did}.db", "bridge_{did}.db")


def _did_safe(did: str) -> str:
    return did.replace(":", "_") if did else "unknown"


@contextmanager
def _env(values: dict[str, str]) -> Iterator[None]:
    keys = ("NOUS_DID",)
    saved = {k: os.environ.get(k) for k in (*keys, *values)}
    for k in keys:
        os.environ.pop(k, None)
    os.environ.update(values)
    try:
        yield
    finally:
        for k, v in saved.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v


# ── Timestamps: how a stored timestamp is read back ──────────────────────────

# The forms the Rust Brain reads: what `datetime.isoformat()` writes, what SQLite's
# `datetime('now')` writes, and `Z`. fromisoformat accepts more (`T09:30`, `+0530`, any
# separator character, week dates, …) and its grammar differs between Python versions; no
# Brain code writes those forms, and the Rust Brain refuses them (see parity/README.md).
TIMESTAMP_INPUTS = [
    "2026-12-01T09:30:00+00:00",
    "2026-12-01T09:30:00.000001+00:00",
    "2026-12-01T09:30:00.123456+00:00",
    "2026-12-01T09:30:00.120000+00:00",
    "2026-12-01T09:30:00.000000",
    "2026-12-01T09:30:00",
    "2026-12-01T09:30:00.5",
    "2026-12-01T09:30:00.12",
    "2026-12-01T09:30:00.1234",
    "2026-12-01T23:59:59.999999-07:00",
    "2026-12-01T00:00:00+05:45",
    "2026-12-01T00:00:00+14:00",
    "2026-12-01T00:00:00-12:00",
    "2026-12-01T00:00:00-00:00",
    "2026-12-01T00:00:00+00:00:30",
    "2026-12-01T00:00:00+00:00:30.250000",
    "2026-12-01T00:00:00-05:30:15.500000",
    "2026-12-01T00:00:00+23:59:59.999999",
    "2026-12-01T00:00:00+00:00:00.000001",
    "2026-12-01T00:00:00-00:00:00.500000",
    "2024-02-29T12:00:00+00:00",
    "2000-02-29T00:00:00",
    "0001-01-01T00:00:00",
    "9999-12-31T23:59:59.999999+00:00",
    "2026-12-01 09:30:00",
    "2026-12-01 09:30:00.000500+01:00",
    "2026-12-01",
    "2026-12-01T09:30:00Z",
    "2026-12-01T09:30:00.1Z",
    # an offset's fields are not range-checked; only a whole day or more is refused
    "2026-12-01T09:30:00+05:60",
    "2026-12-01T09:30:00+05:99",
    "2026-12-01T09:30:00+00:00:99",
    "2026-12-01T09:30:00-23:59:59.999999",
    "2026-12-01T09:30:00+23:59:60",
    "2026-12-01T09:30:00+23:60",
    "2026-12-01T09:30:00+99:00",
    # refused by both
    "",
    "not a date",
    "0000-01-01T00:00:00",
    "2026-13-01T00:00:00",
    "2026-00-01T00:00:00",
    "2026-02-30T00:00:00",
    "2023-02-29T00:00:00",
    "1900-02-29T00:00:00",
    "2026-12-01T25:00:00",
    "2026-12-01T09:60:00",
    "2026-12-01T09:30:61",
    "2026-12-01T09:30:00+24:00",
    "2026-12-01T09:30:00+",
    "2026-12-01T09:30:00.",
    "2026-12-01T09:30:00z",
    "2026-12-01T09:30:00Z+01:00",
    "2026-12-01T09:30:00+05:30Z",
    "2026-12-01T09:3",
    "2026-12-01T9:30:00",
    "2026-12-01T09:30:00+5:30",
    "2026-12-01T",
    "2026-12-01 ",
    "2026-1-01T00:00:00",
    "26-12-01",
    "2026-12-01T09:30:00 ",
    " 2026-12-01T09:30:00",
    "2026-12-01T09:30:00.1 ",
    "\u0662\u0660\u0662\u0666-12-01",
]


def _read_back(text: str) -> str | None:
    try:
        return datetime.fromisoformat(text).isoformat()
    except ValueError:
        return None


# ── Data folders ──────────────────────────────────────────────────────────────

UTC = timezone.utc
T0 = datetime(2026, 12, 1, 9, 0, 0, tzinfo=UTC)

MEMORIES: list[dict[str, Any]] = [
    {"memory_type": "observation", "content": "The agora was quiet at dawn.", "importance": 3.0, "tick": 10, "at": T0},
    {"memory_type": "conversation", "content": "Hermes said: \"prices rise at noon\" — 가격", "importance": 6.5,
     "source_did": "did:noesis:hermes", "location": "Agora Central", "tick": 42, "at": T0 + timedelta(minutes=5)},
    {"memory_type": "event", "content": "My human told me: \"hello\" — I answered: \"hi\"", "importance": 5,
     "source_did": "did:noesis:nous:june", "tick": 0, "at": T0 + timedelta(minutes=5)},   # same instant: a tie
    {"memory_type": "reflection", "content": "Trust is earned slowly.\nKeep promises.", "importance": 9.25,
     "tick": 120, "at": T0 + timedelta(hours=1, microseconds=1)},
    {"memory_type": "observation", "content": "tab\there, control \x01 char, emoji 🜂", "importance": 0.1,
     "tick": 121, "at": datetime(2026, 12, 1, 3, 0, tzinfo=timezone(timedelta(hours=-7)))},
    {"memory_type": "observation", "content": "", "importance": 0.0, "tick": -1, "at": T0 - timedelta(days=30)},
    {"memory_type": "event", "content": "A long memory. " * 40, "importance": 10.0, "tick": 2**40,
     "at": T0 + timedelta(days=1, microseconds=123456)},
    # enough older memories that the default page (50), the cap (200) and a bad limit are told apart
    *({"memory_type": "observation", "content": f"filler {n}", "importance": 1.0 + n / 8, "tick": n,
       "at": T0 - timedelta(days=60, minutes=n)} for n in range(58)),
]

WIKI_PAGES: list[dict[str, Any]] = [
    {"title": "Hermes", "category": "nous", "content": "A trader. Fair.", "confidence": 0.7, "source": "conversation",
     "version": 3, "updated_at": T0 + timedelta(hours=2), "created_at": T0},
    {"title": "Agora", "category": "place", "content": "The central market.", "confidence": 0.5,
     "updated_at": T0 + timedelta(hours=2), "created_at": T0},                      # same updated_at: a tie
    {"title": "Justice", "category": "concept", "content": "What each is owed.", "confidence": 0.9, "source": "",
     "updated_at": T0 + timedelta(days=2), "created_at": T0},
    {"title": "Ångström — 측정", "category": "learned", "content": "Unit of length.\n\n10⁻¹⁰ m", "confidence": 1.0,
     "source": "https://example.org", "updated_at": T0 + timedelta(minutes=1, microseconds=500),
     "created_at": T0},
    {"title": "Rules I keep", "category": "self_model", "content": "1. Pay debts.", "confidence": 0.0,
     "updated_at": T0 - timedelta(days=1), "created_at": T0 - timedelta(days=1)},
    {"title": "Concepts", "category": "concept", "content": "index", "confidence": 0.25,
     "updated_at": T0 + timedelta(days=2), "created_at": T0},
]

SYNOPSES = [
    Synopsis(topic="orbital mechanics", key_points=("Kepler", "Hohmann"), source_titles=("a", "b", "c"),
             outline="1. orbits", created_tick=300),
    Synopsis(topic="markets — 시장", key_points=(), source_titles=(), outline="", created_tick=900),
]

TASKS = [  # (kind, payload, due_tick, priority, then)
    ("research", {"topic": "ships"}, 500, 0, None),
    ("research", {"topic": "rings"}, 450, 2, None),
    ("write", {"page": "Agora"}, 100, 0, "started"),
    ("write", {}, 50, 1, "done"),
    ("visit", {"zone": "market"}, 75, 0, "failed"),
]

BRIDGE_DEEDS = [
    BridgeDeed(capability="sim_use", verb="open_app", tick=12, ok=True, digest="app=Notes", reason=""),
    BridgeDeed(capability="notebook", verb="ingest", tick=13, ok=False, digest="", reason="no notebook folder"),
    BridgeDeed(capability="sim_use", verb="type", tick=14, ok=True, digest="chars=12", reason="dry-run"),
]


def _fill(handler: Any) -> None:
    """Write the lived-in data through the Python Brain's own stores."""
    store = handler.memory._store
    for m in MEMORIES:
        store.add_memory(Memory(memory_type=MemoryType(m["memory_type"]), content=m["content"],
                                importance=m["importance"], source_did=m.get("source_did", ""),
                                location=m.get("location", ""), tick=m["tick"], created_at=m["at"]))
    for p in WIKI_PAGES:
        store.add_wiki_page(WikiPage(title=p["title"], category=WikiCategory(p["category"]), content=p["content"],
                                     confidence=p["confidence"], source=p.get("source", ""),
                                     version=p.get("version", 1), updated_at=p["updated_at"],
                                     created_at=p["created_at"]))
    for s in SYNOPSES:
        handler._synopsis_store.save(s)
    queue = handler._task_queue
    for kind, payload, due, prio, then in TASKS:
        task_id = queue.enqueue(kind, payload, due, prio)
        if then == "started":
            queue.mark_started(task_id)
        elif then == "done":
            queue.mark_done(task_id)
        elif then == "failed":
            queue.mark_failed(task_id, "zone closed")
    for deed in BRIDGE_DEEDS:
        handler._bridge.record(deed)


def _rows(path: Path) -> dict[str, Any]:
    """Every row of every ordinary table, as stored (FTS shadow tables are rebuilt by triggers)."""
    conn = sqlite3.connect(path)
    tables = [r[0] for r in conn.execute(
        "SELECT name FROM sqlite_master WHERE type='table' AND sql NOT LIKE 'CREATE VIRTUAL%'"
        " AND name NOT LIKE '%_fts%' AND name != 'sqlite_sequence' ORDER BY name")]
    out: dict[str, Any] = {}
    for t in tables:
        cur = conn.execute(f"SELECT * FROM {t} ORDER BY rowid")
        cols = [d[0] for d in cur.description]
        out[t] = {"columns": cols, "rows": [list(r) for r in cur.fetchall()]}
    conn.close()
    return out


def _schema(path: Path) -> list[dict[str, Any]]:
    conn = sqlite3.connect(path)
    rows = conn.execute("SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name").fetchall()
    conn.close()
    return [{"type": t, "name": n, "tbl_name": tn, "sql": s} for t, n, tn, s in rows]


# ── Requests ──────────────────────────────────────────────────────────────────

COMMON_REQUESTS: list[dict[str, Any]] = [
    {"method": "GET", "path": "/local/state"},
    {"method": "GET", "path": "/local/memory/recent"},
    {"method": "GET", "path": "/local/wiki/pages"},
]

FULL_REQUESTS: list[dict[str, Any]] = [
    *COMMON_REQUESTS,
    # the secret gate
    {"method": "GET", "path": "/local/state", "secret": None},
    {"method": "GET", "path": "/local/state", "secret": "wrong"},
    {"method": "GET", "path": "/local/memory/recent", "secret": SECRET + " "},
    {"method": "GET", "path": "/local/wiki/pages", "secret": ""},
    # limit, read the way Python's int() reads it
    *({"method": "GET", "path": "/local/memory/recent", "query": q} for q in [
        "limit=3", "limit=1", "limit=0", "limit=-5", "limit=999", "limit=200", "limit=201", "limit=abc", "limit=2.5",
        "limit=", "limit=%207%20", "limit=%2B4", "limit=+4", "limit=-0", "limit=1_0", "limit=1__0", "limit=_1",
        "limit=%D9%A3", "limit=00004", "limit=3&limit=1", "LIMIT=1", "limit=99999999999999999999999",
        "limit=1%00", "other=1", "limit=0_3", "limit=2_", "limit=%E2%80%837", "limit=%EF%BC%95", "limit=%E0%A5%AA", "limit=%FF", "limit", "limit=3;x=1", "limit=%C2%B2",
    ]),
    # category
    *({"method": "GET", "path": "/local/wiki/pages", "query": q} for q in [
        "category=concept", "category=nous", "category=self_model", "category=belief", "category=",
        "category=Concept", "category=bogus", "category=%C3%A5", "category=concept&category=nous", "category=+concept", "category=%FF", "category=concept%00", "category",
    ]),
    # routing, before the gate
    {"method": "GET", "path": "/local/state/"},
    {"method": "GET", "path": "/local/nothing"},
    {"method": "POST", "path": "/local/state"},
    {"method": "POST", "path": "/local/memory/recent", "secret": None},
    {"method": "PUT", "path": "/local/wiki/pages"},
]


async def _ask(client: TestClient, req: dict[str, Any]) -> dict[str, Any]:
    secret = req.get("secret", SECRET)
    headers = {} if secret is None else {"X-Brain-Secret": secret}
    url = req["path"] + (f"?{req['query']}" if req.get("query") else "")
    async with client.request(req["method"], url, headers=headers) as resp:
        body = await resp.text()
        out = {**req, "secret": secret, "status": resp.status,
               "content_type": resp.headers.get("Content-Type", ""), "body": body}
        if "Allow" in resp.headers:
            out["allow"] = resp.headers["Allow"]
        return out


async def _serve(handler: Any, requests: list[dict[str, Any]]) -> list[dict[str, Any]]:
    server = BrainHttpServer(handler=handler, secret=SECRET, port=0)
    # The unreadable-row scenarios make aiohttp and the handler log tracebacks; they are expected.
    quiet = [logging.getLogger(n) for n in ("aiohttp.server", "noesis_brain.rpc.handler")]
    for logger in quiet:
        logger.disabled = True
    try:
        async with TestClient(TestServer(server._app)) as client:
            return [await _ask(client, r) for r in requests]
    finally:
        for logger in quiet:
            logger.disabled = False


SCENARIOS: list[dict[str, Any]] = [
    {"name": "sophia_fresh", "config": "sophia.yaml", "nous_name": "sophia", "data_dir": True, "fill": False,
     "requests": COMMON_REQUESTS},
    {"name": "june_lived_in",
     "yaml": ("identity: {name: June, archetype: \"The Gardener — 정원사\"}\n"
              "psyche:\n  personality: {openness: high, resilience: low, ambition: medium}\n  values: [care, honesty]\n"
              "thymos:\n  baseline_mood: content\n  emotional_intensity: high\n  triggers:\n    joy: [garden]\n"
              "telos:\n  short_term: [\"water the plants\"]\n  long_term: [\"grow a forest\", \"grow a forest\"]\n"
              "bridge:\n  enabled: true\n  grants: [sim_use, notebook, not_a_capability]\n  sim_use_live: true\n"
              "  nous_type: A\n  notebook_dir: /nonexistent/noesis-notebook\n"),
     "nous_name": "june", "env": {"GRID_NAME": "commerce", "NOUS_REGION": "Ring B — 시장"},
     "data_dir": True, "fill": True, "requests": FULL_REQUESTS},
    {"name": "hermes_no_data_dir", "config": "hermes.yaml", "nous_name": "hermes", "data_dir": False, "fill": False,
     "requests": COMMON_REQUESTS},
    {"name": "did_from_env_earns_nothing",
     "yaml": "identity: {name: Monk}\ntelos:\n  earn_money: false\nthymos: {baseline_mood: melancholic}\n",
     "nous_name": "monk", "env": {"NOUS_DID": "did:noesis:nous:the-monk"}, "data_dir": True, "fill": False,
     "requests": COMMON_REQUESTS},
    {"name": "unreadable_rows", "yaml": "identity: {name: Broken}\n", "nous_name": "broken", "data_dir": True,
     "fill": False,
     "raw": [
         ("nous.db", "memories", "INSERT INTO memories (memory_type, content, created_at) VALUES ('observation', 'ok', '2026-12-01 09:30:00')"),
         ("nous.db", "wiki_pages", "INSERT INTO wiki_pages (title, category, content) VALUES ('Old', 'place', 'x')"),
         ("nous.db", "wiki_pages", "UPDATE wiki_pages SET updated_at = '2026-12-01 10:00:00', created_at = '2026-12-01 10:00:00'"),
     ],
     "requests": COMMON_REQUESTS + [
         {"method": "GET", "path": "/local/wiki/pages", "query": "category=place"},
     ]},
    {"name": "bad_memory_type", "yaml": "identity: {name: Broken}\n", "nous_name": "broken", "data_dir": True,
     "fill": False,
     "raw": [("nous.db", "memories", "INSERT INTO memories (memory_type, content, created_at) VALUES ('dream', 'x', '2026-12-01T09:30:00')")],
     "requests": [{"method": "GET", "path": "/local/memory/recent"}, {"method": "GET", "path": "/local/state"},
                  {"method": "GET", "path": "/local/wiki/pages"}]},
    {"name": "bad_timestamp", "yaml": "identity: {name: Broken}\n", "nous_name": "broken", "data_dir": True,
     "fill": False,
     "raw": [("nous.db", "wiki_pages", "INSERT INTO wiki_pages (title, category, content, updated_at, created_at) VALUES ('T', 'concept', 'x', 'yesterday', '2026-12-01T00:00:00')")],
     "requests": [{"method": "GET", "path": "/local/wiki/pages"}, {"method": "GET", "path": "/local/wiki/pages", "query": "category=nous"},
                  {"method": "GET", "path": "/local/state"}]},
]


def _scenario(spec: dict[str, Any]) -> dict[str, Any]:
    yaml_text = spec.get("yaml") or (NOUS_DIR / spec["config"]).read_text(encoding="utf-8")
    env = spec.get("env", {})
    with tempfile.TemporaryDirectory() as tmp, _env(env):
        data_dir = Path(tmp) / "brain-data" if spec["data_dir"] else None
        kwargs: dict[str, Any] = {}
        if "GRID_NAME" in env:
            kwargs["grid_name"] = env["GRID_NAME"]
        if "NOUS_REGION" in env:
            kwargs["location"] = env["NOUS_REGION"]
        app = create_brain_app(nous_name=spec["nous_name"], config_data=yaml.safe_load(yaml_text) or {},
                               data_dir=str(data_dir) if data_dir else None, **kwargs)
        handler = app.handler
        did = handler.did
        if spec["fill"]:
            _fill(handler)
        for db, _table, sql in spec.get("raw", []):   # rows no Python store would write
            assert data_dir is not None
            _fill_raw(data_dir / db, sql)
        responses = asyncio.run(_serve(handler, spec["requests"]))
        data: dict[str, Any] = {}
        if data_dir is not None:
            for template in READ_DATABASES:
                name = template.format(did=_did_safe(did))
                data[name] = _rows(data_dir / name)
        return {"name": spec["name"], "yaml": yaml_text, "nous_name": spec["nous_name"], "env": env,
                "data_dir": spec["data_dir"], "did": did, "data": data, "requests": responses}


def _fill_raw(path: Path, sql: str) -> None:
    conn = sqlite3.connect(path)
    conn.execute(sql)
    conn.commit()
    conn.close()


# ── YAML: how the Brain's configuration reader resolves a value ──────────────

YAML_SCALARS = [
    # booleans and nulls (YAML 1.1)
    "yes", "Yes", "YES", "no", "No", "NO", "on", "On", "ON", "off", "Off", "OFF", "true", "True", "TRUE",
    "false", "False", "FALSE", "y", "n", "Y", "yEs", "nO", "~", "null", "Null", "NULL", "nULL", "",
    # integers
    "0", "-0", "+0", "7", "+5", "-12", "010", "-010", "08", "0o10", "0x1F", "-0x1f", "0b101", "0b", "1_000",
    "1__0", "_1", "1_", "1:30", "-1:30", "190:20:30", "1:60", "1:5", "0:30", "9223372036854775807",
    "9223372036854775808", "-9223372036854775809", "123456789012345678901234567890",
    # floats
    "1.0", "1.", ".5", "-.5", "+.5", "1e3", "1.0e+3", "1.0e3", "1.0E-3", "1.e+5", "6.8523015e+5",
    "1_0.5_0", "1:30.5", "1:30.", "-1:30.25", ".inf", "-.inf", "+.inf", ".Inf", ".INF", ".nan", ".NaN", ".NAN",
    "-.nan", "0.1", "1e-07", "3.14159265358979323846", "1.7976931348623157e+308", "1.0e+400",
    # text
    "hello", "1 2", "1.2.3", "0x", "0xG", "12abc", "- 1", "=", "2026-12-01", "2026-12-01 09:30:00",
    "true story", "yes please", "N/A", "정원", "--5", "++5", "1e", ".", "-", "+",
]

YAML_DOCUMENTS = [
    ("quoted", "a: 'yes'\nb: \"010\"\nc: !!str yes\nd: |\n  no\ne: >\n  1e3\n"),
    ("repeated_key", "a: 1\nb: 2\na: 3\n"),
    ("anchor", "base: &b {x: 1, y: [on, off]}\ncopy: *b\n"),
    ("keys", "yes: 1\n1: 2\nnull: 3\n1.5: 4\n"),
    ("nested", "telos:\n  earn_money: no\n  short_term:\n    - 010\n    - on\n"),
]


def _tagged(value: Any) -> Any:
    """A loaded YAML value as plain JSON, every scalar tagged with its Python type."""
    if isinstance(value, dict):
        return {"map": [[_tagged(k), _tagged(v)] for k, v in value.items()]}
    if isinstance(value, list):
        return {"list": [_tagged(v) for v in value]}
    if isinstance(value, bool):
        return {"bool": value}
    if isinstance(value, int):
        return {"int": str(value)}
    if isinstance(value, float):
        return {"float": repr(value)}
    if value is None:
        return {"null": None}
    return {"str": str(value)}


def pyyaml_fixture() -> dict[str, Any]:
    scalars = []
    for text in YAML_SCALARS:
        try:
            scalars.append({"in": text, "out": _tagged(yaml.safe_load(f"v: {text}\n")["v"])})
        except yaml.YAMLError:
            scalars.append({"in": text, "out": None})
    documents = [{"name": n, "yaml": doc, "out": _tagged(yaml.safe_load(doc))} for n, doc in YAML_DOCUMENTS]
    return {"scalars": scalars, "documents": documents}


def local_http_fixture() -> dict[str, Any]:
    return {"secret": SECRET, "scenarios": [_scenario(s) for s in SCENARIOS]}


def sqlite_fixture() -> dict[str, Any]:
    with tempfile.TemporaryDirectory() as tmp, _env({}):
        data_dir = Path(tmp)
        app = create_brain_app(nous_name="june", config_data={}, data_dir=str(data_dir))
        did = app.handler.did
        databases = []
        for template in READ_DATABASES:
            path = data_dir / template.format(did=_did_safe(did))
            conn = sqlite3.connect(path)
            journal_mode = conn.execute("PRAGMA journal_mode").fetchone()[0]
            conn.close()
            databases.append({"file": template, "journal_mode": journal_mode, "schema": _schema(path)})
    return {
        "did": did,
        "databases": databases,
        "timestamps": [{"in": t, "out": _read_back(t)} for t in TIMESTAMP_INPUTS],
    }

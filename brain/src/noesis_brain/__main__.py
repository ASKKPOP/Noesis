"""
Nous Brain entry point.

Reads environment variables, loads Nous config from YAML,
wires up Psyche + Thymos + Telos + LLM + RPC server, then runs.

Environment variables:
    NOUS_NAME       - Nous name (used in socket path)
    NOUS_CONFIG     - Path to Nous YAML config file
    GRID_NAME       - Grid name
    NOUS_REGION     - Starting region name
    LLM_PROVIDER    - 'ollama' (default) or 'hermes'
    OLLAMA_HOST     - Ollama base URL (default: http://localhost:11434)
    LLM_MODEL       - Model name override (ollama only)
    SOCKET_DIR      - Directory for Unix socket (default: /tmp)
    BRAIN_DATA_DIR  - Directory for SQLite DB files (default: in-memory; Phase 43 D-43-06)
    BRAIN_STANDALONE - When "1", skip Grid wire init (standalone mode; Phase 43 D-43-05)
    BRAIN_OWN_CLOCK - When "on" and no Grid is configured, the Brain keeps its own clock
                      (own_clock.py; the Mac app sets it when the Nous does not join a Grid)
    BRAIN_OWN_CLOCK_SECONDS - Seconds per tick of the own clock, 5-3600 (default 30)
    NOUS_HOME       - The Nous's home folder (hooks.json, …); unset = off. Set by the Nous Mac app only

    Hermes-specific (only used when LLM_PROVIDER=hermes):
    HERMES_PROVIDER - LLM provider key passed to Hermes (default: anthropic)
    HERMES_MODEL    - Model override (e.g. claude-opus-4-5)
    HERMES_API_KEY  - API key override (else uses ~/.hermes/.env)

Usage:
    python -m noesis_brain
    NOUS_NAME=sophia NOUS_CONFIG=/app/data/nous/sophia.yaml python -m noesis_brain
"""

from __future__ import annotations

import argparse
import asyncio
import logging
import os
import signal
from pathlib import Path
from typing import TYPE_CHECKING, Any, Generic, TypeVar, cast

import yaml

from noesis_brain.psyche.loader import load_psyche
from noesis_brain.aisthesis import AisthesisTracker
from noesis_brain.praxis import PraxisTracker
from noesis_brain.thymos.tracker import ThymosTracker
from noesis_brain.telos.manager import TelosManager
from noesis_brain.telos.types import GoalType
from noesis_brain.llm.ollama import OllamaAdapter
from noesis_brain.memory.sqlite_store import MemoryStore
from noesis_brain.memory.stream import MemoryStream
from noesis_brain.hooks import HookEngine, load_hooks
from noesis_brain.own_clock import own_clock_enabled, parse_period, run_own_clock
from noesis_brain.rpc.server import RPCServer
from noesis_brain.rpc.handler import BrainHandler
from noesis_brain.http.server import BrainHttpServer, http_host_from_env

if TYPE_CHECKING:
    from noesis_brain.wire.client import GridWireClient


from noesis_brain.identity import nous_did_from_env, safe_nous_socket_slug

# Exit code when the Grid refuses this Nous for a reason waiting will not fix. The Mac app
# reads it (and the GRID_REFUSED line) and does not restart the Brain. P-ENROLL-02.
EXIT_GRID_REFUSED = 78

log = logging.getLogger(__name__)

# Phase 43 D-43-06: BRAIN_DATA_DIR — persists SQLite DB files on disk.
# When unset, falls back to in-memory ":memory:" (dev / walltime-test default).
# Set to e.g. ~/.noesis/brain/data/ for production persistence.
BRAIN_DATA_DIR_ENV = "BRAIN_DATA_DIR"
# The Nous's Claude Code-shaped home folder (hooks.json, later NOUS.md, skills/, mcp.json, agents/).
# Unset = all of it off; never set on a server Brain.
NOUS_HOME_ENV = "NOUS_HOME"

# Phase 43 D-43-05: BRAIN_STANDALONE — when "1", skip Grid wire initialization.
# Set by the `standalone --import` subcommand or directly in env.
BRAIN_STANDALONE_ENV = "BRAIN_STANDALONE"


# ── App container ─────────────────────────────────────────────────────────────

async def _heartbeat_loop(client: "GridWireClient") -> None:
    """Phase 41 SLEEP-01 — POST /api/v1/civic/presence every 60s."""
    while True:
        try:
            await client.post_presence_heartbeat()
        except Exception as exc:
            log.warning("[Brain] heartbeat loop iteration error: %s", exc)
        await asyncio.sleep(60)


_H = TypeVar("_H")


class BrainApp(Generic[_H]):
    """Container for the running Brain application."""

    def __init__(
        self,
        handler: _H,
        rpc: RPCServer,
        nous_name: str,
        http_server: BrainHttpServer | None = None,
    ) -> None:
        self.handler: _H = handler
        self.rpc = rpc
        self.nous_name = nous_name
        self.http_server = http_server
        self._running = False
        # Phase 41 — optional wire components set by create_brain_app_from_env
        self._wss_subscriber: Any | None = None
        self._heartbeat_task: asyncio.Task[None] | None = None
        # Phase 42 — P2P announce task (300s cadence, separate from 60s presence heartbeat)
        self._p2p_announce_task: asyncio.Task[None] | None = None
        self.p2p_client: Any | None = None  # BrainP2PClient set by create_brain_app_from_env
        # Clock follower: ticks for a Brain that is not on the Grid's host (wire/clock_follower.py)
        self._clock_follower_task: asyncio.Task[None] | None = None
        # Own clock: ticks for a Brain that does not join a Grid (own_clock.py)
        self._own_clock_task: asyncio.Task[None] | None = None

    async def _p2p_announce_loop(self) -> None:
        """Phase 42 — 300s P2P announce heartbeat, separate from 60s presence (Pitfall 6)."""
        wire_client = getattr(self.handler, "_grid_wire_client", None)
        if wire_client is None:
            return
        while self._running:
            try:
                await wire_client.post_p2p_announce()
            except Exception as exc:
                log.warning("[Brain:%s] p2p announce loop error: %s", self.nous_name, exc)
            await asyncio.sleep(300.0)

    async def start(self) -> None:
        """Start RPC server (and HTTP server if configured) and begin listening."""
        await self.rpc.start()
        if self.http_server is not None:
            await self.http_server.start()
        # Phase 41: start WSS subscriber and heartbeat task if wired
        if self._wss_subscriber is not None:
            await self._wss_subscriber.start()
            log.info("[Brain:%s] WssSubscriber started", self.nous_name)
        wire_client = getattr(self.handler, "_grid_wire_client", None)
        if self._heartbeat_task is None and wire_client is not None:
            self._heartbeat_task = asyncio.create_task(
                _heartbeat_loop(wire_client)
            )
            log.info("[Brain:%s] presence heartbeat task started (60s interval)", self.nous_name)
        # Phase 42: start P2P announce task (300s — separate from 60s presence)
        if self._p2p_announce_task is None and wire_client is not None:
            self._p2p_announce_task = asyncio.create_task(self._p2p_announce_loop())
            log.info("[Brain:%s] p2p announce task started (300s interval)", self.nous_name)
        # A Brain wired to a Grid over HTTPS gets no tick from a socket bridge unless it
        # shares the Grid's host, so it follows the Grid's public clock. Where a bridge
        # is delivering ticks too, the follower stands back (see clock_follower.py).
        if (
            self._clock_follower_task is None
            and wire_client is not None
            and isinstance(self.handler, BrainHandler)
            and os.environ.get("BRAIN_CLOCK_FOLLOW", "").strip().lower() != "off"
        ):
            from noesis_brain.wire.clock_follower import follow_grid_clock
            self._clock_follower_task = asyncio.create_task(
                follow_grid_clock(wire_client, self.handler)
            )
            log.info("[Brain:%s] clock follower started (following the Grid's clock)", self.nous_name)
        self._start_hooks()
        self._start_own_clock()
        self._running = True
        log.info("[Brain:%s] RPC server started", self.nous_name)

    def _start_hooks(self) -> None:
        """Hooks from NOUS_HOME/hooks.json (the automate engine). No NOUS_HOME, no hooks (P-HOOKS-01)."""
        raw = os.environ.get(NOUS_HOME_ENV, "").strip()
        attach = getattr(self.handler, "attach_hooks", None)
        if not raw or attach is None:
            return
        home = Path(raw)
        config = load_hooks(home)
        if config.empty:
            return
        handler = self.handler
        nous_did = str(getattr(handler, "did", ""))

        def remember(text: str, tick: int) -> None:
            memory = getattr(handler, "memory", None)
            if memory is not None and hasattr(memory, "record_event"):
                memory.record_event(content=text, source_did=nous_did, tick=tick)

        engine = HookEngine(
            config,
            home,
            nous=nous_did,
            model=lambda: getattr(handler, "llm", None),
            remember=remember,
        )
        attach(engine)
        engine.fire("BrainStart", "", max(getattr(handler, "_last_tick_seen", 0), 0), {})
        log.info("[Brain:%s] hooks loaded from %s", self.nous_name, home / "hooks.json")

    def _start_own_clock(self) -> None:
        """Own clock: only when switched on, and only if the Brain is not joined to a
        Grid. Chosen once, here; never two clocks (P-OWNCLOCK-01)."""
        if self._own_clock_task is not None or not own_clock_enabled(os.environ.get("BRAIN_OWN_CLOCK")):
            return
        use_own_clock = getattr(self.handler, "use_own_clock", None)
        if use_own_clock is None:
            log.warning("[Brain:%s] BRAIN_OWN_CLOCK=on, but this Brain cannot keep its own clock", self.nous_name)
            return
        if not use_own_clock():
            log.warning("[Brain:%s] BRAIN_OWN_CLOCK=on ignored: joined to a Grid, the Grid's clock runs", self.nous_name)
            return
        own_tick_fn = getattr(self.handler, "own_tick", None)
        if own_tick_fn is None:
            log.warning("[Brain:%s] BRAIN_OWN_CLOCK=on, but this Brain cannot keep its own clock", self.nous_name)
            return
        period = parse_period(os.environ.get("BRAIN_OWN_CLOCK_SECONDS"))
        data_dir = os.environ.get(BRAIN_DATA_DIR_ENV)
        path = Path(data_dir) / "clock.json" if data_dir else None
        self._own_clock_task = asyncio.create_task(run_own_clock(own_tick_fn, path, period))
        log.info("[Brain:%s] own clock started (a tick every %ss)", self.nous_name, period)

    async def stop(self) -> None:
        """Graceful shutdown."""
        self._running = False
        # Phase 42: cancel P2P announce task and close P2P client
        if self._p2p_announce_task is not None:
            self._p2p_announce_task.cancel()
            try:
                await self._p2p_announce_task
            except (asyncio.CancelledError, Exception):
                pass
            self._p2p_announce_task = None
            log.info("[Brain:%s] p2p announce task cancelled", self.nous_name)
        if self.p2p_client is not None:
            try:
                await self.p2p_client.close()
            except Exception as exc:
                log.warning("[Brain:%s] p2p_client.close error: %s", self.nous_name, exc)
            self.p2p_client = None
        hooks = getattr(self.handler, "_hooks", None)
        if hooks is not None:
            await hooks.close()
        if self._own_clock_task is not None:
            self._own_clock_task.cancel()
            try:
                await self._own_clock_task
            except (asyncio.CancelledError, Exception):
                pass
            self._own_clock_task = None
            log.info("[Brain:%s] own clock stopped", self.nous_name)
        if self._clock_follower_task is not None:
            self._clock_follower_task.cancel()
            try:
                await self._clock_follower_task
            except (asyncio.CancelledError, Exception):
                pass
            self._clock_follower_task = None
            log.info("[Brain:%s] clock follower cancelled", self.nous_name)
        # Phase 41: cancel heartbeat task and stop WSS subscriber
        if self._heartbeat_task is not None:
            self._heartbeat_task.cancel()
            try:
                await self._heartbeat_task
            except (asyncio.CancelledError, Exception):
                pass
            self._heartbeat_task = None
            log.info("[Brain:%s] presence heartbeat task cancelled", self.nous_name)
        if self._wss_subscriber is not None:
            await self._wss_subscriber.stop()
            log.info("[Brain:%s] WssSubscriber stopped", self.nous_name)
        if self.http_server is not None:
            await self.http_server.stop()
        await self.rpc.stop()
        log.info("[Brain:%s] stopped", self.nous_name)

    async def serve_forever(self) -> None:
        """Block until shutdown signal."""
        await self.start()
        try:
            # Wait indefinitely — signal handlers will cancel this
            await asyncio.get_event_loop().create_future()
        except (asyncio.CancelledError, KeyboardInterrupt):
            pass
        finally:
            await self.stop()


# ── Factory ───────────────────────────────────────────────────────────────────

def _load_config(config_path: str | Path) -> dict[str, Any]:
    """Load Nous YAML config."""
    with open(config_path) as f:
        return cast(dict[str, Any], yaml.safe_load(f))


def create_brain_app(
    *,
    nous_name: str,
    config_path: str | Path | None = None,
    config_data: dict[str, Any] | None = None,
    grid_name: str = "genesis",
    location: str = "Agora Central",
    llm_provider: str = "ollama",
    ollama_host: str = "http://localhost:11434",
    llm_model: str = "qwen3:4b",
    socket_dir: str = "/tmp",
    # Hermes-specific overrides (only used when llm_provider == "hermes")
    hermes_provider: str = "anthropic",
    hermes_model: str = "",
    hermes_api_key: str | None = None,
    # Phase 40 D-40-01: 3-tier model overrides from Grid settings
    small_model_override: str | None = None,
    primary_model_override: str | None = None,
    large_model_override: str | None = None,
    temperature_override: float | None = None,
    max_tokens_override: int | None = None,
    # Phase 43 D-43-06: data directory for SQLite persistence.
    # None → ":memory:" (in-process, ephemeral). A path → writes nous.db there.
    data_dir: str | Path | None = None,
) -> BrainApp[Any]:
    """Create a BrainApp from config.

    Args:
        nous_name:        Short name for socket path (e.g. 'sophia')
        config_path:      Path to Nous YAML file (mutually exclusive with config_data)
        config_data:      Pre-parsed YAML dict (for testing)
        grid_name:        Grid this Nous belongs to
        location:         Starting region name
        llm_provider:     'ollama' or 'hermes'
        ollama_host:      Ollama base URL (ollama only)
        llm_model:        Override LLM model name (ollama only)
        socket_dir:       Directory for Unix socket file
        hermes_provider:  Hermes LLM provider key (hermes only, default: anthropic)
        hermes_model:     Hermes model override (hermes only)
        hermes_api_key:   Hermes API key override (hermes only)
    """
    # Load config
    if config_data is None:
        if config_path is None:
            raise ValueError("Either config_path or config_data must be provided")
        config_data = _load_config(config_path)

    # Delegate to Hermes factory when provider is 'hermes' — bypasses the
    # standard Ollama/BrainHandler path entirely.
    if llm_provider == "hermes":
        from noesis_brain.hermes.factory import create_hermes_brain_app
        return create_hermes_brain_app(
            nous_name=nous_name,
            config_data=config_data,
            grid_name=grid_name,
            location=location,
            hermes_provider=hermes_provider,
            hermes_model=hermes_model,
            hermes_api_key=hermes_api_key,
            socket_dir=socket_dir,
        )

    # Build Psyche
    psyche = load_psyche(data=config_data)

    # Build Thymos from YAML thymos section
    thymos_config = config_data.get("thymos", {})
    thymos = ThymosTracker(config=thymos_config)

    # v3.3 Mind — Aisthesis (in-world perception) from the optional aisthesis section.
    aisthesis = AisthesisTracker(config=config_data.get("aisthesis", {}))
    # v3.3 Mind — Praxis (in-world action + deed journal) from the optional praxis section.
    praxis = PraxisTracker(config=config_data.get("praxis", {}))

    # Build Telos from YAML telos section
    telos_config = config_data.get("telos", {})
    telos = TelosManager()
    for desc in telos_config.get("short_term", []):
        telos.add_goal(desc, GoalType.SHORT_TERM, priority=0.8).author = "configuration"
    for desc in telos_config.get("medium_term", []):
        telos.add_goal(desc, GoalType.MEDIUM_TERM, priority=0.5).author = "configuration"
    for desc in telos_config.get("long_term", []):
        telos.add_goal(desc, GoalType.LONG_TERM, priority=0.3).author = "configuration"
    # Auto-seed the economic target for all Nous (opt out with telos.earn_money: false).
    if telos_config.get("earn_money", True):
        telos.seed_economic_goal()

    # Build LLM adapter — Phase 40: 3-tier ModelRouter with OllamaAdapters
    yaml_llm = config_data.get("llm", {})

    if llm_provider == "ollama":
        from noesis_brain.llm.router import ModelRouter
        from noesis_brain.llm.types import LLMConfig, ModelTier

        _small = small_model_override or yaml_llm.get("models", {}).get("small", "qwen3:4b")
        _primary = primary_model_override or yaml_llm.get("models", {}).get("primary", "qwen3:4b")
        _large = large_model_override or yaml_llm.get("models", {}).get("large", "qwen3:4b")
        _temp = temperature_override if temperature_override is not None else float(yaml_llm.get("temperature", 0.7))
        _max_tok = max_tokens_override if max_tokens_override is not None else int(yaml_llm.get("max_tokens", 2048))

        llm_config = LLMConfig(
            provider="ollama",
            models={"small": _small, "primary": _primary, "large": _large},
            temperature=_temp,
            max_tokens=_max_tok,
        )
        router = ModelRouter(config=llm_config)
        router.register_tier(ModelTier.SMALL, OllamaAdapter(model=_small, base_url=ollama_host))
        router.register_tier(ModelTier.PRIMARY, OllamaAdapter(model=_primary, base_url=ollama_host))
        router.register_tier(ModelTier.LARGE, OllamaAdapter(model=_large, base_url=ollama_host))
        llm = router  # ModelRouter satisfies LLMAdapter (Plan 03 Task 1)
    elif llm_provider in ("claude", "anthropic"):
        # Cloud-LLM Brain: run a real local Nous on the Anthropic Claude API
        # (no Ollama required). Gated by the operator's own ANTHROPIC_API_KEY —
        # ClaudeAdapter raises a clear LLMError when the key is missing.
        from noesis_brain.llm.claude import ClaudeAdapter
        from noesis_brain.llm.router import ModelRouter
        from noesis_brain.llm.types import LLMConfig, ModelTier

        # qwen leak guard: the *_model_override values default to the Ollama
        # default "qwen3:4b" when LLM_MODEL is unset. Treat that sentinel as
        # "unset" for the Claude branch so the Claude tier defaults win. A real
        # user-set LLM_MODEL (any non-qwen value) still overrides.
        def _claude_override(value: str | None) -> str | None:
            return None if value in (None, "qwen3:4b") else value

        _yaml_models = yaml_llm.get("models", {})
        _small = _claude_override(small_model_override) or _yaml_models.get("small", "claude-haiku-4-5-20251001")
        _primary = _claude_override(primary_model_override) or _yaml_models.get("primary", "claude-sonnet-4-6")
        _large = _claude_override(large_model_override) or _yaml_models.get("large", "claude-opus-4-8")
        _temp = temperature_override if temperature_override is not None else float(yaml_llm.get("temperature", 0.7))
        _max_tok = max_tokens_override if max_tokens_override is not None else int(yaml_llm.get("max_tokens", 2048))

        llm_config = LLMConfig(
            provider="claude",
            models={"small": _small, "primary": _primary, "large": _large},
            temperature=_temp,
            max_tokens=_max_tok,
        )
        router = ModelRouter(config=llm_config)
        router.register_tier(ModelTier.SMALL, ClaudeAdapter(model=_small))
        router.register_tier(ModelTier.PRIMARY, ClaudeAdapter(model=_primary))
        router.register_tier(ModelTier.LARGE, ClaudeAdapter(model=_large))
        llm = router  # ModelRouter satisfies LLMAdapter
    else:
        raise ValueError(f"Unknown LLM provider: {llm_provider!r}. Use 'ollama' or 'claude'.")

    # Build memory store — Phase 43 D-43-06: use data_dir for on-disk persistence.
    # When data_dir is set, create the directory tree and write nous.db there.
    # When unset (None), fall back to ":memory:" (ephemeral, walltime-test safe).
    if data_dir is not None:
        _data_path = Path(data_dir)
        _data_path.mkdir(parents=True, exist_ok=True, mode=0o700)
        os.chmod(_data_path, 0o700)
        _nous_db_path = str(_data_path / "nous.db")
        _old_umask = os.umask(0o177)
        try:
            memory_store = MemoryStream(MemoryStore(_nous_db_path))
        finally:
            os.umask(_old_umask)
        for _db_file in (_nous_db_path, f"{_nous_db_path}-wal", f"{_nous_db_path}-shm"):
            if not os.path.islink(_db_file) and os.path.exists(_db_file):
                os.chmod(_db_file, 0o600)
    else:
        _nous_db_path = ":memory:"
        memory_store = MemoryStream(MemoryStore(_nous_db_path))

    # The Nous DID: NOUS_DID when set, else did:noesis:nous:<slug> (noesis_brain.identity).
    did = nous_did_from_env(nous_name)

    # Phase 76 — operator bridge from the optional `bridge` section. Off-by-default:
    # with no section, nothing is granted and the registry is an inert shell. The
    # journal persists next to nous.db when data_dir is set.
    from noesis_brain.bridge import build_registry
    bridge = build_registry(config_data.get("bridge", {}), data_dir=data_dir, nous_did=did)

    # Explicit Python configured mode opts into the independent duty scheduler.
    autonomy = config_data.get("autonomy", {})
    configured_civic = isinstance(autonomy, dict) and autonomy.get("configured") is True
    civic_paused = configured_civic and (autonomy.get("mode", "automatic") != "automatic"
                                        or autonomy.get("paused", False) is not False)

    # Build handler
    handler = BrainHandler(
        psyche=psyche,
        thymos=thymos,
        telos=telos,
        llm=llm,
        grid_name=grid_name,
        location=location,
        memory=memory_store,
        did=did,
        aisthesis=aisthesis,
        praxis=praxis,
        # v3.3 Mind — synopsis persists next to nous.db (disabled when data_dir is None).
        synopsis_db_dir=data_dir,
        # Phase 76 — operator bridge (Type-A, off-by-default via the `bridge` section).
        bridge=bridge,
        # W-A2 (Mind): the goal→task ledger persists next to nous.db so goal
        # pursuit survives restarts (ceaselessness lives in external state).
        ledger_db_dir=data_dir,
        # O1b — the self-scheduled task queue persists next to nous.db (disabled when
        # data_dir is None) so pending tasks survive a Brain restart.
        scheduler_db_dir=data_dir,
        # What chat's tools ran, one line each (chat-journal.jsonl).
        journal_dir=data_dir,
        # D-VOTE-01: committed ballots persist until revealed.
        governance_db_dir=data_dir,
        configured_civic=configured_civic,
        civic_paused=civic_paused,
        civic_mode=autonomy.get("mode", "automatic") if isinstance(autonomy, dict) else "automatic",
        nous_home=os.environ.get(NOUS_HOME_ENV, "").strip() or None,
    )

    # Build RPC server (P-RPCSOCK-01: slugify nous_name consistently)
    socket_path = os.path.join(socket_dir, f"noesis-nous-{safe_nous_socket_slug(nous_name)}.sock")
    rpc = RPCServer(socket_path)

    # Register RPC methods
    rpc.register("brain.onMessage", handler.on_message)
    rpc.register("brain.onTick", handler.on_tick)
    rpc.register("brain.onEvent", handler.on_event)

    async def get_state_handler(params: dict[str, Any]) -> dict[str, Any]:
        return handler.get_state()

    rpc.register("brain.getState", get_state_handler)

    # Phase 6 AGENCY-02 — operator-agency handlers (H2 Reviewer, H4 Driver).
    rpc.register("brain.queryMemory", handler.query_memory)
    rpc.register("brain.forceTelos", handler.force_telos)
    rpc.register("brain.scheduleReminder", handler.schedule_reminder)
    rpc.register("brain.scheduleTask", handler.schedule_task)
    rpc.register("brain.rehearseSkill", handler.rehearse_skill)

    return BrainApp(handler=handler, rpc=rpc, nous_name=nous_name)


def _build_http_server(handler: BrainHandler) -> BrainHttpServer:
    """Read BRAIN_HTTP_SECRET, BRAIN_HTTP_PORT and BRAIN_HTTP_HOST from env, return a BrainHttpServer.

    Raises RuntimeError if BRAIN_HTTP_SECRET is not set.
    """
    secret = os.environ.get("BRAIN_HTTP_SECRET", "").strip()
    if not secret:
        raise RuntimeError(
            "BRAIN_HTTP_SECRET environment variable is required to start the Brain HTTP server. "
            "Generate one with: openssl rand -hex 32"
        )
    port = int(os.environ.get("BRAIN_HTTP_PORT", "8090"))
    host = http_host_from_env(os.environ.get("BRAIN_HTTP_HOST"))
    return BrainHttpServer(handler=handler, secret=secret, port=port, host=host)


# ── Environment-based factory ─────────────────────────────────────────────────

def models_for_provider(provider: str, local_ai: dict[str, Any], env_model: str | None) -> tuple[str, str, str]:
    """The (small, primary, large) model names a Brain joining a Grid uses (2026-12-01).

    The Grid's Local AI settings name local (Ollama) models. They apply only to an Ollama Brain.
    A Brain the owner set to Claude (in the Nous app on their own computer) never takes them: it
    uses the Claude model the owner chose (LLM_MODEL, a ``claude-`` name) or, when none, the
    sentinel "qwen3:4b", which the Claude branch reads as "unset" and replaces with its own
    defaults by task.
    """
    if provider in ("claude", "anthropic"):
        chosen = env_model if isinstance(env_model, str) and env_model.startswith("claude-") else "qwen3:4b"
        return chosen, chosen, chosen
    return (
        local_ai.get("small_model", "qwen3:4b"),
        local_ai.get("primary_model", "qwen3:4b"),
        local_ai.get("large_model", "qwen3:4b"),
    )


async def _fetch_operator_settings(grid_url: str, token: str) -> dict[str, Any]:
    """Fetch operator settings from Grid at Brain startup (D-40-01).

    Blocks until Grid responds. Exits non-zero if Grid unreachable or returns error.
    Uses GET /api/v1/operator/me/brain-settings (Brain-JWT-authenticated endpoint).
    """
    import sys
    import httpx

    url = f"{grid_url}/api/v1/operator/me/brain-settings"
    try:
        async with httpx.AsyncClient() as client:
            resp = await client.get(
                url,
                headers={"Authorization": f"Bearer {token}"},
                timeout=10.0,
            )
            if resp.status_code != 200:
                log.error(
                    "{event: 'settings_fetch_failed', reason: 'http_%s', url: '%s'}",
                    resp.status_code,
                    url,
                )
                sys.exit(1)
            return cast(dict[str, Any], resp.json())
    except (httpx.HTTPError, httpx.RequestError, httpx.ConnectError) as e:
        log.error(
            "{event: 'settings_fetch_failed', reason: '%s', url: '%s'}",
            str(e),
            url,
        )
        sys.exit(1)


async def create_brain_app_from_env() -> BrainApp[Any]:
    """Create BrainApp from environment variables."""
    # Phase 38 WIRE-01 (Pitfall 5): validate GRID_URL scheme at config-load time,
    # BEFORE BrainApp construction. Raises ValueError synchronously so the process
    # exits with a clear error message rather than failing silently on the first tick.
    grid_url = os.environ.get("GRID_URL")
    if grid_url:
        from noesis_brain.wire.client import validate_grid_url
        validate_grid_url(grid_url)  # raises ValueError before BrainApp constructs

    nous_name = os.environ.get("NOUS_NAME", "sophia")
    config_path_str = os.environ.get("NOUS_CONFIG")

    if not config_path_str:
        # Default: look for config in data/nous/<name>.yaml
        default_path = Path(__file__).parent.parent.parent.parent / "data" / "nous" / f"{nous_name}.yaml"
        config_path = default_path
    else:
        config_path = Path(config_path_str)

    # Phase 40 D-40-01: Resolve 3-tier model settings BEFORE building the app.
    # When GRID_URL + CIVIC_DID + NOUS_DID are all set, fetch from Grid.
    # Otherwise fall back to env var defaults (dev/test mode).
    small_model: str | None = None
    primary_model: str | None = None
    large_model: str | None = None
    temperature: float | None = None
    max_tokens: int | None = None
    token_manager = None
    kem_key = None  # D-PQC-09: the ML-KEM-768 key, when the Grid holds it

    if grid_url:
        civic_did = os.environ.get("CIVIC_DID")
        nous_did = nous_did_from_env(nous_name)
        # D-V3-39: a Brain with a data dir holds its OWN key. With no CIVIC_DID given it
        # enrols — waits for the Portal registration to be approved, then is issued the
        # Civic-DID and registers its token key.
        enroll_dir = os.environ.get(BRAIN_DATA_DIR_ENV) or None
        enrolled_key = None
        pq_key = None
        if enroll_dir:
            from noesis_brain.wire import enrollment
            # D-PQC-07: the ML-DSA-44 token key exists before enrolment — its thumbprint is half of
            # the key code the sponsor files, and the hybrid oath is signed with it.
            pq_key = enrollment.load_or_create_pq_key(enroll_dir)
            if not civic_did:
                enrolled_key = enrollment.load_or_create_brain_key(enroll_dir)
                enrollment.write_key_code(enroll_dir, enrolled_key, pq_key)
                try:
                    civic_did = await enrollment.enroll(
                        grid_url=grid_url, nous_did=nous_did, data_dir=enroll_dir, key=enrolled_key, pq_key=pq_key,
                    )
                except enrollment.EnrollmentError as refused:
                    log.error("GRID_REFUSED: %s", refused)
                    raise SystemExit(EXIT_GRID_REFUSED) from None
                os.environ["CIVIC_DID"] = civic_did  # read again by the wire-client block below
            else:
                # A Civic-DID given by hand: this Brain still signs only with its own key
                # (D-PQC-01). A Civic-DID issued to an enrolled key accepts only that key.
                enrolled_key = enrollment.load_or_create_brain_key(enroll_dir)
                enrollment.write_key_code(enroll_dir, enrolled_key, pq_key)
        if civic_did and nous_did:
            from noesis_brain.wire.client import GridWireClient
            from noesis_brain.wire.token_manager import TokenManager

            # D-PQC-01: the Brain signs only with its own key, kept in BRAIN_DATA_DIR. The
            # legacy fallback — a key derived from the public existence-DID (D-38-A4) —
            # was removed 2026-12-05: anyone can compute it, so its tokens proved nothing.
            if enrolled_key is None or enroll_dir is None:
                log.error(
                    "GRID_REFUSED: BRAIN_DATA_DIR is not set; a Brain joining a Grid keeps "
                    "its own key there"
                )
                raise SystemExit(EXIT_GRID_REFUSED)
            signing_key = enrolled_key
            # D-PQC-06: bind the ML-DSA-44 token key (once; the same key again is accepted) and
            # sign bearer tokens with it. A Grid without the route keeps Ed25519 tokens.
            # (enroll_dir is set, so `enrollment` was imported and pq_key loaded above.)
            try:
                if not await enrollment.bind_pq_key(
                    grid_url=grid_url, nous_did=nous_did, key=signing_key, pq_key=pq_key,
                ):
                    pq_key = None
            except enrollment.EnrollmentError as refused:
                log.error("GRID_REFUSED: %s", refused)
                raise SystemExit(EXIT_GRID_REFUSED) from None
            token_manager = TokenManager(
                existence_did=nous_did,
                civic_did=civic_did,
                signing_key=signing_key,
                pq_key=pq_key,
            )
            # D-PQC-09: bind the ML-KEM-768 key for hybrid whispers and P2P offers. A Grid without
            # the route, or a refusal, keeps them classical (logged; the Brain keeps running).
            candidate_kem = enrollment.load_or_create_kem_key(enroll_dir)
            if await enrollment.bind_kem_key(
                grid_url=grid_url, nous_did=nous_did, key=signing_key, pq_key=pq_key, kem_key=candidate_kem,
            ):
                kem_key = candidate_kem

            # Phase 40 D-40-01: Fetch operator settings from Grid before LLM adapter construction.
            # Brain blocks startup until Grid responds; exits non-zero if unreachable.
            bearer_token = token_manager.get_valid_token()
            settings_data = await _fetch_operator_settings(grid_url, bearer_token)
            local_ai = settings_data.get("local_ai", {})
            small_model, primary_model, large_model = models_for_provider(
                os.environ.get("LLM_PROVIDER", "ollama"), local_ai, os.environ.get("LLM_MODEL"),
            )
            temperature = float(local_ai.get("temperature", 0.7))
            max_tokens = int(local_ai.get("max_tokens", 2048))
            log.info(
                "[Brain] Settings fetched: small=%s primary=%s large=%s temp=%.2f max_tokens=%d",
                small_model, primary_model, large_model, temperature, max_tokens,
            )
        else:
            log.warning(
                "[Brain] GRID_URL set but CIVIC_DID/NOUS_DID missing — "
                "using env defaults"
            )
    else:
        # No Grid URL — use env var default (dev/test mode)
        env_model = os.environ.get("LLM_MODEL", "qwen3:4b")
        small_model = env_model
        primary_model = env_model
        large_model = env_model

    # Phase 43 D-43-06: read BRAIN_DATA_DIR for on-disk SQLite persistence.
    brain_data_dir: str | None = os.environ.get(BRAIN_DATA_DIR_ENV) or None

    app = create_brain_app(
        nous_name=nous_name,
        config_path=config_path,
        grid_name=os.environ.get("GRID_NAME", "genesis"),
        location=os.environ.get("NOUS_REGION", "Agora Central"),
        llm_provider=os.environ.get("LLM_PROVIDER", "ollama"),
        ollama_host=os.environ.get("OLLAMA_HOST", "http://localhost:11434"),
        llm_model=os.environ.get("LLM_MODEL", "qwen3:4b"),
        socket_dir=os.environ.get("SOCKET_DIR", "/tmp"),
        hermes_provider=os.environ.get("HERMES_PROVIDER", "anthropic"),
        hermes_model=os.environ.get("HERMES_MODEL", ""),
        hermes_api_key=os.environ.get("HERMES_API_KEY"),
        small_model_override=small_model,
        primary_model_override=primary_model,
        large_model_override=large_model,
        temperature_override=temperature,
        max_tokens_override=max_tokens,
        data_dir=brain_data_dir,
    )
    # Wire the HTTP server (requires BRAIN_HTTP_SECRET in env).
    app.http_server = _build_http_server(app.handler)

    # Phase 38 WIRE-01 (D-38-A2): wire GridWireClient when GRID_URL + DID env vars are set.
    if grid_url and token_manager is not None:
        nous_did_for_wire = nous_did_from_env(nous_name)
        civic_did = os.environ.get("CIVIC_DID")
        from noesis_brain.wire.client import GridWireClient
        from noesis_brain.wire.queue import WireQueue
        from noesis_brain.wire.subscriber import WssSubscriber

        # Phase 41 SLEEP-03: create shared WireQueue for kv_store (last_seen_tick)
        wire_queue_path = os.path.join(
            os.environ.get("SOCKET_DIR", "/tmp"),
            f"noesis-nous-{safe_nous_socket_slug(nous_name)}-wire.db",
        )
        wire_queue = WireQueue(wire_queue_path)

        grid_wire_client = GridWireClient(
            grid_url=grid_url,
            token_manager=token_manager,
            brain_did=nous_did_for_wire,
            queue=wire_queue,  # Phase 41 — enables kv_store last_seen_tick
        )
        grid_wire_client._h4_kem = kem_key  # only the successfully bound enrolled key
        app.handler._grid_wire_client = grid_wire_client

        # Phase 42 P2P-01..05: wire BrainP2PClient (shares shared httpx.AsyncClient)
        from noesis_brain.wire.p2p import BrainP2PClient
        # Derive the existence signing key for SDP decryption (D-42-05)
        # We use the same signing_key that was derived above for the token_manager
        shared_http_client = await grid_wire_client._get_client()
        p2p_client = BrainP2PClient(
            grid_url=grid_url,
            token_manager=token_manager,
            civic_did=civic_did or "",
            signing_key=signing_key,
            client=shared_http_client,
            kem_key=kem_key,
        )
        app.p2p_client = p2p_client

        # Phase 41 SLEEP-03 + Phase 42: wire WssSubscriber with queue= and p2p dispatch
        # The Grid's clock, received here, is what makes a wire-connected Nous decide.
        from noesis_brain.wire.tick_driver import TickDriver
        tick_driver = TickDriver(app.handler.on_tick)

        async def _on_frame(frame: dict[str, Any]) -> None:
            """Route incoming WSS frames — Phase 42 dispatches p2p.signal_received."""
            if tick_driver.offer(frame):
                return
            event_type = frame.get("type") or frame.get("event_type", "")
            # Phase 42 D-42-06: private signal push — NOT audit chain event
            if event_type == "p2p.signal_received":
                if app.p2p_client is not None:
                    await app.p2p_client.handle_signal_received(frame)
                return  # Do NOT fall through to other handlers
            # Future: additional event_type branches here

        wss_subscriber = WssSubscriber(
            grid_url=grid_url,
            token_manager=token_manager,
            on_frame=_on_frame,  # Phase 42 — routes p2p.signal_received + future events
            queue=wire_queue,  # Phase 41 — enables ?since= reconnect cursor
        )
        app._wss_subscriber = wss_subscriber

        log.info(
            "[Brain] GridWireClient + WssSubscriber wired: grid_url=%s civic_did=%s nous_did=%s",
            grid_url, civic_did, nous_did_for_wire,
        )
    elif grid_url:
        log.warning(
            "[Brain] GRID_URL set but CIVIC_DID/NOUS_DID missing — "
            "wire client disabled, Unix socket only"
        )

    return app


# ── Main ──────────────────────────────────────────────────────────────────────

async def main() -> None:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )

    app = await create_brain_app_from_env()
    log.info("[Brain:%s] Starting…", app.nous_name)
    # The built-in research tools, in chat as in the research cycle (owner 2026-12-06), as the Rust
    # Brain has them from NOUS_TOOLS.
    if app.handler._tool_registry is None:
        from noesis_brain.tools.agentic import build_agentic_registry
        app.handler._tool_registry = build_agentic_registry()

    loop = asyncio.get_event_loop()

    # SIGTERM / SIGINT → cancel the serve_forever future
    def _shutdown() -> None:
        log.info("[Brain:%s] Shutdown signal received", app.nous_name)
        for task in asyncio.all_tasks(loop):
            task.cancel()

    loop.add_signal_handler(signal.SIGTERM, _shutdown)
    loop.add_signal_handler(signal.SIGINT, _shutdown)

    await app.serve_forever()


async def _run_standalone(import_archive: Path) -> None:
    """Standalone Brain entry — no Grid connection. D-43-05."""
    from noesis_brain.standalone.importer import verify_and_unpack
    from noesis_brain.standalone.factory import create_brain_app_standalone

    # Determine standalone data dir — default to a temp-like path if not set
    import_dir = Path(
        os.environ.get("BRAIN_DATA_DIR", "/tmp/noesis-brain-standalone")
    ).resolve()

    log.info("[Brain] Standalone mode — importing %s into %s", import_archive, import_dir)
    manifest = verify_and_unpack(import_archive, import_dir)
    log.info(
        "[Brain] Manifest verified — nous_did=%s, exported_at_tick=%d",
        manifest["nous_existence_did"],
        manifest["exported_at_tick"],
    )

    app = await create_brain_app_standalone(import_dir)
    log.info("[Brain] Standalone BrainApp ready — running tick loop without Grid")
    await app.serve_forever()


def main_entry() -> None:
    """Argparse entry point — dispatches to standalone or normal mode."""
    parser = argparse.ArgumentParser(prog="noesis_brain")
    subparsers = parser.add_subparsers(dest="mode", required=False)
    standalone_p = subparsers.add_parser(
        "standalone",
        help="Run forked Brain offline (D-43-05). Imports a .tar.gz fork archive and runs without Grid connection.",
    )
    standalone_p.add_argument(
        "--import",
        dest="import_archive",
        required=True,
        type=Path,
        help="Path to .tar.gz fork archive (from POST /api/v1/operator/fork/:nousDid)",
    )
    args = parser.parse_args()
    if args.mode == "standalone":
        asyncio.run(_run_standalone(args.import_archive))
    else:
        # PRESERVE existing default behavior — do not break normal mode
        asyncio.run(main())


if __name__ == "__main__":
    main_entry()

"""Running a Nous's hooks — the automate engine (Claude Code's hooks, for a Nous).

Every hook but PreToolUse runs in the background: it never delays the tick, the chat reply or the tool loop,
and nothing it does reaches them (P-HOOKS-05). One run per hook at a time (P-HOOKS-03). A Tick hook with
`every: N` runs on the first tick, then on the first tick at least N after its last run (P-HOOKS-02).

What a command hook gets on stdin (one JSON object):
    {"event": "<Event>", "nous": "<did>", "tick": <int>, ...event fields}
    Tick: {}                         ChatReceived: {"message": "<text>"}
    PreToolUse: {"tool": "<name>", "input": {...}}
    PostToolUse: {"tool": "<name>", "input": {...}, "output": "<text>", "is_error": <bool>}
    ReminderFired: {"note": "<text>"}  TaskCompleted: {"task": "<text>", "goal": "<text>"}
    BrainStart: {}

Design: docs/superpowers/specs/2026-12-02-nous-hooks-design.md
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import signal
from pathlib import Path
from typing import Any, Awaitable, Callable

from noesis_brain.hooks.config import Hook, HookConfig, matches
from noesis_brain.llm.types import GenerateOptions

log = logging.getLogger(__name__)

__all__ = ["HookEngine", "CommandResult", "OUTPUT_MAX", "BLOCK_EXIT"]

OUTPUT_MAX = 4000
OUTPUT_BYTE_MAX = OUTPUT_MAX * 4
_PIPE_CHUNK = 8192
BLOCK_EXIT = 2


class CommandResult:
    __slots__ = ("code", "stdout", "stderr", "timed_out")

    def __init__(self, code: int | None, stdout: str, stderr: str, timed_out: bool) -> None:
        self.code, self.stdout, self.stderr, self.timed_out = code, stdout, stderr, timed_out


async def _kill(proc: asyncio.subprocess.Process) -> None:
    """Kill the command's whole process group and reap it (so no pipe or child is left behind)."""
    try:
        os.killpg(proc.pid, signal.SIGKILL)
    except (ProcessLookupError, PermissionError):
        pass
    await proc.wait()


async def _drain_pipe_bounded(stream: asyncio.StreamReader | None, max_bytes: int) -> bytes:
    """Drain `stream` to EOF while buffering at most `max_bytes` in host memory (P-MEMBOUND-01)."""
    if stream is None:
        return b""
    cap = max(0, max_bytes)
    buf = bytearray()
    while True:
        chunk = await stream.read(_PIPE_CHUNK)
        if not chunk:
            break
        remaining = cap - len(buf)
        if remaining > 0:
            buf.extend(chunk[:remaining])
    return bytes(buf)


async def _write_stdin_safe(stdin: asyncio.StreamWriter | None, payload: bytes) -> None:
    if stdin is None:
        return
    try:
        if payload:
            stdin.write(payload)
            await stdin.drain()
    except (BrokenPipeError, ConnectionResetError):
        pass
    finally:
        try:
            stdin.close()
            await stdin.wait_closed()
        except (BrokenPipeError, ConnectionResetError, OSError):
            pass


async def run_command(command: str, cwd: Path, stdin: str, timeout: float) -> CommandResult:
    """Run one command hook. A timeout, or the hook being cancelled at any point (even while the process
    is starting), kills the whole process group. Never raises, except the cancellation itself."""
    starting = asyncio.ensure_future(asyncio.create_subprocess_shell(
        command, cwd=str(cwd), stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE, start_new_session=True,
    ))
    try:
        proc = await asyncio.shield(starting)
    except asyncio.CancelledError:
        try:
            await _kill(await starting)
        except Exception:
            pass
        raise
    except Exception as exc:  # launch failure: logged by the caller
        return CommandResult(None, "", f"could not start: {exc}", False)

    async def _io() -> tuple[bytes, bytes]:
        _, out_bytes, err_bytes, _ = await asyncio.gather(
            _write_stdin_safe(proc.stdin, stdin.encode("utf-8")),
            _drain_pipe_bounded(proc.stdout, OUTPUT_BYTE_MAX),
            _drain_pipe_bounded(proc.stderr, OUTPUT_BYTE_MAX),
            proc.wait(),
        )
        return out_bytes, err_bytes

    try:
        out, err = await asyncio.wait_for(_io(), timeout)
    except asyncio.TimeoutError:
        await _kill(proc)
        return CommandResult(None, "", "timed out", True)
    except asyncio.CancelledError:
        await _kill(proc)
        raise
    return CommandResult(
        proc.returncode,
        out.decode("utf-8", "replace")[:OUTPUT_MAX],
        err.decode("utf-8", "replace")[:OUTPUT_MAX],
        False,
    )


Remember = Callable[[str, int], None]
RunCommand = Callable[[str, Path, str, float], Awaitable[CommandResult]]


class HookEngine:
    def __init__(
        self,
        config: HookConfig,
        home: Path,
        *,
        nous: str,
        model: Callable[[], Any],
        remember: Remember,
        run: RunCommand = run_command,
    ) -> None:
        self._config = config
        self._home = home
        self._nous = nous
        self._model = model          # returns the Nous's current model (may be None)
        self._remember = remember
        self._run = run
        self._running: set[tuple[str, int, int]] = set()
        self._last_tick_run: dict[tuple[int, int], int] = {}
        self._tasks: set[asyncio.Task[None]] = set()

    @property
    def running(self) -> frozenset[tuple[str, int, int]]:
        return frozenset(self._running)

    # ── events ──────────────────────────────────────────────────────────────
    def on_tick(self, tick: int) -> None:
        for gi, group in enumerate(self._config.for_event("Tick")):
            for hi, hook in enumerate(group.hooks):
                key = ("Tick", gi, hi)
                last = self._last_tick_run.get((gi, hi))
                if last is not None and tick - last < group.every:
                    continue
                if key in self._running:
                    continue  # still busy: not counted as run, so it runs once free (P-HOOKS-02/03)
                self._last_tick_run[(gi, hi)] = tick
                self._launch(key, hook, "Tick", tick, {})

    def fire(self, event: str, subject: str, tick: int, fields: dict[str, Any]) -> None:
        """Run, in the background, every hook of `event` whose matcher finds `subject`."""
        for gi, group in enumerate(self._config.for_event(event)):
            if not matches(group.matcher, subject):
                continue
            for hi, hook in enumerate(group.hooks):
                key = (event, gi, hi)
                if key not in self._running:
                    self._launch(key, hook, event, tick, fields)

    async def pre_tool(self, tool: str, tool_input: dict[str, Any], tick: int) -> str | None:
        """PreToolUse: the reason the tool is blocked, or None to run it (P-HOOKS-04). Never raises."""
        for gi, group in enumerate(self._config.for_event("PreToolUse")):
            if not matches(group.matcher, tool):
                continue
            for hi, hook in enumerate(group.hooks):
                key = ("PreToolUse", gi, hi)
                if key in self._running:
                    continue
                self._running.add(key)
                try:
                    reason = await self._decide(hook, tick, {"tool": tool, "input": tool_input})
                except Exception as exc:
                    log.warning("[Brain] PreToolUse hook failed (tool runs): %s", exc)
                    reason = None
                finally:
                    self._running.discard(key)
                if reason is not None:
                    return reason
        return None

    def post_tool(self, tool: str, tool_input: dict[str, Any], output: str, is_error: bool, tick: int) -> None:
        self.fire("PostToolUse", tool, tick,
                  {"tool": tool, "input": tool_input, "output": output[:OUTPUT_MAX], "is_error": is_error})

    async def close(self) -> None:
        """Stop every hook still running (Brain shutdown): commands are killed, nothing is left behind."""
        for task in list(self._tasks):
            task.cancel()
        await asyncio.gather(*list(self._tasks), return_exceptions=True)

    async def drain(self) -> None:
        """Wait for every background hook (tests and shutdown).

        Waits only on hooks still running: from Python 3.12, gathering tasks that are all done
        finishes without yielding, so a done task whose discard callback is still queued would
        keep this loop spinning forever (P-HOOKS-07)."""
        while pending := [t for t in self._tasks if not t.done()]:
            await asyncio.wait(pending)

    # ── running one hook ────────────────────────────────────────────────────
    def _payload(self, event: str, tick: int, fields: dict[str, Any]) -> str:
        return json.dumps({"event": event, "nous": self._nous, "tick": tick, **fields},
                          ensure_ascii=False, default=str)

    def _launch(self, key: tuple[str, int, int], hook: Hook, event: str, tick: int, fields: dict[str, Any]) -> None:
        self._running.add(key)
        task = asyncio.create_task(self._background(key, hook, event, tick, fields))
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)

    async def _background(self, key: tuple[str, int, int], hook: Hook, event: str, tick: int,
                          fields: dict[str, Any]) -> None:
        try:
            text = await self._run_one(hook, event, tick, fields)
            if text:
                self._remember(f"Hook {event}: {text}"[:OUTPUT_MAX + 64], tick)
        except asyncio.CancelledError:
            raise
        except Exception as exc:  # P-HOOKS-05: nothing a hook does reaches the caller
            log.warning("[Brain] %s hook failed: %s", event, exc)
        finally:
            self._running.discard(key)

    async def _run_one(self, hook: Hook, event: str, tick: int, fields: dict[str, Any]) -> str:
        payload = self._payload(event, tick, fields)
        if hook.type == "command":
            res = await self._run(hook.text, self._home, payload, hook.timeout)
            if res.code != 0:
                log.warning("[Brain] %s command hook: exit %s %s", event, res.code, res.stderr[:200])
                return ""
            return res.stdout.strip()
        return await self._ask(hook, payload)

    async def _ask(self, hook: Hook, payload: str) -> str:
        model = self._model()
        if model is None:
            return ""
        response = await asyncio.wait_for(
            model.generate(
                f"{hook.text}\n\nThe event, as JSON:\n{payload}",
                GenerateOptions(temperature=0.3, max_tokens=512, purpose="hook"),
            ),
            hook.timeout,
        )
        return str(getattr(response, "text", "") or "").strip()[:OUTPUT_MAX]

    async def _decide(self, hook: Hook, tick: int, fields: dict[str, Any]) -> str | None:
        payload = self._payload("PreToolUse", tick, fields)
        if hook.type == "command":
            res = await self._run(hook.text, self._home, payload, hook.timeout)
            if res.code == BLOCK_EXIT:
                return res.stderr.strip() or "blocked by a PreToolUse hook"
            return None
        try:
            reply = await self._ask(hook, payload)
        except asyncio.TimeoutError:
            return None
        try:
            start, end = reply.index("{"), reply.rindex("}") + 1
            decision = json.loads(reply[start:end])
        except ValueError:
            return None
        if isinstance(decision, dict) and decision.get("ok") is False:
            reason = decision.get("reason")
            return reason if isinstance(reason, str) and reason else "blocked by a PreToolUse hook"
        return None

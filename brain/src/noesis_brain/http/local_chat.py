"""Tier-1 Local Nous Manager chat endpoint (D-V3-36, D-V3-42).

    POST /local/chat   {"text": "...", "history": [{"role": "human"|"nous", "text": "..."}]}
                    →  {"reply": "..."}

The operator talking to their OWN Nous on their OWN machine. ``history`` is the
conversation so far (optional; the most recent messages are used), so the Nous answers
with it in view. The Nous keeps the exchange as a memory. The reply is returned to the
caller only: nothing is read from or sent to the Grid and no Grid event is emitted.
Gated by X-Brain-Secret like every other Brain HTTP route.

503 when the model cannot answer — the reason is returned, never a made-up reply.

D-MIND-16 (2026-12-04): when the Nous lives in a Grid it may read and act there while answering
(the Grid's law decides each call); ``actions`` lists what ran.

    POST /local/chat/stream   same request; the answer is one JSON event per line, as it happens:
        {"type": "say"|"tool_start"|"tool_end"|"ask"|"stopped"|"reply"|"error"|"done", ...}
    POST /local/chat/stop     a running turn ends after its current tool → {"stopping": bool}
"""

from __future__ import annotations

import asyncio
import json
import logging
from typing import TYPE_CHECKING, Any

from aiohttp import web

from ..llm.base import LLMError

if TYPE_CHECKING:
    from ..rpc.handler import BrainHandler

log = logging.getLogger(__name__)

# One chat message, in characters.
CHAT_TEXT_MAX = 4000
# Earlier messages shown to the Nous.
CHAT_HISTORY_MAX = 20

# Messages starting with "__" are peer-protocol frames (skill and lore exchange), not talk.
_PROTOCOL_PREFIX = "__"
_ROLES = ("human", "nous")


def _history(raw: Any) -> list[tuple[str, str]]:
    if raw is None:
        return []
    if not isinstance(raw, list):
        raise web.HTTPBadRequest(text="history must be a list")
    turns: list[tuple[str, str]] = []
    for item in raw:
        role = item.get("role") if isinstance(item, dict) else None
        text = item.get("text") if isinstance(item, dict) else None
        if role not in _ROLES or not isinstance(text, str) or len(text) > CHAT_TEXT_MAX:
            raise web.HTTPBadRequest(text="each history item needs role 'human' or 'nous' and text")
        turns.append((role, text))
    return turns[-CHAT_HISTORY_MAX:]


async def _read_chat(request: web.Request, secret: str) -> tuple[str, list[tuple[str, str]]]:
    """The checks every chat route makes, with /local/chat's answers (401, 400)."""
    if request.headers.get("X-Brain-Secret", "") != secret:
        raise web.HTTPUnauthorized()
    try:
        body = await request.json()
    except ValueError as err:
        raise web.HTTPBadRequest(text="body must be JSON") from err
    text = body.get("text") if isinstance(body, dict) else None
    if not isinstance(text, str) or not text.strip():
        raise web.HTTPBadRequest(text="text is required")
    text = text.strip()
    if len(text) > CHAT_TEXT_MAX:
        raise web.HTTPBadRequest(text=f"text is longer than {CHAT_TEXT_MAX} characters")
    if text.startswith(_PROTOCOL_PREFIX):
        raise web.HTTPBadRequest(text="text may not start with '__'")
    return text, _history(body.get("history"))


async def handle_local_chat(
    request: web.Request, handler: "BrainHandler", secret: str
) -> web.Response:
    text, history = await _read_chat(request, secret)
    try:
        reply = await handler.local_chat(text, history)
    except LLMError as exc:
        return web.json_response({"error": f"The model could not answer: {exc}"}, status=503)
    actions = getattr(handler, "_last_chat_actions", None)
    # D-MIND-16: what the Nous did in the Grid this turn; absent when nothing ran.
    if isinstance(actions, list) and actions:
        return web.json_response({"reply": reply, "actions": actions})
    return web.json_response({"reply": reply})


async def handle_local_chat_stream(
    request: web.Request, handler: "BrainHandler", secret: str
) -> web.StreamResponse:
    """The chat turn as it happens: one JSON object per line (D-MIND-16 working messages)."""
    text, history = await _read_chat(request, secret)
    resp = web.StreamResponse(status=200, headers={"Content-Type": "application/x-ndjson; charset=utf-8"})
    await resp.prepare(request)
    queue: asyncio.Queue[dict[str, Any] | None] = asyncio.Queue()

    async def turn() -> None:
        try:
            reply = await handler.local_chat(text, history, on_event=queue.put_nowait)
            event: dict[str, Any] = {"type": "reply", "text": reply}
            actions = getattr(handler, "_last_chat_actions", None)
            if isinstance(actions, list) and actions:
                event["actions"] = actions
            queue.put_nowait(event)
        except LLMError as exc:
            queue.put_nowait({"type": "error", "text": f"The model could not answer: {exc}"})
        except Exception as exc:  # the stream has started: say so in it rather than drop it
            log.warning("[local_chat] stream turn failed: %r", exc)
            queue.put_nowait({"type": "error", "text": "The Brain could not finish."})
        finally:
            queue.put_nowait(None)

    task = asyncio.create_task(turn())
    handler._active_chat_streams = getattr(handler, "_active_chat_streams", 0) + 1
    handler._chat_streaming = True
    try:
        while (event := await queue.get()) is not None:
            await resp.write((json.dumps(event) + "\n").encode("utf-8"))
        await resp.write((json.dumps({"type": "done"}) + "\n").encode("utf-8"))
    finally:
        if not task.done():
            handler.request_chat_stop()
            task.cancel()
        try:
            await task
        except asyncio.CancelledError:
            pass
        finally:
            remaining = max(getattr(handler, "_active_chat_streams", 1) - 1, 0)
            handler._active_chat_streams = remaining
            handler._chat_streaming = remaining > 0
    await resp.write_eof()
    return resp


async def handle_local_chat_stop(
    request: web.Request, handler: "BrainHandler", secret: str
) -> web.Response:
    """Stop the running chat turn after its current tool. ``stopping`` says whether one was running."""
    if request.headers.get("X-Brain-Secret", "") != secret:
        raise web.HTTPUnauthorized()
    running = getattr(handler, "_chat_streaming", False) is True
    if running:
        handler.request_chat_stop()
    return web.json_response({"stopping": running})


async def handle_local_grid(
    request: web.Request, handler: "BrainHandler", secret: str
) -> web.Response:
    """``GET /local/grid``: the Grid this Nous lives in, for the Live State screen."""
    if request.headers.get("X-Brain-Secret", "") != secret:
        raise web.HTTPUnauthorized()
    return web.json_response(await handler.local_grid())


async def handle_local_tools(
    request: web.Request, handler: "BrainHandler", secret: str
) -> web.Response:
    """``GET /local/tools``: what this Nous can do right now, for the app's list."""
    if request.headers.get("X-Brain-Secret", "") != secret:
        raise web.HTTPUnauthorized()
    return web.json_response(await handler.local_tools())

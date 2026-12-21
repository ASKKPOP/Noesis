"""Clock follower — ticks for a Brain that is not on the Grid's own host.

`BrainHandler.on_tick` is otherwise reached only through the `brain.onTick` RPC
on a local Unix socket, which the Grid's bridge drives when Brain and Grid share
a host. A Brain connected over HTTPS gets no tick that way, and without a tick
no cycle of the mind runs: it would enrol, send heartbeats and never think.

The follower reads the Grid's public clock and calls `on_tick` once for each new
tick number it sees. The Grid stays the only clock:

  - the tick number is the Grid's; the Brain never invents one;
  - a paused Grid pauses the mind (the tick does not change);
  - ticks missed while this machine slept are skipped, not replayed;
  - when the Grid restarts, its tick starts again from 0 — the handler's cooldown
    markers are reset so its cycles do not wait for the old count to be passed.

A wire-connected Brain normally gets its ticks from the Grid's firehose
(wire/tick_driver.py). The follower is what keeps the mind running when the
firehose is not delivering. Where the firehose or a socket bridge is delivering
ticks, the follower stands back: it waits a moment after seeing a new tick and
delivers it only if the handler has not seen that tick, or a later one, by then.
The handler runs one decision at a time, so a tick offered while the Nous is
still deciding is skipped whichever of them offers it.

The follower never posts actions: `on_tick` forwards its own to the Grid.

The follower looks at the clock several times per tick. Looking once per tick
would lose a tick every so often, because each round also spends the grace wait
and the time on_tick takes; some of the mind's work is keyed to exact tick numbers.

Design: docs/plans/2026-11-21-nous-property-cycle-design.md §0
"""

from __future__ import annotations

import asyncio
import logging
from typing import Any, Awaitable, Callable

log = logging.getLogger(__name__)

__all__ = ["follow_once", "follow_grid_clock", "GRACE_SECONDS", "ERROR_WAIT_SECONDS"]

# How long a socket bridge is given to deliver a tick before the follower does.
GRACE_SECONDS = 2.0
# Wait after an unreadable clock or a failed iteration.
ERROR_WAIT_SECONDS = 10.0
# Looks per Grid tick, and the bounds on the wait between two looks.
_LOOKS_PER_TICK = 4
_DEFAULT_WAIT = 7.5
_MIN_WAIT, _MAX_WAIT = 1.0, 15.0

Sleep = Callable[[float], Awaitable[Any]]


def _is_tick(value: Any) -> bool:
    return isinstance(value, int) and not isinstance(value, bool) and value >= 0


def _wait_for(clock: dict[str, Any]) -> float:
    rate = clock.get("tickRateMs")
    if isinstance(rate, bool) or not isinstance(rate, (int, float)) or rate <= 0:
        return _DEFAULT_WAIT
    return max(_MIN_WAIT, min(_MAX_WAIT, rate / 1000.0 / _LOOKS_PER_TICK))


async def follow_once(client: Any, handler: Any, state: dict[str, Any], *, sleep: Sleep = asyncio.sleep) -> float:
    """One look at the Grid's clock. Returns the seconds to wait before the next.

    `state["last"]` is the last Grid tick this follower has handled.
    """
    clock = await client.fetch_clock()
    if not isinstance(clock, dict) or not _is_tick(clock.get("tick")):
        return ERROR_WAIT_SECONDS
    tick: int = clock["tick"]
    epoch = clock.get("epoch") if _is_tick(clock.get("epoch")) else 0
    wait = _wait_for(clock)

    last = state.get("last")
    # This authenticated clock observation is the only reset source for the durable shadow queue.
    if last is None or tick < last:
        comparison = getattr(handler, "_activity_comparison", None)
        if comparison is not None:
            try:
                comparison.reset_clock_if_regressed(f"grid:{handler.grid_name}", tick)
            except Exception:
                log.debug("Private comparison clock reset unavailable")
    if last is not None and tick == last:
        return wait
    if last is not None and tick < last:
        log.warning("[Brain] Grid clock went back (%s -> %s): Grid restarted; resetting cooldowns", last, tick)
        handler.reset_tick_markers()
        handler._last_tick_seen = -1  # the old count must not make the new one look already seen

    await sleep(GRACE_SECONDS)
    if getattr(handler, "_last_tick_seen", -1) >= tick:
        state["last"] = tick  # a socket bridge delivered this tick, or a later one
        return wait

    state["last"] = tick  # set before the call: a tick that fails is not retried
    # on_tick forwards its own actions to the Grid when a wire client is set, so
    # nothing is posted from here: a second post would make the Nous act twice.
    await handler.on_tick({"tick": tick, "epoch": epoch})
    return wait


async def follow_grid_clock(client: Any, handler: Any, *, sleep: Sleep = asyncio.sleep) -> None:
    """Follow the Grid's clock until cancelled. An iteration that fails is logged
    and followed by a short wait; it never ends the loop."""
    state: dict[str, Any] = {}
    while True:
        try:
            wait = await follow_once(client, handler, state, sleep=sleep)
        except asyncio.CancelledError:
            raise
        except Exception as exc:  # the mind must keep its clock
            log.warning("[Brain] clock follower iteration failed: %s", exc)
            wait = ERROR_WAIT_SECONDS
        await sleep(wait)

"""Property test for the offline action queue: P-WIREQ-01 .. P-WIREQ-05.

Generated sequences of posts (the Grid answers 2xx, 3xx, 4xx, 5xx or not at all; the batch route answers or
not) and restarts run through the real GridWireClient and WireQueue. What must be kept, sent and deleted is
worked out here, apart from the code, with plain lists. The same IDs mark verification/tla/WireQueue.tla and
verification/lean/Verification/WireQueue.lean; the Rust twin is brain-rs/server/tests/wire_queue_properties.rs.

P-WIREQ-01: a key the Grid took (2xx on the batch route) is not sent again unless it was kept anew.
P-WIREQ-02: a restart keeps every row.
P-WIREQ-03: never more than the cap; at the cap the oldest goes first.
P-WIREQ-04: only a transport error or a 5xx keeps a batch; a 2xx, 3xx and 4xx do not.
P-WIREQ-05: only kept rows are sent, oldest first, in batches of at most the batch size; and the queue CAN lose
  events (evicted at the cap; a taken batch whose answer was lost is sent again): shown by two fixed cases.

Seed: set PBT_SEED to repeat a run. Cases per property: PBT_CASES (default 1000).
"""
from __future__ import annotations

import asyncio
import hashlib
import json
import os
import random
import tempfile
from contextlib import contextmanager
from pathlib import Path
from typing import Any

import httpx
import pytest
from hypothesis import HealthCheck, given, seed, settings
from hypothesis import strategies as st

from noesis_brain.wire import queue as qmod
from noesis_brain.wire.client import GridWireClient
from noesis_brain.wire.queue import WireQueue

pytestmark = pytest.mark.usefixtures("stage0_open")

SEED = int(os.environ.get("PBT_SEED") or random.SystemRandom().randrange(2**32))
CASES = int(os.environ.get("PBT_CASES") or 1000)
DID = "did:noesis:nous:alpha"
KINDS = ("speak", "move", "vote", "lore")


def key_of(tick: int, act: dict[str, Any]) -> str:
    """The idempotency key, written out here from the rule (D-38-A8), not read from the code."""
    body = hashlib.sha256(json.dumps(act, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
    return hashlib.sha256(f"{DID}:{tick}:{act['action_type']}:{body}".encode()).hexdigest()


class _Resp:
    def __init__(self, status: int) -> None:
        self.status_code = status
        self.text = ""


class _Token:
    def get_valid_token(self) -> str:
        return "t"


def set_cap(cap: int) -> None:
    qmod.QUEUE_CAPACITY = cap


READS = [0]  # reads of the queue in one case; a replay that never ends is a failure, not a hang


def run_case(steps: list[tuple], cap: int, batch_size: int) -> None:
    """Run one generated sequence on the real code beside a plain-list reference; AssertionError at the first
    property that fails."""
    set_cap(cap)
    READS[0] = 0
    with tempfile.TemporaryDirectory() as d:
        path = Path(d) / "q.db"
        script: dict[str, list[Any]] = {"actions": [], "batch": []}
        sent: list[tuple[list[str], Any]] = []  # the batch route's calls: the keys and what the Grid answered

        def build() -> tuple[GridWireClient, WireQueue]:
            q = WireQueue(path)
            c = GridWireClient(grid_url="https://grid.example", token_manager=_Token(), brain_did=DID, queue=q,
                               replay_batch_size=batch_size)

            async def do_post(actions: Any, tick: int) -> Any:
                reply = script["actions"].pop(0)
                if reply == "down":
                    raise httpx.ConnectError("down")
                return _Resp(reply)

            class _Http:
                async def post(self, url: str, json: Any = None, headers: Any = None) -> Any:  # noqa: A002
                    reply = script["batch"].pop(0) if script["batch"] else 200
                    sent.append(([e["idempotency_key"] for e in json["events"]], reply))
                    if reply == "down":
                        raise httpx.ConnectError("down")
                    return _Resp(reply)

            async def get_client() -> Any:
                return _Http()

            c._do_post_actions = do_post  # type: ignore[method-assign]
            c._get_client = get_client  # type: ignore[method-assign]
            return c, q

        client, q = build()
        rows: list[str] = []           # the reference: kept keys, oldest first
        ever_kept: set[str] = set()
        fresh_acked: set[str] = set()  # keys the Grid took and that were not kept anew since

        def keep(k: str) -> None:
            if len(rows) >= cap:
                rows.pop(0)
            if k not in rows:
                rows.append(k)
            ever_kept.add(k)
            fresh_acked.discard(k)

        def queue_keys() -> list[str]:
            return [e.idempotency_key for e in q.dequeue_batch(10**6)]

        for step in steps:
            if step[0] == "restart":
                before = queue_keys()
                q.close()
                client, q = build()
                assert queue_keys() == before == rows, "P-WIREQ-02: a restart changed the rows"
                continue
            _, tick, kinds, reply, batch_replies = step
            actions = [{"action_type": k, "n": i} for i, k in enumerate(kinds)]
            script["actions"] = [reply]
            script["batch"] = list(batch_replies)
            mark = len(sent)
            queue_view = list(rows)  # what the replay will see
            acked_start = set(fresh_acked)
            rest = list(batch_replies)
            asyncio.run(client.post_actions(actions, tick))
            if actions:
                if reply != "down" and 200 <= reply < 300:
                    # the replay: the oldest rows first, until the Grid does not take a batch
                    while rows:
                        batch = rows[:batch_size]
                        r = rest.pop(0) if rest else 200
                        if r == "down" or not 200 <= r < 300:
                            break
                        del rows[:len(batch)]
                        fresh_acked.update(batch)
                elif reply == "down" or reply >= 500:
                    for a in actions:
                        keep(key_of(tick, a))
                # 3xx / 4xx: not kept (P-WIREQ-04)
            # what the batch route carried
            for keys, r in sent[mark:]:
                assert len(keys) <= batch_size, "P-WIREQ-05: a batch larger than the batch size"
                assert keys == queue_view[:len(keys)], "P-WIREQ-05: a batch is not the oldest rows, in order"
                assert set(keys) <= ever_kept, "P-WIREQ-05: a row was sent that was never kept"
                assert not (set(keys) & acked_start), "P-WIREQ-01: a key the Grid took was sent again"
                if r != "down" and 200 <= r < 300:
                    del queue_view[:len(keys)]
            real = queue_keys()
            assert real == rows, f"queue differs from the reference: {real} != {rows}"
            assert len(real) <= cap, "P-WIREQ-03: more rows than the cap"
            assert len(set(real)) == len(real), "a key twice in the queue"
        q.close()


# ── generators ────────────────────────────────────────────────────────────────

replies = st.sampled_from([200, 201, 204, 301, 400, 401, 404, 429, 500, 502, 503, "down"])
batch_reply = st.sampled_from([200, 200, 200, 400, 500, "down"])
posts = st.tuples(
    st.just("post"), st.integers(0, 3), st.lists(st.sampled_from(KINDS), min_size=0, max_size=4), replies,
    st.lists(batch_reply, max_size=3),
)
steps_st = st.lists(st.one_of(posts, posts, posts, st.just(("restart",))), min_size=1, max_size=12)


@seed(SEED)
@settings(max_examples=CASES, deadline=None, database=None, suppress_health_check=[HealthCheck.too_slow])
@given(steps=steps_st, cap=st.integers(1, 6), batch_size=st.sampled_from([1, 2, 3, 100]))
def test_p_wireq_01_to_05_a_kept_batch_is_sent_in_order_and_never_after_the_grid_took_it(steps, cap, batch_size):
    try:
        run_case(steps, cap, batch_size)
    finally:
        set_cap(10_000)


# ── the queue can lose events: said, shown ────────────────────────────────────

def test_p_wireq_05_the_cap_evicts_the_oldest_and_it_is_gone():
    set_cap(3)
    try:
        with tempfile.TemporaryDirectory() as d:
            q = WireQueue(Path(d) / "q.db")
            for t in range(5):
                q.enqueue(brain_did=DID, tick=t, event_type="speak", payload={"n": t})
            assert [e.tick for e in q.dequeue_batch(10)] == [2, 3, 4]  # ticks 0 and 1 are lost
            q.close()
    finally:
        set_cap(10_000)


def test_p_wireq_05_a_taken_batch_whose_answer_was_lost_is_sent_again():
    steps = [("post", 1, ["speak"], 503, []), ("post", 2, ["move"], 200, ["down", 200])]
    # the Grid may have taken the first replay (the answer is lost, the row stays): the next post sends it again.
    # The reference expects exactly that, and the Grid answers the repeated key as a duplicate.
    run_case(steps + [("post", 3, ["vote"], 200, [200])], 5, 100)


# ── each leg can fail: a broken queue is caught ───────────────────────────────

@contextmanager
def mutant(name: str):
    saved = (WireQueue.mark_acked, WireQueue.enqueue, WireQueue.dequeue_batch, WireQueue.__init__, globals()["set_cap"])
    try:
        if name == "ack_does_nothing":
            WireQueue.mark_acked = lambda self, ids: None  # type: ignore[method-assign]
            orig_g = WireQueue.dequeue_batch

            def guarded(self, n=100):  # type: ignore[no-untyped-def]
                READS[0] += 1
                assert READS[0] < 500, "the replay never ends: rows are not deleted after the Grid took them"
                return orig_g(self, n)

            WireQueue.dequeue_batch = guarded  # type: ignore[method-assign]
        elif name == "evicts_newest":
            orig = WireQueue.enqueue

            def enq(self, **kw):  # type: ignore[no-untyped-def]
                if self.size() >= qmod.QUEUE_CAPACITY:
                    with self._conn:
                        self._conn.execute("DELETE FROM wire_queue WHERE id = (SELECT MAX(id) FROM wire_queue)")
                return orig(self, **kw)

            WireQueue.enqueue = enq  # type: ignore[method-assign]
        elif name == "no_cap":
            globals()["set_cap"] = lambda cap: setattr(qmod, "QUEUE_CAPACITY", 10_000)
        elif name == "newest_first":
            orig_d = WireQueue.dequeue_batch
            WireQueue.dequeue_batch = lambda self, n=100: list(reversed(orig_d(self, 10**6)))[:n]  # type: ignore[method-assign]
        elif name == "restart_clears":
            orig_i = WireQueue.__init__

            def init(self, p):  # type: ignore[no-untyped-def]
                orig_i(self, p)
                with self._conn:
                    self._conn.execute("DELETE FROM wire_queue")

            WireQueue.__init__ = init  # type: ignore[method-assign]
        elif name == "keeps_4xx":
            orig_cls = GridWireClient.post_actions

            async def post(self, actions, tick):  # type: ignore[no-untyped-def]
                real = self._do_post_actions

                async def remap(a, t):  # type: ignore[no-untyped-def]
                    r = await real(a, t)
                    if 400 <= r.status_code < 500:
                        r.status_code = 503
                    return r

                self._do_post_actions = remap
                await orig_cls(self, actions, tick)

            GridWireClient.post_actions = post  # type: ignore[method-assign]
        else:
            raise AssertionError(name)
        yield
    finally:
        WireQueue.mark_acked, WireQueue.enqueue, WireQueue.dequeue_batch, WireQueue.__init__, globals()["set_cap"] = saved
        GridWireClient.post_actions = _REAL_POST
        set_cap(10_000)


_REAL_POST = GridWireClient.post_actions
MUTANTS = ("ack_does_nothing", "evicts_newest", "no_cap", "newest_first", "restart_clears", "keeps_4xx")


@pytest.mark.parametrize("name", MUTANTS)
def test_each_property_can_fail_a_broken_queue_is_caught(name):
    rng = random.Random(SEED)
    caught = False
    with mutant(name):
        for _ in range(400):
            steps = []
            for _ in range(rng.randint(2, 10)):
                if rng.random() < 0.15:
                    steps.append(("restart",))
                else:
                    steps.append(("post", rng.randint(0, 3), [rng.choice(KINDS) for _ in range(rng.randint(0, 4))],
                                  rng.choice([200, 201, 301, 400, 500, 503, "down"]),
                                  [rng.choice([200, 200, 400, 500, "down"]) for _ in range(rng.randint(0, 3))]))
            try:
                run_case(steps, rng.randint(1, 5), rng.choice([1, 2, 100]))
            except AssertionError:
                caught = True
                break
    assert caught, f"mutant {name} was not caught (PBT_SEED={SEED})"

"""Private, durable shadow comparison. No call in this module can execute a plan.

The only production candidates currently supported are local read-only reviews of
active goals and their actual ledger task rows. External action proposals remain
unavailable until a trusted plan producer supplies exact current authority, observed
facts and complete budgets. Notebook receipts prove storage only, not goal progress.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass
import json
import sqlite3
from typing import Any

from noesis_brain.activity_weighting import (
    Candidate,
    Components,
    Eligibility,
    MethodHistory,
    Receipt,
    Signal,
    Turn,
    compare,
    strategy,
)
from noesis_brain.telos.manager import TelosManager
from noesis_brain.telos.types import GoalStatus

SCHEMA = """
CREATE TABLE IF NOT EXISTS activity_movement_timing (
    did TEXT PRIMARY KEY, plan_id TEXT NOT NULL, arrive_by_lifetime_tick INTEGER NOT NULL,
    executed_lifetime_tick INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS activity_arbitrations (did TEXT NOT NULL, decision_json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS activity_comparison_state (did TEXT PRIMARY KEY, state_json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS activity_selected_pending (did TEXT PRIMARY KEY, plan_id TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS activity_comparison_receipts (
    did TEXT NOT NULL, receipt_id TEXT NOT NULL, goal_id TEXT NOT NULL, goal_revision INTEGER NOT NULL,
    plan_id TEXT NOT NULL, method TEXT NOT NULL, tick INTEGER NOT NULL, outcome TEXT NOT NULL, PRIMARY KEY(did, receipt_id)
);
"""
MEMORY_RECEIPTS_SCHEMA = """
CREATE TABLE IF NOT EXISTS activity_note_receipts (
    did TEXT NOT NULL, memory_id INTEGER NOT NULL, goal_id TEXT NOT NULL,
    goal_revision INTEGER NOT NULL, tick INTEGER NOT NULL, PRIMARY KEY(did,memory_id)
);
"""
CATEGORIES = ("paused", "busy", "mandatory", "eligible", "none")
METHOD_REVIEW = "review_plan"
METHOD_NOTE = "local_note_save"


@dataclass(frozen=True)
class VerifiedReceipt:
    id: str
    goal_id: str
    goal_revision: int
    plan_id: str
    method: str
    tick: int
    outcome: Receipt
    arrive_by_lifetime_tick: int | None = None


def note_receipts(conn: sqlite3.Connection | None, did: str) -> tuple[VerifiedReceipt, ...]:
    if conn is None:
        return ()
    if not conn.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='activity_note_receipts'"
    ).fetchone():
        return ()
    # Only the trusted note writer creates this receipt in the same memory transaction.
    return tuple(
        VerifiedReceipt(
            f"note:{memory_id}",
            goal,
            revision,
            f"note:{goal}",
            METHOD_NOTE,
            tick,
            Receipt.VERIFIED_SUCCESS,
        )
        for memory_id, goal, revision, tick in conn.execute(
            "SELECT memory_id,goal_id,goal_revision,tick FROM activity_note_receipts WHERE did=? ORDER BY memory_id",
            (did,),
        )
    )


def collect(
    conn: sqlite3.Connection, goals: TelosManager, history: MethodHistory, did: str
) -> tuple[Candidate, ...]:
    completed = {g.id for g in goals.all_goals() if g.status == GoalStatus.COMPLETED}
    candidates = []
    for goal in goals.all_goals():
        if goal.status in (GoalStatus.COMPLETED, GoalStatus.ABANDONED):
            continue
        task = conn.execute(
            "SELECT task_id FROM goal_tasks WHERE goal_key=? AND status='pending' ORDER BY task_id LIMIT 1",
            (goal.id,),
        ).fetchone()
        # The exact local ledger row supports reviewing it, not performing its untrusted task text.
        raw = (Signal(f"ledger-task:{task[0]}", 10000, 1),) if task else ()
        signals = history.calibrated_signals(goal.id, METHOD_REVIEW, raw)
        identity = f"review:{goal.id}:task:{task[0]}" if task else f"review:{goal.id}"
        if conn.execute("SELECT EXISTS(SELECT 1 FROM activity_comparison_receipts WHERE did=? AND receipt_id=? AND method=?)", (did,f"{identity}:revision:{goal.revision}",METHOD_REVIEW)).fetchone()[0]:
            continue
        candidates.append(
            Candidate(
                identity,
                goal.id,
                int(goal.priority * 10000),
                10000,
                signals,
                history.strategy_score(goal.id, METHOD_REVIEW, signals),
                0,
                goal.deadline_tick,
                (),
                Eligibility(
                    True,
                    goal.status == GoalStatus.ACTIVE
                    and all(dep in completed for dep in goal.dependencies),
                    True,
                    True,
                    True,
                ),
                history.strategy_input(METHOD_REVIEW, raw),
            )
        )
    return tuple(candidates)


def _initial() -> dict[str, Any]:
    return {
        "clock_scope": "",
        "tick": -1,
        "observations": 0,
        "slots": 0,
        "waiting": {},
        "watermarks": {},
        "counts": dict.fromkeys(CATEGORIES, 0),
        "latest": None,
    }


class ComparisonJournal:
    def __init__(self, conn: sqlite3.Connection, did: str) -> None:
        self.conn, self.did = conn, did
        conn.executescript(SCHEMA)

    def _load(self) -> dict[str, Any]:
        row = self.conn.execute(
            "SELECT state_json FROM activity_comparison_state WHERE did=?", (self.did,)
        ).fetchone()
        if not row:
            return _initial()
        value = json.loads(row[0])
        if not isinstance(value, dict) or set(value) != set(_initial()):
            raise ValueError("invalid comparison state")
        return value

    def _persist(self, state: dict[str, Any]) -> None:
        self.conn.execute(
            "INSERT INTO activity_comparison_state VALUES (?,?) ON CONFLICT(did) DO UPDATE SET state_json=excluded.state_json",
            (self.did, json.dumps(state, allow_nan=False)),
        )

    def reset_clock_if_regressed(self, scope: str, trusted_tick: int) -> None:
        """Only the authoritative clock follower calls this after an observed Grid restart."""
        self.conn.execute("BEGIN IMMEDIATE")
        try:
            state = self._load()
            if trusted_tick < state["watermarks"].get(scope, -1):
                state["watermarks"].pop(scope, None)
                self._persist(state)
            self.conn.commit()
        except BaseException:
            self.conn.rollback()
            raise

    def _history(self) -> MethodHistory:
        history = MethodHistory()
        for identity, goal, method, outcome in self.conn.execute(
            "SELECT receipt_id,goal_id,method,outcome FROM activity_comparison_receipts WHERE did=? ORDER BY rowid",
            (self.did,),
        ):
            history.observe_for_goal(identity, goal, method, Receipt(outcome))
        return history

    def _accept_receipts(
        self, state: dict[str, Any], receipts: tuple[VerifiedReceipt, ...]
    ) -> None:
        for r in receipts:
            if (
                not r.id
                or not r.goal_id.startswith("g-")
                or r.goal_revision < 1
                or r.tick < 0
                or not r.plan_id
                or not r.method
                or r.outcome not in (Receipt.VERIFIED_SUCCESS, Receipt.VERIFIED_FAILURE)
            ):
                continue
            # Receipt identity is immutable. A duplicate or conflict does not update either count or history.
            inserted = self.conn.execute(
                "INSERT OR IGNORE INTO activity_comparison_receipts VALUES (?,?,?,?,?,?,?,?)",
                (
                    self.did,
                    r.id,
                    r.goal_id,
                    r.goal_revision,
                    r.plan_id,
                    r.method,
                    r.tick,
                    r.outcome.value,
                ),
            ).rowcount
            self.conn.execute("DELETE FROM activity_selected_pending WHERE did=? AND plan_id=?",(self.did,r.plan_id))
            if inserted == 1:
                if r.method == "act_move" and r.arrive_by_lifetime_tick is not None:
                    self.conn.execute(
                        "INSERT INTO activity_movement_timing VALUES (?,?,?,?) "
                        "ON CONFLICT(did) DO UPDATE SET plan_id=excluded.plan_id, "
                        "arrive_by_lifetime_tick=excluded.arrive_by_lifetime_tick, "
                        "executed_lifetime_tick=excluded.executed_lifetime_tick "
                        "WHERE excluded.executed_lifetime_tick >= activity_movement_timing.executed_lifetime_tick",
                        (self.did, r.plan_id.removeprefix("movement:"), r.arrive_by_lifetime_tick, r.tick),
                    )
                state["slots"] += 1
                state["waiting"].pop(r.plan_id, None)

    def observe(
        self,
        scope: str,
        turn: Turn,
        goals: TelosManager,
        receipts: tuple[VerifiedReceipt, ...] = (),
        physics_view: dict[str, Any] | None = None,
        physics_revision: int | None = None,
        physics_endpoint: str | None = None,
        movement_views: dict[str,Any] | None = None,
        movement_revision: int | None = None,
        movement_endpoint: str | None = None,
    ) -> dict[str, Any]:
        """Only a trusted tick path calls this. A GET merely reads the last committed result."""
        if not scope:
            raise ValueError("missing clock scope")
        self.conn.execute("BEGIN IMMEDIATE")
        try:
            state = self._load()
            self._accept_receipts(state, receipts)
            fresh = turn.tick > state["watermarks"].get(scope, -1)
            if fresh:
                history = self._history()
                from dataclasses import replace

                turn = replace(turn, completed_discretionary_slots=state["slots"])
                candidates = collect(self.conn, goals, history, self.did)
                if physics_revision is not None:
                    from noesis_brain.activity_grid_candidates import plans,collect_candidate
                    for plan in plans(self.conn,self.did):
                        candidate=collect_candidate(self.conn,self.did,goals,plan,physics_view,history,physics_revision,physics_endpoint)
                        if candidate is not None:
                            candidates += (candidate,)
                movement_methods={}
                if movement_revision is not None:
                    from noesis_brain.activity_movement_candidates import plans as movement_plans,collect_candidate as movement_candidate
                    for movement_plan in movement_plans(self.conn,self.did):
                        candidate=movement_candidate(self.conn,self.did,goals,movement_plan,(movement_views or {}).get(movement_plan.grant["plan_id"]),history,movement_revision,movement_endpoint,turn.tick)
                        if candidate is not None:
                            candidates += (candidate,)
                            movement_methods[candidate.id]=movement_plan.grant["action"]
                pre = compare(turn, candidates)
                old = state["waiting"] if state["clock_scope"] == scope else {}
                waiting = {}
                for a in pre.assessments:
                    age = old.get(a.id, 0)
                    if isinstance(a.result, Components):
                        waiting[a.id] = min(age + 1, 2**63 - 1)
                    elif turn.paused or turn.foreground_busy or turn.mandatory_busy:
                        waiting[a.id] = age
                    else:
                        waiting[a.id] = 0
                candidates = tuple(
                    replace(c, eligible_wait=waiting.get(c.id, 0)) for c in candidates
                )
                compared = compare(turn, candidates)
                category = (
                    "paused"
                    if turn.paused
                    else "mandatory"
                    if turn.mandatory_busy
                    else "busy"
                    if turn.foreground_busy
                    else "eligible"
                    if compared.chosen
                    else "none"
                )
                state["counts"][category] += 1
                state["observations"] += 1
                state["watermarks"][scope] = turn.tick
                state.update(clock_scope=scope, tick=turn.tick, waiting=waiting)
                inputs = {c.id: c.strategy_input for c in candidates}
                assessed = []
                for a in compared.assessments:
                    if isinstance(a.result, Components):
                        row = {
                            "components": asdict(a.result),
                            "score": a.result.score,
                            "blocked": None,
                        }
                    else:
                        row = {"components": None, "score": None, "blocked": a.result.value}
                    method = "physics_check" if a.id.startswith("physics:") else movement_methods.get(a.id, METHOD_REVIEW)
                    info = inputs[a.id]
                    assessed.append(
                        {
                            "id": a.id,
                            "goal_id": a.goal_id,
                            "goal_revision": next((goal.revision for goal in goals.all_goals() if goal.id == a.goal_id),None),
                            "method": method,
                            "strategy": strategy(method),
                            "strategy_reliability": info.reliability if info else None,
                            "raw_signals": [{"value": info.raw.value, "precision": info.raw.precision}] if info else None,
                            "eligible_wait": a.eligible_wait,
                            **row,
                        }
                    )
                state["latest"] = {
                    "decision_basis": compared.decision_basis,
                    "chosen": compared.chosen,
                    "strongest_alternative": compared.strongest_alternative,
                    "reserved_turn": compared.reserved_turn,
                    "assessments": assessed,
                }
                if compared.decision_basis == "strategy_reliability":
                    self.conn.execute(
                        "INSERT INTO activity_arbitrations VALUES (?,?)",
                        (self.did, json.dumps(dict(state["latest"], tick=turn.tick), allow_nan=False)),
                    )
                    self.conn.execute(
                        "DELETE FROM activity_arbitrations WHERE did=? AND rowid NOT IN "
                        "(SELECT rowid FROM activity_arbitrations WHERE did=? ORDER BY rowid DESC LIMIT 2)",
                        (self.did, self.did),
                    )
            self._persist(state)
            self.conn.commit()
        except BaseException:
            self.conn.rollback()
            raise
        return self.snapshot()

    def selected(self, tick: int) -> str | None:
        state = self._load()
        latest = state["latest"]
        if state["tick"] != tick or not latest or not isinstance(latest["chosen"],str):
            return None
        chosen=latest["chosen"]
        return chosen if any(a["id"]==chosen and a["blocked"] is None for a in latest["assessments"]) else None

    # P-WEIGHTDISPATCH-01: preserve the exact selected key across ambiguous sends.
    def reserve_selected(self,tick:int,chosen:str) -> bool:
        self.conn.execute("BEGIN IMMEDIATE")
        try:
            if self.selected(tick)!=chosen:
                return False
            self.conn.execute("INSERT OR IGNORE INTO activity_selected_pending (did,plan_id) VALUES (?,?)",(self.did,chosen))
            if self.conn.execute("SELECT plan_id FROM activity_selected_pending WHERE did=?",(self.did,)).fetchone()!=(chosen,):
                return False
            self.conn.commit()
            return True
        finally:
            if self.conn.in_transaction:
                self.conn.rollback()

    def record_dispatch_receipt(self, receipt: VerifiedReceipt) -> None:
        self.conn.execute("BEGIN IMMEDIATE")
        try:
            state=self._load()
            self._accept_receipts(state,(receipt,))
            self._persist(state)
            self.conn.commit()
        finally:
            if self.conn.in_transaction:
                self.conn.rollback()

    def execute_local_review(self, tick: int, chosen: str, goals: TelosManager) -> bool:
        self.conn.execute("BEGIN IMMEDIATE")
        try:
            if self.selected(tick) != chosen:
                return False
            candidates=collect(self.conn,goals,self._history(),self.did)
            candidate=next((c for c in candidates if c.id==chosen),None)
            if candidate is None or compare(Turn(tick=tick),(candidate,)).chosen!=chosen:
                return False
            goal=next(g for g in goals.all_goals() if g.id==candidate.goal_id)
            state=self._load()
            if not any(a["id"]==chosen and a.get("goal_revision")==goal.revision for a in state["latest"]["assessments"]):
                return False
            before=state["slots"]
            self._accept_receipts(state,(VerifiedReceipt(f"{chosen}:revision:{goal.revision}",goal.id,goal.revision,chosen,METHOD_REVIEW,tick,Receipt.VERIFIED_SUCCESS),))
            self._persist(state)
            self.conn.commit()
            return bool(state["slots"]>before)
        finally:
            if self.conn.in_transaction:
                self.conn.rollback()

    def snapshot(self) -> dict[str, Any]:
        self.conn.execute("BEGIN")
        try:
            state = self._load()
            history = self._history()
            writing = self.conn.execute(
                "SELECT goal_id,outcome,count(*) FROM activity_comparison_receipts "
                "WHERE did=? AND method='local_writing' GROUP BY goal_id,outcome ORDER BY goal_id,outcome",
                (self.did,),
            ).fetchall()
            receipts = self.conn.execute(
                "SELECT goal_id,count(*) FROM activity_comparison_receipts WHERE did=? AND method<>'local_writing' GROUP BY goal_id ORDER BY goal_id",
                (self.did,),
            ).fetchall()
            timing = self.conn.execute(
                "SELECT plan_id,arrive_by_lifetime_tick,executed_lifetime_tick "
                "FROM activity_movement_timing WHERE did=?", (self.did,),
            ).fetchone()
            self.conn.commit()
        except BaseException:
            self.conn.rollback()
            raise
        return {
            "did": self.did,
            "comparison_only": True,
            "ranking_active": False,
            "tick": state["tick"],
            "observations": state["observations"],
            "completed_slots": state["slots"],
            "counts": state["counts"],
            "methods": {
                "local_writing": history.estimate("local_writing"),
                METHOD_REVIEW: history.estimate(METHOD_REVIEW),
                METHOD_NOTE: history.estimate(METHOD_NOTE),
                "physics_check": history.estimate("physics_check"),
                **{method:history.estimate(method) for method in ("act_move","parcel_join","parcel_leave")},
            },
            "strategies": history.strategies(),
            "associations": history.associations(),
            "network": history.network(),
            "writing_outcomes": [{"goal_id": g, "outcome": o, "count": n} for g, o, n in writing],
            "confirmed_completions": [{"goal_id": g, "count": n} for g, n in receipts],
            "latest": state["latest"],
            "latest_movement_timing": None if timing is None else {
                "plan_id": timing[0], "arrive_by_lifetime_tick": timing[1],
                "executed_lifetime_tick": timing[2], "missed": timing[2] > timing[1],
            },
            "recent_arbitrations": [json.loads(row[0]) for row in self.conn.execute(
                "SELECT decision_json FROM activity_arbitrations WHERE did=? ORDER BY rowid", (self.did,)
            )],
            "grid_candidates_available": any(a.get("method") in ("physics_check","act_move","parcel_join","parcel_leave") and a.get("blocked") is None for a in (state["latest"] or {}).get("assessments",[])),
        }

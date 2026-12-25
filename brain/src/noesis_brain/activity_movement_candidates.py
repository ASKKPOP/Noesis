"""P-MOVPLAN-01/02: exact scoped shadow route and parcel movement candidates."""

from __future__ import annotations
from dataclasses import dataclass
from importlib.resources import files
import hashlib
import json
import math
import re
import sqlite3
import struct
from typing import Any, cast
from noesis_brain.activity_grid_candidates import Json, uint, number, uuid, sha, task_current
from noesis_brain.activity_weighting import (
    Candidate,
    Eligibility,
    MethodHistory,
    Receipt,
    Resource,
    Signal,
)
from noesis_brain.governance.configured_duties import civic_did, fields, strict_json, versioned
from noesis_brain.telos.manager import TelosManager
from noesis_brain.telos.types import GoalStatus
from noesis_brain.tools.grid_catalog import PlannerGrant, relay_request
from noesis_brain.tools.stage0_dispatch import Request

ACTIONS = ("act_move", "parcel_join", "parcel_leave")
SCHEMA = """CREATE TABLE IF NOT EXISTS activity_movement_plans (did TEXT,plan_id TEXT,action TEXT,goal_id TEXT,goal_revision INTEGER,task_id INTEGER,grid TEXT,civic TEXT,endpoint TEXT,grant_json TEXT,issued_tick INTEGER,clock_origin INTEGER,travel_ticks INTEGER,active INTEGER NOT NULL,checked INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(did,plan_id));"""


def target_valid(action: Any, target: Any) -> bool:
    return (
        action in ACTIONS
        and isinstance(target, str)
        and re.fullmatch(
            r"[a-z0-9_-]{1,128}" if action == "act_move" else r"[a-z0-9_-]+:[a-z0-9_]+:\d{4}",
            target,
        )
        is not None
    )


def projection_hash(p: Json) -> str:
    cost = struct.pack(">d", float(p["travel_cost_ticks"]) if p["travel_cost_ticks"] else 0.0).hex()
    canonical = [
        p["action"],
        p["target"],
        p["origin_region"],
        p["hidden"],
        p["eligible"],
        p["permission"],
        p["structure_visibility"],
        p["present"],
        cost,
        p["travel_budget_ticks"],
        p["cost_wei"],
    ]
    return hashlib.sha256(json.dumps(canonical, separators=(",", ":")).encode()).hexdigest()


def projection_valid(p: Any) -> bool:
    if (
        not fields(
            p,
            "action target origin_region hidden eligible permission structure_visibility present travel_cost_ticks travel_budget_ticks cost_wei",
        )
        or not target_valid(p["action"], p["target"])
        or type(p["hidden"]) is not bool
        or type(p["eligible"]) is not bool
        or type(p["present"]) is not bool
        or not number(p["travel_cost_ticks"])
        or p["travel_cost_ticks"] < 0
        or not uint(p["travel_budget_ticks"])
        or p["travel_budget_ticks"] != math.ceil(p["travel_cost_ticks"])
        or p["cost_wei"] != "0"
    ):
        return False
    if p["action"] == "act_move":
        return (
            target_valid("act_move", p["origin_region"])
            and p["permission"] == "public_region"
            and p["structure_visibility"] is None
            and not p["present"]
            and (not p["eligible"] or p["origin_region"] != p["target"])
        )
    if (
        p["origin_region"] is not None
        or p["travel_cost_ticks"] != 0
        or p["travel_budget_ticks"] != 0
        or p["structure_visibility"] not in ("open", "private", None)
    ):
        return False
    if p["action"] == "parcel_join":
        return p["permission"] in ("owner", "open", "allowlist", "none") and (
            not p["eligible"]
            or (
                not p["present"]
                and p["permission"] != "none"
                and p["structure_visibility"] is not None
            )
        )
    return p["permission"] == ("present" if p["present"] else "none") and (
        not p["eligible"] or p["present"]
    )


def scope(v: Any, grid: str, civic: str) -> Json | None:
    if (
        not civic_did(civic)
        or civic.lower().startswith("did:civic:noesis:human:")
        or not fields(
            v,
            "movement_cas_version grid_name civic_did lifetime_tick clock_tick projection projection_sha256",
        )
        or not versioned(v["movement_cas_version"])
        or v["grid_name"] != grid
        or v["civic_did"] != civic
        or not uint(v["lifetime_tick"])
        or not uint(v["clock_tick"])
        or v["clock_tick"] > v["lifetime_tick"]
        or not projection_valid(v["projection"])
        or not sha(v["projection_sha256"])
        or v["projection_sha256"] != projection_hash(v["projection"])
    ):
        return None
    return cast(Json, v)


def valid_grant(g: Any) -> bool:
    timed = isinstance(g, dict) and "arrive_by_lifetime_tick" in g
    return (
        fields(
            g,
            "did policy_revision goal_id goal_revision task_id plan_id action target expected_projection_sha256 move_budget travel_tick_budget relevance visibility_consent"
            + (" arrive_by_lifetime_tick" if timed else ""),
        )
        and isinstance(g["did"], str)
        and bool(g["did"])
        and isinstance(g["goal_id"], str)
        and g["goal_id"].startswith("g-")
        and uint(g["policy_revision"])
        and uint(g["goal_revision"])
        and g["goal_revision"] > 0
        and uint(g["task_id"])
        and g["task_id"] > 0
        and uuid(g["plan_id"])
        and target_valid(g["action"], g["target"])
        and sha(g["expected_projection_sha256"])
        and uint(g["move_budget"])
        and uint(g["travel_tick_budget"])
        and uint(g["relevance"])
        and g["relevance"] <= 10000
        and g["visibility_consent"] is True
        and (not timed or (g["action"] == "act_move" and uint(g["arrive_by_lifetime_tick"])
                           and g["arrive_by_lifetime_tick"] > 0))
    )


def approved_projection(g: Json, clock_tick: int) -> bool:
    if not valid_grant(g) or not uint(clock_tick):
        return False
    reviewed = json.loads(
        files("noesis_brain.tools").joinpath("stage0_privacy.generated.json").read_text()
    )["tools"]
    tools = [tool for tool in reviewed if tool["name"] == g["action"]]
    if len(tools) != 1:
        return False
    inp = {"region": g["target"]} if g["action"] == "act_move" else {"id": g["target"]}
    try:
        return (
            PlannerGrant.from_approved(
                tools[0], Request.from_relay(relay_request(tools[0], inp, clock_tick))
            )
            is not None
        )
    except (ValueError, TypeError):
        return False


def exact_scope(g: Json, v: Json) -> bool:
    return (
        v["projection"]["eligible"] is True
        and v["projection"]["action"] == g["action"]
        and v["projection"]["target"] == g["target"]
        and v["projection_sha256"] == g["expected_projection_sha256"]
        and approved_projection(g, v["clock_tick"])
    )


@dataclass(frozen=True)
class Plan:
    grant: Json
    grid: str
    civic: str
    endpoint: str
    issued_tick: int
    clock_origin: int
    travel_ticks: int
    active: bool


def plans(c: sqlite3.Connection, did: str) -> list[Plan]:
    c.execute(SCHEMA)
    result = []
    for raw, grid, civic, endpoint, issued, origin, travel, active in c.execute(
        "SELECT grant_json,grid,civic,endpoint,issued_tick,clock_origin,travel_ticks,active FROM activity_movement_plans WHERE did=? ORDER BY checked,rowid",
        (did,),
    ):
        g = strict_json(raw)
        if (
            not valid_grant(g)
            or g["did"] != did
            or not civic_did(civic)
            or not uint(issued)
            or not uint(origin)
            or not uint(travel)
            or active not in (0, 1)
        ):
            raise ValueError("invalid movement plan")
        result.append(Plan(g, grid, civic, endpoint, issued, origin, travel, bool(active)))
    return result


def register(
    c: sqlite3.Connection,
    did: str,
    grid: str,
    civic: str,
    endpoint: str,
    goals: TelosManager,
    g: Json,
    view: Json,
) -> bool:
    if g["did"] != did or not exact_scope(g, view) or not task_current(c, goals, g):
        return False
    target = g.get("arrive_by_lifetime_tick")
    if target is not None:
        deadline = next(x.deadline_tick for x in goals.all_goals() if x.id == g["goal_id"])
        window = target - view["lifetime_tick"]
        if window < max(1, view["projection"]["travel_budget_ticks"]):
            return False
        if deadline is not None and window > deadline - view["clock_tick"]:
            return False
    c.execute(SCHEMA)
    with c:
        prior = next((p for p in plans(c, did) if p.grant["plan_id"] == g["plan_id"]), None)
        if prior and (
            prior.grid != grid
            or prior.civic != civic
            or prior.endpoint != endpoint
            or prior.clock_origin != view["lifetime_tick"] - view["clock_tick"]
            or {**prior.grant, "policy_revision": g["policy_revision"]} != g
        ):
            return False
        if any(
            p.active
            and p.grant["action"] != g["action"]
            and p.grant["goal_id"] == g["goal_id"]
            and p.grant["goal_revision"] == g["goal_revision"]
            and p.grant["task_id"] == g["task_id"]
            and (
                p.grant["move_budget"] != g["move_budget"]
                or p.grant["travel_tick_budget"] != g["travel_tick_budget"]
            )
            for p in plans(c, did)
        ):
            return False
        c.execute(
            "UPDATE activity_movement_plans SET active=0 WHERE did=? AND action=?",
            (did, g["action"]),
        )
        c.execute(
            "INSERT INTO activity_movement_plans (did,plan_id,action,goal_id,goal_revision,task_id,grid,civic,endpoint,grant_json,issued_tick,clock_origin,travel_ticks,active) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,1) ON CONFLICT(did,plan_id) DO UPDATE SET active=1,grant_json=excluded.grant_json",
            (
                did,
                g["plan_id"],
                g["action"],
                g["goal_id"],
                g["goal_revision"],
                g["task_id"],
                grid,
                civic,
                endpoint,
                json.dumps(g),
                view["lifetime_tick"],
                view["lifetime_tick"] - view["clock_tick"],
                view["projection"]["travel_budget_ticks"],
            ),
        )
    return True


def receipt_id(p: Plan) -> str:
    return f"movement:{p.grant['plan_id']}"


def unconfirmed(c: sqlite3.Connection, did: str) -> list[Plan]:
    return [
        p
        for p in plans(c, did)
        if c.execute(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='activity_comparison_receipts'"
        ).fetchone()
        is None
        or not c.execute(
            "SELECT 1 FROM activity_comparison_receipts WHERE did=? AND receipt_id=?",
            (did, receipt_id(p)),
        ).fetchone()
    ]


def exact_receipt(v: Any, p: Plan) -> tuple[int, Receipt] | None:
    if not fields(v, "receipt") or not valid_grant(p.grant):
        return None
    r = v["receipt"]
    g = p.grant
    failed = isinstance(r, dict) and r.get("status") == "failed"
    detail = "failure_reason" if failed else "audit_event_hash"
    if (
        not fields(
            r,
            "movement_cas_version grid_name civic_did operation_key action target projection_sha256 executed_lifetime_tick travel_budget_ticks cost_wei status " + detail,
        )
        or not versioned(r["movement_cas_version"])
        or r["grid_name"] != p.grid
        or r["civic_did"] != p.civic
        or r["operation_key"] != g["plan_id"]
        or r["action"] != g["action"]
        or r["target"] != g["target"]
        or r["projection_sha256"] != g["expected_projection_sha256"]
        or not uint(r["executed_lifetime_tick"])
        or r["executed_lifetime_tick"] < p.issued_tick
        or not uint(r["travel_budget_ticks"])
        or r["travel_budget_ticks"] != p.travel_ticks
        or r["cost_wei"] != "0"
    ):
        return None
    if failed:
        if g["action"] != "act_move" or r["failure_reason"] != "destination_full":
            return None
        return r["executed_lifetime_tick"], Receipt.VERIFIED_FAILURE
    if r["status"] != "completed" or not sha(r["audit_event_hash"]):
        return None
    # P-MDEAD-01. Only the Grid execution time establishes lateness.
    target = g.get("arrive_by_lifetime_tick")
    if target is not None:
        if target - p.issued_tick < max(1, p.travel_ticks):
            return None
        if r["executed_lifetime_tick"] > target:
            return r["executed_lifetime_tick"], Receipt.VERIFIED_FAILURE
    return r["executed_lifetime_tick"], Receipt.VERIFIED_SUCCESS


def collect_candidate(
    c: sqlite3.Connection,
    did: str,
    goals: TelosManager,
    p: Plan,
    view: Json | None,
    history: MethodHistory,
    revision: int,
    endpoint: str | None,
    current_tick: int,
) -> Candidate | None:
    g = p.grant
    if (
        not p.active
        or g["policy_revision"] != revision
        or not task_current(c, goals, g)
        or c.execute(
            "SELECT 1 FROM activity_comparison_receipts WHERE did=? AND receipt_id=?",
            (did, receipt_id(p)),
        ).fetchone()
    ):
        return None
    goal = next(x for x in goals.all_goals() if x.id == g["goal_id"])
    spent, ticks = c.execute(
        "SELECT count(*),COALESCE(sum(p.travel_ticks),0) FROM activity_comparison_receipts r JOIN activity_movement_plans p ON p.did=r.did AND r.receipt_id='movement:'||p.plan_id WHERE p.did=? AND p.goal_id=? AND p.goal_revision=? AND p.task_id=?",
        (did, g["goal_id"], g["goal_revision"], g["task_id"]),
    ).fetchone()
    actual = (
        view is not None
        and p.endpoint == endpoint
        and view["grid_name"] == p.grid
        and view["civic_did"] == p.civic
        and view["lifetime_tick"] >= p.issued_tick
        and view["lifetime_tick"] - view["clock_tick"] == p.clock_origin
        and exact_scope(g, view)
        and view["projection"]["travel_budget_ticks"] == p.travel_ticks
    )
    remaining_ticks = max(0, g["travel_tick_budget"] - ticks)
    if goal.deadline_tick is not None:
        observed_tick = max(current_tick, view["clock_tick"] if view else current_tick)
        remaining_ticks = min(remaining_ticks, max(0, goal.deadline_tick - observed_tick))
    completed = {x.id for x in goals.all_goals() if x.status == GoalStatus.COMPLETED}
    raw = (Signal(f"grid-movement:{g['expected_projection_sha256']}", 10000, 1),) if actual else ()
    signals = history.calibrated_signals(goal.id, g["action"], raw)
    return Candidate(
        receipt_id(p),
        goal.id,
        int(goal.priority * 10000),
        g["relevance"],
        signals,
        history.strategy_score(goal.id, g["action"], signals),
        0,
        goal.deadline_tick,
        (
            Resource(1, max(0, g["move_budget"] - spent)),
            Resource(p.travel_ticks, remaining_ticks),
        ),
        Eligibility(actual, all(d in completed for d in goal.dependencies), True, True, False),
        history.strategy_input(g["action"], raw),
    )

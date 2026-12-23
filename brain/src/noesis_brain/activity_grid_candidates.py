"""P-GRIDPLAN-01/02: owner-reviewed public physics candidates and exact Grid receipts.

The collector has no POST transport. A completed design check must have an actual
scoped Grid receipt, not matching prose, a local estimate or a flapping observation.
"""

from __future__ import annotations

from dataclasses import dataclass
import hashlib
import json
import math
import sqlite3
import struct
from typing import Any, cast
from importlib.resources import files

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
from noesis_brain.tools.grid_catalog import PlannerGrant
from noesis_brain.tools.stage0_dispatch import Request

Json = dict[str, Any]
METHOD = "physics_check"
SPEC_KEYS = (
    "mass_kg",
    "massIn_kg",
    "massOut_kg",
    "energyIn_J",
    "energyOut_J",
    "load_N",
    "yield_N",
    "dissipated_W",
    "radiated_W",
    "generation_W",
    "consumption_W",
    "altitude_km",
)
ENV_KEYS = (
    "gravity_ms2",
    "solar_constant_wm2",
    "orbital_ref_radius_km",
    "light_delay_ms",
    "min_stable_altitude_km",
)
LIMIT = 2**53 - 1
SCHEMA = """CREATE TABLE IF NOT EXISTS activity_physics_plans (did TEXT,plan_id TEXT,goal_id TEXT,goal_revision INTEGER,task_id INTEGER,grid TEXT,civic TEXT,endpoint TEXT,grant_json TEXT,issued_tick INTEGER,active INTEGER NOT NULL,checked INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(did,plan_id));"""


def uint(v: Any) -> bool:
    return type(v) is int and 0 <= v <= LIMIT


def number(v: Any) -> bool:
    return type(v) in (int, float) and abs(v) <= LIMIT and math.isfinite(v)


def uuid(v: Any) -> bool:
    from uuid import UUID

    try:
        return isinstance(v, str) and str(UUID(v, version=4)) == v
    except ValueError:
        return False


def sha(v: Any) -> bool:
    return isinstance(v, str) and len(v) == 64 and all(c in "0123456789abcdef" for c in v)


def hash_numbers(values: list[int | float], prefix: bytes = b"") -> str:
    return hashlib.sha256(
        prefix + b"".join(struct.pack(">d", float(v) if v else 0.0) for v in values)
    ).hexdigest()


def valid_spec(v: Any) -> bool:
    return fields(v, " ".join(SPEC_KEYS)) and all(number(v[k]) for k in SPEC_KEYS)


def spec_hash(v: Json) -> str:
    return hash_numbers([v[k] for k in SPEC_KEYS])


def environment_valid(v: Any) -> bool:
    if not fields(v, "environment environment_sha256") or not sha(v["environment_sha256"]):
        return False
    env = v["environment"]
    if (
        not fields(env, "name " + " ".join(ENV_KEYS))
        or env["name"] not in ("Earth-orbit", "Moon", "Mars")
        or not all(number(env[k]) and env[k] >= 0 for k in ENV_KEYS)
    ):
        return False
    return bool(
        hash_numbers([env[k] for k in ENV_KEYS], (env["name"] + "\0").encode())
        == v["environment_sha256"]
    )


def scope(v: Any, grid: str, civic: str) -> Json | None:
    if (
        not civic_did(civic)
        or civic.lower().startswith("did:civic:noesis:human:")
        or not fields(
            v,
            "comparison_cas_version grid_name civic_did lifetime_tick eligible environments count",
        )
        or not versioned(v["comparison_cas_version"])
        or v["grid_name"] != grid
        or v["civic_did"] != civic
        or not uint(v["lifetime_tick"])
        or type(v["eligible"]) is not bool
        or not isinstance(v["environments"], list)
        or type(v["count"]) is not int
        or not 1 <= v["count"] <= 3
        or v["count"] != len(v["environments"])
        or not all(environment_valid(e) for e in v["environments"])
        or len({e["environment"]["name"] for e in v["environments"]}) != v["count"]
    ):
        return None
    return cast(Json, v)


def valid_grant(g: Any) -> bool:
    return (
        fields(
            g,
            "did policy_revision goal_id goal_revision task_id plan_id env expected_environment_sha256 spec check_budget relevance public_spec",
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
        and g["env"] in ("Earth-orbit", "Moon", "Mars")
        and sha(g["expected_environment_sha256"])
        and valid_spec(g["spec"])
        and uint(g["check_budget"])
        and uint(g["relevance"])
        and g["relevance"] <= 10000
        and g["public_spec"] is True
    )


def reviewed_request(g: Json) -> Request:
    return Request.from_relay(
        ("POST", "/api/v1/physics/check", [], {"env": g["env"], "spec": g["spec"]})
    )


def approved_projection(g: Json) -> bool:
    if not valid_grant(g):
        return False
    reviewed = json.loads(
        files("noesis_brain.tools").joinpath("stage0_privacy.generated.json").read_text()
    )["tools"]
    tools = [tool for tool in reviewed if tool["name"] == METHOD]
    return len(tools) == 1 and PlannerGrant.from_approved(tools[0], reviewed_request(g)) is not None


def exact_environment(g: Json, view: Json) -> bool:
    return view["eligible"] is True and any(
        e["environment"]["name"] == g["env"]
        and e["environment_sha256"] == g["expected_environment_sha256"]
        for e in view["environments"]
    )


def task_current(conn: sqlite3.Connection, goals: TelosManager, g: Json) -> bool:
    goal = next((x for x in goals.all_goals() if x.id == g["goal_id"]), None)
    if goal is None or goal.revision != g["goal_revision"] or goal.status != GoalStatus.ACTIVE:
        return False
    return (
        conn.execute(
            "SELECT 1 FROM goal_tasks WHERE task_id=? AND goal_key=? AND status='pending'",
            (g["task_id"], g["goal_id"]),
        ).fetchone()
        is not None
    )


@dataclass(frozen=True)
class Plan:
    grant: Json
    grid: str
    civic: str
    endpoint: str
    issued_tick: int
    active: bool


def plans(conn: sqlite3.Connection, did: str) -> list[Plan]:
    conn.execute(SCHEMA)
    rows = []
    for raw, grid, civic, endpoint, issued, active in conn.execute(
        "SELECT grant_json,grid,civic,endpoint,issued_tick,active FROM activity_physics_plans WHERE did=? ORDER BY checked,rowid",
        (did,),
    ):
        g = strict_json(raw)
        if (
            not valid_grant(g)
            or g["did"] != did
            or not civic_did(civic)
            or not uint(issued)
            or active not in (0, 1)
        ):
            raise ValueError("invalid physics plan")
        rows.append(Plan(g, grid, civic, endpoint, issued, bool(active)))
    return rows


def register(
    conn: sqlite3.Connection,
    did: str,
    grid: str,
    civic: str,
    endpoint: str,
    goals: TelosManager,
    g: Json,
    view: Json,
) -> bool:
    if (
        not approved_projection(g)
        or g["did"] != did
        or not task_current(conn, goals, g)
        or not exact_environment(g, view)
    ):
        return False
    conn.execute(SCHEMA)
    with conn:
        existing = next((p for p in plans(conn, did) if p.grant["plan_id"] == g["plan_id"]), None)
        if existing and (
            existing.grid != grid
            or existing.civic != civic
            or existing.endpoint != endpoint
            or {**existing.grant, "policy_revision": g["policy_revision"]} != g
        ):
            return False
        conn.execute("UPDATE activity_physics_plans SET active=0 WHERE did=?", (did,))
        conn.execute(
            "INSERT INTO activity_physics_plans (did,plan_id,goal_id,goal_revision,task_id,grid,civic,endpoint,grant_json,issued_tick,active) VALUES (?,?,?,?,?,?,?,?,?,?,1) ON CONFLICT(did,plan_id) DO UPDATE SET active=1,grant_json=excluded.grant_json",
            (
                did,
                g["plan_id"],
                g["goal_id"],
                g["goal_revision"],
                g["task_id"],
                grid,
                civic,
                endpoint,
                json.dumps(g, allow_nan=False),
                view["lifetime_tick"],
            ),
        )
    return True


def exact_receipt(v: Any, p: Plan) -> tuple[int, Receipt] | None:
    if not fields(v, "receipt"):
        return None
    r = v["receipt"]
    g = p.grant
    if not approved_projection(g):
        return None
    if (
        not fields(
            r,
            "comparison_cas_version grid_name civic_did operation_key environment_sha256 spec_sha256 env checked_lifetime_tick ok violations",
        )
        or not versioned(r["comparison_cas_version"])
        or r["grid_name"] != p.grid
        or r["civic_did"] != p.civic
        or r["operation_key"] != g["plan_id"]
        or r["environment_sha256"] != g["expected_environment_sha256"]
        or r["spec_sha256"] != spec_hash(g["spec"])
        or r["env"] != g["env"]
        or not uint(r["checked_lifetime_tick"])
        or r["checked_lifetime_tick"] < p.issued_tick
        or type(r["ok"]) is not bool
        or not isinstance(r["violations"], list)
        or not all(
            k in ("dimensional", "mass", "energy", "structural", "thermal", "power", "orbital")
            for k in r["violations"]
        )
        or len(set(r["violations"])) != len(r["violations"])
        or r["ok"] != (not r["violations"])
    ):
        return None
    return r["checked_lifetime_tick"], Receipt.VERIFIED_SUCCESS if r[
        "ok"
    ] else Receipt.VERIFIED_FAILURE


def receipt_id(p: Plan) -> str:
    return f"physics:{p.grant['plan_id']}"


def unconfirmed(conn: sqlite3.Connection, did: str) -> list[Plan]:
    return [
        p
        for p in plans(conn, did)
        if not conn.execute(
            "SELECT 1 FROM activity_comparison_receipts WHERE did=? AND receipt_id=?",
            (did, receipt_id(p)),
        ).fetchone()
    ]


def collect_candidate(
    conn: sqlite3.Connection,
    did: str,
    goals: TelosManager,
    p: Plan,
    view: Json | None,
    history: MethodHistory,
    revision: int,
    endpoint: str | None,
) -> Candidate | None:
    g = p.grant
    if not p.active or g["policy_revision"] != revision or not task_current(conn, goals, g):
        return None
    if conn.execute(
        "SELECT 1 FROM activity_comparison_receipts WHERE did=? AND receipt_id=?",
        (did, receipt_id(p)),
    ).fetchone():
        return None
    goal = next(x for x in goals.all_goals() if x.id == g["goal_id"])
    spent = conn.execute(
        "SELECT count(*) FROM activity_comparison_receipts r JOIN activity_physics_plans p ON p.did=r.did AND r.receipt_id='physics:'||p.plan_id WHERE p.did=? AND p.goal_id=? AND p.goal_revision=? AND p.task_id=?",
        (did, g["goal_id"], g["goal_revision"], g["task_id"]),
    ).fetchone()[0]
    actual = (
        view is not None
        and p.endpoint == endpoint
        and view["grid_name"] == p.grid
        and view["civic_did"] == p.civic
        and exact_environment(g, view)
        and view["lifetime_tick"] >= p.issued_tick
    )
    completed = {x.id for x in goals.all_goals() if x.status == GoalStatus.COMPLETED}
    raw = (Signal(f"grid-env:{g['expected_environment_sha256']}", 10000, 1),) if actual else ()
    signals = history.calibrated_signals(goal.id, METHOD, raw)
    return Candidate(
        receipt_id(p),
        goal.id,
        int(goal.priority * 10000),
        g["relevance"],
        signals,
        history.strategy_score(goal.id, METHOD, signals),
        0,
        goal.deadline_tick,
        (Resource(1, max(0, g["check_budget"] - spent)),),
        Eligibility(
            actual and approved_projection(g),
            all(d in completed for d in goal.dependencies),
            True,
            True,
            True,
        ),
        history.strategy_input(METHOD, raw),
    )

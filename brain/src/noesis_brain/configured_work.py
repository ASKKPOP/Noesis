"""Independent Work Card authority, evidence and exact receipts (Class A).

P-PYWORK-01: current owner consent or an already accepted approved assignment,
scoped to the exact public card/version/role, alone authorizes a Work write.
P-PYWORK-02: deterministic clock Build/Test/Verify require fresh same-epoch
public evidence; Deploy records only an independently verified card's result.
P-PYWORK-03: only exact immutable own receipt and transition acknowledge a
reserved operation; conditional retry preserves the same key and body.
"""
from __future__ import annotations

import copy
import hashlib
import json
import os
import re
import uuid
from pathlib import Path
from typing import Any, cast

from noesis_brain.governance.configured_duties import civic_did, fields, strict_json, versioned

Json = dict[str, Any]
CHECK = "Record the observed Grid tick"
CLOCK = "/api/v1/grid/clock"
CLOCK_NOTE = "Read the Grid clock at its authenticated endpoint."
CLOCK_VERIFY = "Independently read the Grid clock at or beyond the recorded tick."
DEPLOY = {"where": "This Work Card, in its recorded build notes and test evidence.",
          "changed": "The completed plan and passing checks are recorded here, with independent verification."}
ROUTES = {"create": "", "answer": "answer", "define": "define", "plan": "plan",
          "plan_approve": "plan/approve", "build": "build", "test": "test",
          "verify": "verify", "deploy": "deploy", "notice": "notice"}
OPS = {"answer": "answer", "define": "define", "plan": "set_plan", "plan_approve": "approve_plan",
       "build": "complete_step", "test": "record_check", "verify": "verify", "deploy": "deploy", "notice": "announce"}
STAGES = {"answer": "goal", "define": "define", "plan": "plan", "plan_approve": "plan",
          "build": "build", "test": "test", "verify": "verify", "deploy": "deploy", "notice": "notice"}
AUTO = {"build", "test", "deploy"}
MANUAL = set(ROUTES) - AUTO
CARD_FIELDS = ("work_id grid stage version goal for_whom owner owner_kind builder answer for_what how which checks plan "
               "plan_approved results refusals last_refusal verified result notice created_tick updated_tick")


def integer(value: Any, low: int = 0) -> bool:
    return type(value) is int and low <= value <= 2**53 - 1


def key(value: Any) -> bool:
    try:
        return isinstance(value, str) and str(uuid.UUID(value)) == value and uuid.UUID(value).version == 4
    except ValueError:
        return False


def digest(value: Any) -> bool:
    return isinstance(value, str) and re.fullmatch(r"[0-9a-f]{64}", value) is not None


def text(value: Any, bound: int = 1000, empty: bool = False) -> bool:
    try:
        return isinstance(value, str) and value == value.strip() and (empty or bool(value)) and len(value.encode("utf-16-le")) <= 2 * bound
    except UnicodeError:
        return False


def texts(value: Any, low: int, high: int, bound: int) -> bool:
    return isinstance(value, list) and low <= len(value) <= high and all(text(item, bound) for item in value)


def same(a: Any, b: Any) -> bool:
    # Semantic object identity without bool/int coercion.
    return json.dumps(a, sort_keys=True, ensure_ascii=False, allow_nan=False) == json.dumps(b, sort_keys=True, ensure_ascii=False, allow_nan=False)


def card_hash(card: Json) -> str:
    # Grid stores the exact JSON.stringify text in MEDIUMTEXT. Work values
    # contain bounded integers and fixed object keys, preserving wire order.
    encoded = json.dumps(card, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()
    return hashlib.sha256(encoded).hexdigest()


def valid_public_fields(action: str, body: Any) -> bool:
    if action == "create":
        return fields(body, "goal for_whom builder") and text(body["goal"], 500) and text(body["for_whom"], 200) and civic_did(body["builder"])
    if action == "answer":
        return fields(body, "accept reason") and type(body["accept"]) is bool and text(body["reason"], empty=body["accept"])
    if action == "define":
        return (fields(body, "for_what how which checks") and text(body["for_what"]) and text(body["how"])
                and texts(body["which"], 0, 20, 120) and texts(body["checks"], 1, 20, 300))
    if action == "plan":
        return (fields(body, "steps") and isinstance(body["steps"], list) and 1 <= len(body["steps"]) <= 50
                and all(fields(s, "do by_tick") and text(s["do"]) and integer(s["by_tick"]) for s in body["steps"]))
    if action == "plan_approve":
        return fields(body, "")
    if action == "build":
        return fields(body, "step note") and integer(body["step"], 1) and text(body["note"])
    if action == "test":
        return fields(body, "check passed evidence") and integer(body["check"], 1) and type(body["passed"]) is bool and text(body["evidence"])
    if action == "verify":
        return fields(body, "confirm reason") and type(body["confirm"]) is bool and text(body["reason"])
    if action == "deploy":
        return fields(body, "where changed") and text(body["where"]) and text(body["changed"])
    if action == "notice":
        return fields(body, "goal_info guide presentation") and all(text(body[k], 4000) for k in body)
    return False


def valid_grant(grant: Any, *, automatic: bool = False) -> bool:
    if not fields(grant, "did revision operation_key action work_id version expected_work_sha256 public_fields"):
        return False
    action = grant["action"]
    if (not isinstance(action, str) or action not in (AUTO if automatic else MANUAL)
            or not isinstance(grant["did"], str) or not integer(grant["revision"]) or not key(grant["operation_key"])):
        return False
    if action == "create":
        if any(grant[k] is not None for k in ("work_id", "version", "expected_work_sha256")):
            return False
    elif not (key(grant["work_id"]) and integer(grant["version"], 1) and digest(grant["expected_work_sha256"])):
        return False
    return valid_public_fields(action, grant["public_fields"])


def _review(value: Any) -> bool:
    return fields(value, "by reason tick") and civic_did(value["by"]) and text(value["reason"]) and integer(value["tick"])


def _step(value: Any, n: int) -> bool:
    return (fields(value, "step do by_tick done done_tick note") and integer(value["step"], 1) and value["step"] == n
            and text(value["do"]) and integer(value["by_tick"]) and type(value["done"]) is bool
            and ((integer(value["done_tick"])) if value["done"] else value["done_tick"] is None)
            and text(value["note"], empty=True))


def _result(value: Any) -> bool:
    return (fields(value, "passed evidence tick") and type(value["passed"]) is bool
            and text(value["evidence"]) and integer(value["tick"]))


def valid_card(card: Any) -> bool:
    if not fields(card, CARD_FIELDS):
        return False
    if (not key(card["work_id"]) or not isinstance(card["grid"], str) or not card["grid"]
            or card["stage"] not in (*STAGES.values(), "done", "declined")
            or not integer(card["version"], 1) or not text(card["goal"], 500) or not text(card["for_whom"], 200)
            or not civic_did(card["owner"]) or not civic_did(card["builder"]) or card["owner_kind"] not in ("person", "nous")
            or not text(card["for_what"], empty=True) or not text(card["how"], empty=True)
            or not texts(card["which"], 0, 20, 120) or not texts(card["checks"], 0, 20, 300)
            or type(card["plan_approved"]) is not bool or not integer(card["refusals"])
            or not integer(card["created_tick"]) or not integer(card["updated_tick"])):
        return False
    answer = card["answer"]
    if answer is not None and not (fields(answer, "accepted reason tick") and type(answer["accepted"]) is bool
                                  and text(answer["reason"], empty=answer["accepted"]) and integer(answer["tick"])):
        return False
    plan = card["plan"]
    if not isinstance(plan, list) or len(plan) > 50 or not all(_step(s, i + 1) for i, s in enumerate(plan)):
        return False
    if any(not a["done"] and b["done"] for a, b in zip(plan, plan[1:], strict=False)):
        return False
    results = card["results"]
    if not isinstance(results, list) or len(results) != len(card["checks"]) or not all(r is None or _result(r) for r in results):
        return False
    if any(card[k] is not None and not _review(card[k]) for k in ("verified", "last_refusal")):
        return False
    result = card["result"]
    if result is not None and not (
            fields(result, "where changed built_by verified_by built_from tick") and text(result["where"])
            and text(result["changed"]) and civic_did(result["built_by"]) and civic_did(result["verified_by"])
            and texts(result["built_from"], 0, 20, 120) and integer(result["tick"])):
        return False
    notice = card["notice"]
    if notice is not None and not (fields(notice, "goal_info guide presentation by tick")
                                  and all(text(notice[k], 4000) for k in ("goal_info", "guide", "presentation"))
                                  and civic_did(notice["by"]) and integer(notice["tick"])):
        return False
    return True


def detail(value: Any, civic: str, grid: str, work_id: str) -> Json | None:
    basic = "work_cas_version civic_did kind lifetime_tick work work_sha256 may"
    if not (fields(value, basic) or fields(value, basic + " clock_binding clock_tick")):
        return None
    card = value["work"]
    if (not versioned(value["work_cas_version"]) or value["civic_did"] != civic or value["kind"] != "nous"
            or not civic_did(civic) or not integer(value["lifetime_tick"]) or not valid_card(card)
            or card["work_id"] != work_id or card["grid"] != grid or not digest(value["work_sha256"])
            or card_hash(card) != value["work_sha256"]
            or not isinstance(value["may"], list) or not all(isinstance(x, str) and x in OPS.values() for x in value["may"])
            or len(set(value["may"])) != len(value["may"])):
        return None
    owner, builder = card["owner"] == civic, card["builder"] == civic
    expected = []
    for action, stage in STAGES.items():
        if card["stage"] != stage:
            continue
        permitted = (owner or builder) if action in ("define", "plan") else owner if action == "plan_approve" else not builder if action == "verify" else builder
        if permitted:
            expected.append(OPS[action])
    if set(value["may"]) != set(expected):
        return None
    if "clock_binding" in value:
        binding = value["clock_binding"]
        if (not fields(binding, "epoch started_at lifetime_origin") or not all(integer(binding[k]) for k in binding)
                or not integer(binding["started_at"], 1) or not integer(value["clock_tick"]) or value["lifetime_tick"] - value["clock_tick"] != binding["lifetime_origin"]
                or clock_epoch(card) != binding["epoch"]):
            return None
    return cast(Json, value)


def list_cards(value: Any, civic: str, grid: str, role: str) -> list[Json] | None:
    if not (fields(value, "work_cas_version civic_did kind lifetime_tick works count") and versioned(value["work_cas_version"])
            and value["civic_did"] == civic and civic_did(civic) and value["kind"] == "nous" and integer(value["lifetime_tick"])
            and integer(value["count"]) and isinstance(value["works"], list) and value["count"] == len(value["works"])):
        return None
    cards = value["works"]
    seen = set()
    for c in cards:
        if (not valid_card(c) or c["grid"] != grid or c["work_id"] in seen
                or (role == "builder" and c["builder"] != civic) or (role == "owner" and c["owner"] != civic)
                or (role == "verify" and (c["builder"] == civic or c["stage"] != "verify"))):
            return None
        seen.add(c["work_id"])
    return cast(list[Json], cards)


def accepted(card: Json) -> bool:
    return card["owner"] == card["builder"] or (card["answer"] is not None and card["answer"]["accepted"] is True)


def approved(card: Json) -> bool:
    return (accepted(card) and card["plan_approved"] and bool(card["plan"]) and bool(card["checks"])
            and text(card["for_what"]) and text(card["how"]))


def all_passed(card: Json) -> bool:
    return (approved(card) and all(s["done"] for s in card["plan"]) and bool(card["results"])
            and all(r is not None and r["passed"] for r in card["results"]))


def independent(card: Json) -> bool:
    verifier = card["verified"]
    return (_review(verifier) and verifier["by"].lower() != card["builder"].lower())


def eligible(grant: Json, scoped: Json, civic: str) -> bool:
    action = grant["action"]
    card = scoped["work"]
    if (not valid_grant(grant, automatic=action in AUTO) or action == "create"
            or grant["work_id"] != card["work_id"] or grant["version"] != card["version"]
            or grant["expected_work_sha256"] != scoped["work_sha256"] or card["stage"] != STAGES[action]
            or OPS[action] not in scoped["may"]):
        return False
    owner, builder = card["owner"] == civic, card["builder"] == civic
    if action == "answer":
        return builder and not owner and card["answer"] is None
    if action == "define":
        return (owner or builder) and accepted(card)
    if action == "plan":
        return (owner or builder) and accepted(card) and bool(card["checks"]) and not card["plan_approved"] and text(card["for_what"]) and text(card["how"])
    if action == "plan_approve":
        return (owner and accepted(card) and bool(card["plan"]) and bool(card["checks"]) and not card["plan_approved"]
                and text(card["for_what"]) and text(card["how"]) and all(not s["done"] for s in card["plan"]))
    if action == "verify":
        return not builder and all_passed(card) and card["verified"] is None
    if action == "notice":
        result = card["result"]
        return (builder and all_passed(card) and independent(card) and result is not None and card["notice"] is None
                and result["built_by"] == civic and result["verified_by"] == card["verified"]["by"]
                and result["built_from"] == card["which"])
    if not builder or not approved(card) or card["result"] is not None or card["notice"] is not None:
        return False
    if action == "build":
        unfinished = next((s for s in card["plan"] if not s["done"]), None)
        return unfinished is not None and unfinished["step"] == grant["public_fields"]["step"]
    if action == "test":
        next_check = next((i + 1 for i, r in enumerate(card["results"]) if r is None), None)
        if next_check is None:
            next_check = next((i + 1 for i, r in enumerate(card["results"]) if not r["passed"]), None)
        return all(s["done"] for s in card["plan"]) and next_check == grant["public_fields"]["check"]
    return action == "deploy" and all_passed(card) and independent(card)


def clock_epoch(card: Json) -> int | None:
    m = re.fullmatch(r"Check the Grid clock \(epoch (0|[1-9][0-9]*), invitation ([0-9a-f]{24})\)", card["goal"])
    if not m:
        return None
    try:
        epoch = int(m.group(1))
    except ValueError:
        return None
    expected = hashlib.sha256(f"{card['grid']}\0{card['owner']}\0{epoch}".encode()).hexdigest()[:24]
    if not integer(epoch) or m.group(2) != expected:
        return None
    return epoch


def is_clock_card(card: Json) -> bool:
    goal = card["goal"]
    return isinstance(goal, str) and (goal == "Check the Grid clock" or goal.startswith("Check the Grid clock (epoch "))


def bound_clock(scoped: Json, observed: Any) -> bool:
    binding = scoped.get("clock_binding")
    if not isinstance(binding, dict) or not fields(binding, "epoch started_at lifetime_origin") or not all(integer(binding[k]) for k in binding) or not integer(binding["started_at"], 1):
        return False
    return (clock_epoch(scoped["work"]) == binding["epoch"] and isinstance(observed, dict)
            and integer(observed.get("tick")) and integer(observed.get("epoch")) and integer(observed.get("startedAt"), 1)
            and integer(scoped.get("clock_tick")) and integer(scoped.get("lifetime_tick"))
            and scoped["lifetime_tick"] - scoped["clock_tick"] == binding["lifetime_origin"]
            and observed["startedAt"] == binding["started_at"] and observed["epoch"] == binding["epoch"]
            and observed["tick"] >= scoped["clock_tick"])


def clock_body(action: str, scoped: Json, observed: Any) -> Json | None:
    """Fixed existing peer clock assignment only, bound to its actual Grid boot."""
    card = scoped["work"]
    if (not bound_clock(scoped, observed)
            or card["checks"] != [CHECK] or len(card["plan"]) != 1 or card["plan"][0]["do"] != CHECK
            or card["for_what"] != "Check that the simulated Grid clock is running."
            or card["how"] != "Read the Grid clock endpoint and record its observed tick."
            or card["which"] != [CLOCK] or not approved(card)):
        return None
    step = card["plan"][0]
    now = observed["tick"]
    if action == "build":
        if not step["done"] and card["updated_tick"] <= now <= step["by_tick"]:
            return {"step": 1, "note": CLOCK_NOTE}
        return None
    if not step["done"] or step["note"] != CLOCK_NOTE or not integer(step["done_tick"]) or step["done_tick"] > step["by_tick"]:
        return None
    evidence = f"{CLOCK} reached at least tick {step['done_tick']}."
    if now < step["done_tick"]:
        return None
    if action == "test":
        if card["results"] == [None] or (card["results"][0] is not None and not card["results"][0]["passed"]):
            return {"check": 1, "passed": True, "evidence": evidence}
        return None
    if action in ("verify", "deploy"):
        result = card["results"][0]
        if result is None or not result["passed"] or now < result["tick"]:
            return None
        if result["evidence"] != evidence or result["tick"] < step["done_tick"]:
            return {"confirm": False, "reason": "Recorded evidence does not match the approved clock observation."} if action == "verify" else None
        return {"confirm": True, "reason": CLOCK_VERIFY} if action == "verify" else DEPLOY.copy()
    return None


def _public_reference_evidence(value: str) -> bool:
    note, sep, appendix = value.partition("\nJoined Grid references:\n")
    if not sep or not note.strip() or not appendix:
        return False
    pattern = r"(?:/api/v1/(?:grid/(?:clock|regions)|zoning/zones|physics/environments|eais/records|library/entries)|/api/v1/(?:grid/regions|library/entries)/[A-Za-z0-9_~.-]{1,120}) \(SHA-256 prefix [0-9a-f]{16}\)"
    return all(re.fullmatch(pattern, line) and not any("/" + part + " (" in line for part in (".", "..")) for line in appendix.splitlines())


def fixed_deploy(card: Json) -> Json | None:
    """Original fixed card-resident receipt path for a verified public Work."""
    if (not is_clock_card(card) and card["owner_kind"] == "person" and card["owner"] != card["builder"] and accepted(card)
            and all_passed(card) and independent(card)
            and all(_public_reference_evidence(s["note"]) for s in card["plan"])
            and all(_public_reference_evidence(r["evidence"]) for r in card["results"])):
        return DEPLOY.copy()
    return None


def request(grant: Json) -> Json:
    body = {"work_cas_version": 1, "operation_key": grant["operation_key"], **grant["public_fields"]}
    if grant["action"] != "create":
        body.update(version=grant["version"], expected_work_sha256=grant["expected_work_sha256"])
    return body


def resulting_card(grant: Json, before: Json | None, after: Json, civic: str, grid: str) -> Json | None:
    if not valid_card(after):
        return None
    action, b, now = grant["action"], grant["public_fields"], after["updated_tick"]
    if action == "create":
        return {"work_id": after["work_id"], "grid": grid, "stage": "define" if b["builder"] == civic else "goal", "version": 1,
                "goal": b["goal"], "for_whom": b["for_whom"], "owner": civic, "owner_kind": "nous", "builder": b["builder"],
                "answer": None, "for_what": "", "how": "", "which": [], "checks": [], "plan": [], "plan_approved": False,
                "results": [], "refusals": 0, "last_refusal": None, "verified": None, "result": None, "notice": None,
                "created_tick": now, "updated_tick": now}
    if before is None or not valid_card(before):
        return None
    if action in ("build", "test", "verify", "deploy") and clock_epoch(before) is not None and now < before["updated_tick"]:
        return None
    expected = copy.deepcopy(before)
    expected.update(version=before["version"] + 1, updated_tick=now)
    if action == "answer":
        expected.update(stage="define" if b["accept"] else "declined", answer={"accepted": b["accept"], "reason": b["reason"], "tick": now})
    elif action == "define":
        expected.update(**b, stage="plan", results=[None] * len(b["checks"]))
    elif action == "plan":
        expected.update(plan=[{"step": i + 1, **s, "done": False, "done_tick": None, "note": ""} for i, s in enumerate(b["steps"])], plan_approved=False)
    elif action == "plan_approve":
        expected.update(stage="build", plan_approved=True)
    elif action == "build":
        if clock_epoch(before) is not None and now > expected["plan"][b["step"] - 1]["by_tick"]:
            return None
        expected["plan"][b["step"] - 1].update(done=True, done_tick=now, note=b["note"])
        expected["stage"] = "test" if all(s["done"] for s in expected["plan"]) else "build"
    elif action == "test":
        expected["results"][b["check"] - 1] = {"passed": b["passed"], "evidence": b["evidence"], "tick": now}
        expected["stage"] = "verify" if all(r is not None and r["passed"] for r in expected["results"]) else "test"
    elif action == "verify":
        review = {"by": civic, "reason": b["reason"], "tick": now}
        if b["confirm"]:
            expected.update(stage="deploy", verified=review)
        else:
            expected.update(stage="test", results=[None] * len(before["results"]), refusals=before["refusals"] + 1, last_refusal=review)
    elif action == "deploy":
        expected.update(stage="notice", result={**b, "built_by": civic, "verified_by": before["verified"]["by"],
                                                 "built_from": before["which"], "tick": now})
    elif action == "notice":
        expected.update(stage="done", notice={**b, "by": civic, "tick": now})
    else:
        return None
    return expected


def exact_receipt(grant: Json, before: Json | None, civic: str, grid: str, envelope: Any, status: int | None = None) -> bool:
    try:
        if not fields(envelope, "work_cas_version civic_did receipt" + (" ok" if status is not None else "")):
            return False
        if not versioned(envelope["work_cas_version"]) or envelope["civic_did"] != civic:
            return False
        create = grant["action"] == "create"
        if status is not None and (envelope["ok"] is not True or status != (201 if create else 200)):
            return False
        r = envelope["receipt"]
        if not fields(r, "operation_key action work_id civic_did base_version base_work_sha256 request result_version result_work_sha256 work"):
            return False
        if (r["operation_key"] != grant["operation_key"] or r["action"] != "work_" + grant["action"]
                or r["civic_did"] != civic or not key(r["work_id"]) or (not create and r["work_id"] != grant["work_id"])
                or not same(r["base_version"], grant["version"]) or r["base_work_sha256"] != grant["expected_work_sha256"]
                or not same(r["request"], grant["public_fields"]) or not integer(r["result_version"], 1)
                or r["result_version"] != (1 if create else grant["version"] + 1) or not digest(r["result_work_sha256"])):
            return False
        work = r["work"]
        if (not valid_card(work) or work["work_id"] != r["work_id"] or work["version"] != r["result_version"]
                or card_hash(work) != r["result_work_sha256"]):
            return False
        return same(resulting_card(grant, before, work, civic, grid), work)
    except (ValueError, TypeError, KeyError, IndexError):
        return False


class WorkJournal:
    """One durable reviewed public operation. Never replace a pending uncertain write."""
    def __init__(self, path: Path | None) -> None:
        self.path = path

    def load(self) -> Json | None:
        if self.path is None or self.path.is_symlink():
            raise ValueError("work journal unavailable")
        try:
            row = strict_json(self.path.read_bytes())
        except FileNotFoundError:
            return None
        if (not fields(row, "grant automatic phase civic grid before") or type(row["automatic"]) is not bool
                or not valid_grant(row["grant"], automatic=row["automatic"]) or not civic_did(row["civic"])
                or not isinstance(row["grid"], str) or row["phase"] not in ("ready", "sent", "sent_hold", "done")):
            raise ValueError("invalid work journal")
        before = row["before"]
        grant = row["grant"]
        if row["phase"] != "ready" and grant["action"] != "create":
            if (not valid_card(before) or before["work_id"] != grant["work_id"] or before["version"] != grant["version"]
                    or before["grid"] != row["grid"] or card_hash(before) != grant["expected_work_sha256"]):
                raise ValueError("invalid work projection")
        elif before is not None:
            raise ValueError("unexpected work projection")
        return cast(Json, row)

    def write(self, row: Json) -> None:
        if self.path is None or self.path.is_symlink():
            raise ValueError("work journal unavailable")
        scratch = self.path.with_name(self.path.name + ".tmp")
        if scratch.is_symlink():
            raise ValueError("unsafe work journal")
        self.path.parent.mkdir(parents=True, exist_ok=True)
        fd = os.open(scratch, os.O_WRONLY | os.O_CREAT | os.O_TRUNC | getattr(os, "O_NOFOLLOW", 0), 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as out:
            os.fchmod(fd, 0o600)
            json.dump(row, out, allow_nan=False)
            out.flush()
            os.fsync(out.fileno())
        os.replace(scratch, self.path)
        fd = os.open(self.path.parent, os.O_RDONLY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)

    def authorize(self, grant: Json, civic: str, grid: str, *, automatic: bool = False) -> bool:
        if not valid_grant(grant, automatic=automatic) or not civic_did(civic):
            return False
        previous = self.load()
        if previous is not None and previous["phase"] != "done":
            if previous["phase"] != "ready" or previous["automatic"] or previous["civic"] != civic or previous["grid"] != grid:
                return False
            prior = previous["grant"]
            if prior["operation_key"] == grant["operation_key"] and not same({**prior, "revision": grant["revision"]}, grant):
                return False
        self.write({"grant": grant, "automatic": automatic, "phase": "ready", "civic": civic, "grid": grid, "before": None})
        return True

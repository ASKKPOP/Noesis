"""Record the Brain parity fixtures (Rust port step R0 — contract freeze, D-V3-42).

The Brain is being rewritten in Rust. Before any Rust exists, this records what the
Python Brain's DETERMINISTIC faculties compute, as language-neutral JSON under
``brain/parity/fixtures/``. A port is correct when it reproduces every case exactly:
same numbers (IEEE-754 doubles, shortest round-trip decimal form), same hashes.

    .venv/bin/python -m scripts.record_parity_fixtures          # rewrite the fixtures
    .venv/bin/pytest test/test_parity_fixtures.py               # replay them (CI)

Regenerating is a CONTRACT CHANGE: do it only when the Python behaviour changed on
purpose, and review the diff. Everything here is pure — no clock, no randomness, no I/O
except writing the files. Prompt rendering, the LLM loops themselves, the RPC surface and
P2P are NOT covered here
(see ``parity/README.md``).
"""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from noesis_brain.ananke import config as ananke_config
from noesis_brain.ananke import drives
from noesis_brain.ananke.types import DRIVE_NAMES, DriveLevel, DriveState
from noesis_brain.bios import config as bios_config
from noesis_brain.bios import needs
from noesis_brain.bios.types import NEED_NAMES, NeedState
from noesis_brain.chronos import types as chronos_types
from noesis_brain.chronos.subjective_time import (
    compute_multiplier,
    recency_score_by_tick,
    score_with_chronos,
)
from noesis_brain import state_hash
from noesis_brain.memory.retrieval import RetrievalScorer
from noesis_brain.memory.types import Memory, MemoryType
from noesis_brain.psyche import types as psyche_types
from noesis_brain.psyche.types import CommunicationStyle, PersonalityDimension, PersonalityProfile, Psyche
from noesis_brain.prompts import decision as decision_prompts
from noesis_brain.prompts import economic_decision as economic_prompts
from noesis_brain.prompts.economic_decision import parse_economic_decision
from noesis_brain.state_hash import _sha256_canonical
from noesis_brain.telos.hashing import compute_active_telos_hash
from noesis_brain.telos.types import Goal, GoalStatus, GoalType
from noesis_brain.thymos import tracker as thymos_tracker
from noesis_brain.thymos.tracker import ThymosTracker
from noesis_brain.thymos.types import Emotion
from types import SimpleNamespace

from scripts.parity_local import local_http_fixture, pyyaml_fixture, sqlite_fixture
from scripts.parity_chat import llm_wire_fixture, local_chat_fixture
from scripts.parity_grid_relay import grid_relay_fixture
from scripts.parity_enrollment import enrollment_fixture
from scripts.parity_pq_token import pq_token_fixture
from scripts.parity_pq_oath import pq_oath_fixture
from scripts.parity_hybrid_kem import hybrid_kem_fixture
from scripts.parity_grid_models import grid_models_fixture
from scripts.parity_grid_chat import grid_chat_fixture
from scripts.parity_float_repr import float_repr_fixture
from scripts.parity_ticks import ticks_quiet_fixture
from scripts.parity_grid_inbox import ticks_grid_inbox_fixture
from scripts.parity_grid_mind import ticks_grid_mind_fixture
from scripts.parity_grid_talk import ticks_grid_talk_fixture
from scripts.parity_grid_ticks import ticks_grid_body_fixture
from scripts.parity_work_logic import work_logic_fixture
from scripts.parity_grid_social import ticks_grid_social_fixture
from scripts.parity_grid_economic import economic_log_fixture, ticks_grid_economic_fixture
from scripts.parity_grid_property import ticks_grid_property_fixture
from scripts.parity_property_logic import property_logic_fixture
from scripts.parity_grid_tools import ticks_grid_tools_fixture
from scripts.parity_grid_reveal import ticks_grid_reveal_fixture
from scripts.parity_grid_work import ticks_grid_work_fixture
from scripts.stage0_open import stage0_open
from scripts.parity_clock import own_clock_fixture
from scripts.parity_wire_queue import wire_queue_fixture
from scripts.parity_hooks_wired import hooks_wired_fixture
from scripts.parity_mind import ticks_mind_fixture
from scripts.parity_tool_cycle import ticks_tools_fixture
from scripts.parity_tools import llm_tools_fixture
from scripts.parity_hooks import hooks_fixture

FIXTURE_DIR = Path(__file__).resolve().parent.parent / "parity" / "fixtures"
FIXTURE_VERSION = 1

TRAJECTORY_TICKS = 8000   # long enough for every drive and need to cross both thresholds
SAMPLE_EVERY = 400
LEVELS = (DriveLevel.LOW, DriveLevel.MED, DriveLevel.HIGH)


def _enum_keys(d: dict) -> dict[str, Any]:
    return {k.value: (v.value if hasattr(v, "value") else v) for k, v in d.items()}


# ── bios ────────────────────────────────────────────────────────────────────

def _bios_trajectory(start: NeedState) -> dict[str, Any]:
    state = start
    samples, crossings = [], []
    for tick in range(1, TRAJECTORY_TICKS + 1):
        state, crossed = needs.step(state, tick)
        for c in crossed:
            crossings.append({"tick": tick, "need": c.need.value, "level": c.level.value, "direction": c.direction.value})
        if tick % SAMPLE_EVERY == 0:
            samples.append({"tick": tick, "values": _enum_keys(state.values), "levels": _enum_keys(state.levels)})
    return {"samples": samples, "crossings": crossings, "terminal": needs.is_terminal(state)}


def bios_fixture() -> dict[str, Any]:
    initial = needs.initial_state()
    low = NeedState(values={n: 0.05 for n in NEED_NAMES}, levels={n: DriveLevel.LOW for n in NEED_NAMES})
    near_death = NeedState(values={n: 0.9995 for n in NEED_NAMES}, levels={n: DriveLevel.HIGH for n in NEED_NAMES})
    grid = [0.0, 0.3, 0.3099, 0.31, 0.3101, 0.33, 0.3499, 0.35, 0.3501, 0.5, 0.6399, 0.64, 0.6401, 0.66, 0.6799, 0.68, 0.6801, 1.0]
    return {
        "constants": {
            "need_order": [n.value for n in NEED_NAMES],
            "baselines": _enum_keys(bios_config.NEED_BASELINES),
            "rise_rates": _enum_keys(bios_config.NEED_RISE_RATES),
            "threshold_low": bios_config.THRESHOLD_LOW,
            "threshold_high": bios_config.THRESHOLD_HIGH,
            "hysteresis_band": bios_config.HYSTERESIS_BAND,
            "tau": bios_config.TAU,
            "decay_factor": bios_config.DECAY_FACTOR,
            "need_to_drive": _enum_keys(bios_config.NEED_TO_DRIVE),
        },
        "bucket": [
            {"value": v, "prev_level": lv.value, "level": needs.bucket(v, lv).value}
            for v in grid for lv in LEVELS
        ],
        "initial_state": {"values": _enum_keys(initial.values), "levels": _enum_keys(initial.levels)},
        "trajectories": [
            {"name": "from_initial_state", "start": {"values": _enum_keys(initial.values), "levels": _enum_keys(initial.levels)}, **_bios_trajectory(initial)},
            {"name": "from_below_baseline", "start": {"values": _enum_keys(low.values), "levels": _enum_keys(low.levels)}, **_bios_trajectory(low)},
            {"name": "to_starvation", "start": {"values": _enum_keys(near_death.values), "levels": _enum_keys(near_death.levels)}, **_bios_trajectory(near_death)},
        ],
    }


# ── ananke ──────────────────────────────────────────────────────────────────

def _ananke_trajectory(start: DriveState, seed: int) -> dict[str, Any]:
    state = start
    samples, crossings = [], []
    for tick in range(1, TRAJECTORY_TICKS + 1):
        state, crossed = drives.detect_crossing(drives.step(state, seed, tick))
        for c in crossed:
            crossings.append({"tick": tick, "drive": c.drive.value, "level": c.level.value, "direction": c.direction.value})
        if tick % SAMPLE_EVERY == 0:
            samples.append({"tick": tick, "values": _enum_keys(state.values), "levels": _enum_keys(state.levels)})
    return {"seed": seed, "samples": samples, "crossings": crossings}


def ananke_fixture() -> dict[str, Any]:
    initial = drives.initial_state()
    low = DriveState(values={d: 0.02 for d in DRIVE_NAMES}, levels={d: DriveLevel.LOW for d in DRIVE_NAMES})
    grid = [0.0, 0.2, 0.3099, 0.3101, 0.33, 0.3499, 0.3501, 0.4, 0.5, 0.6399, 0.6401, 0.66, 0.6799, 0.6801, 0.9, 1.0]
    return {
        "constants": {
            "drive_order": [d.value for d in DRIVE_NAMES],
            "baselines": _enum_keys(ananke_config.DRIVE_BASELINES),
            "rise_rates": _enum_keys(ananke_config.DRIVE_RISE_RATES),
            "threshold_low": ananke_config.THRESHOLD_LOW,
            "threshold_high": ananke_config.THRESHOLD_HIGH,
            "hysteresis_band": ananke_config.HYSTERESIS_BAND,
            "tau": ananke_config.TAU,
            "decay_factor": ananke_config.DECAY_FACTOR,
        },
        "bucket": [
            {"value": v, "prev_level": lv.value, "level": drives.bucket(v, lv).value}
            for v in grid for lv in LEVELS
        ],
        "initial_state": {"values": _enum_keys(initial.values), "levels": _enum_keys(initial.levels)},
        "trajectories": [
            {"name": "from_initial_state_seed_0", "start": {"values": _enum_keys(initial.values), "levels": _enum_keys(initial.levels)}, **_ananke_trajectory(initial, 0)},
            # The update is seed-independent today; a second seed pins that as part of the contract.
            {"name": "from_initial_state_seed_7", "start": {"values": _enum_keys(initial.values), "levels": _enum_keys(initial.levels)}, **_ananke_trajectory(initial, 7)},
            {"name": "from_below_baseline", "start": {"values": _enum_keys(low.values), "levels": _enum_keys(low.levels)}, **_ananke_trajectory(low, 0)},
        ],
    }


# ── chronos ─────────────────────────────────────────────────────────────────

def chronos_fixture() -> dict[str, Any]:
    def mem(tick: int) -> Memory:
        return Memory(memory_type=MemoryType.OBSERVATION, content="", tick=tick)

    recency_cases = [(0, 0, 0.99), (10, 10, 0.99), (0, 1, 0.99), (0, 100, 0.99), (40, 1000, 0.99), (0, 5000, 0.99), (500, 100, 0.99), (0, 250, 0.995), (0, 30, 0.9)]
    multipliers = [0.25, 0.7, 1.0, 1.7, 4.0]
    return {
        "constants": {
            "multiplier_min": chronos_types.SUBJECTIVE_MULT_MIN,
            "multiplier_max": chronos_types.SUBJECTIVE_MULT_MAX,
            "curiosity_boost": _enum_keys(chronos_types.CURIOSITY_BOOST),
            "boredom_penalty": _enum_keys(chronos_types.BOREDOM_PENALTY),
        },
        "compute_multiplier": [
            {"curiosity_level": c.value, "boredom_level": b.value, "multiplier": compute_multiplier(c, b)}
            for c in LEVELS for b in LEVELS
        ],
        "recency_score_by_tick": [
            {"memory_tick": mt, "current_tick": ct, "decay_rate": dr, "score": recency_score_by_tick(mem(mt), ct, dr)}
            for mt, ct, dr in recency_cases
        ],
        "score_with_chronos": [
            {"memory_tick": mt, "current_tick": ct, "decay_rate": dr, "multiplier": m, "score": score_with_chronos(mem(mt), ct, m, dr)}
            for mt, ct, dr in recency_cases[:6] for m in multipliers
        ],
    }


# ── telos + canonical hashing ───────────────────────────────────────────────

def hashing_fixture() -> dict[str, Any]:
    goal_sets: list[tuple[str, list[Goal]]] = [
        ("empty", []),
        ("one_active", [Goal("learn the market", GoalType("short_term"))]),
        ("mixed_statuses", [
            Goal("earn a living", GoalType("long_term"), priority=0.9, progress=0.25),
            Goal("finished thing", GoalType("short_term"), status=GoalStatus.COMPLETED, progress=1.0),
            Goal("given up", GoalType("short_term"), status=GoalStatus.ABANDONED),
            Goal("blocked for now", GoalType("medium_term"), status=GoalStatus.BLOCKED, priority=0.4),
            Goal("write lore", GoalType("medium_term"), priority=0.1, progress=0.3333333333333333),
        ]),
        ("non_ascii_and_order", [
            Goal("νόησις — know thyself", GoalType("long_term"), priority=1.0),
            Goal("서로 돕기", GoalType("short_term"), priority=0.0, progress=0.5),
            Goal('quote " and \\ backslash', GoalType("short_term")),
        ]),
        ("not_hashed_fields_ignored", [Goal("same goal", GoalType("short_term"), last_advanced_tick=991)]),
        ("not_hashed_fields_ignored_twin", [Goal("same goal", GoalType("short_term"), last_advanced_tick=3)]),
    ]
    canonical_inputs: list[tuple[str, Any]] = [
        ("empty_object", {}),
        ("key_order", {"b": 1, "a": 2, "c": {"z": True, "y": None}}),
        ("floats", {"half": 0.5, "third": 1 / 3, "tiny": 1e-07, "big": 1e21, "int_like": 2.0, "neg_zero": -0.0}),
        ("non_ascii_kept_raw", {"name": "Σοφία", "note": "한글 ✓", "quote": 'a"b\\c', "control": "tab\tnewline\n"}),
        ("nested_lists", {"values": ["b", "a", ["x", 1, 2.5]], "emotions": {"joy": 0.4, "anger": 0.0}}),
    ]
    return {
        "telos_goal_types": [g.value for g in GoalType],
        "telos_goal_statuses": [s.value for s in GoalStatus],
        "active_telos_hash": [
            {
                "name": name,
                "goals": [
                    {"description": g.description, "goal_type": g.goal_type.value, "status": g.status.value,
                     "priority": g.priority, "progress": g.progress, "last_advanced_tick": g.last_advanced_tick}
                    for g in goals
                ],
                "hash": compute_active_telos_hash(goals),
            }
            for name, goals in goal_sets
        ],
        # state_hash._sha256_canonical: sha256 over JSON with sorted keys, no whitespace,
        # non-ASCII emitted raw (UTF-8), floats in shortest round-trip form.
        "sha256_canonical": [
            {"name": name, "input": obj,
             "canonical_json": json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False),
             "hash": _sha256_canonical(obj)}
            for name, obj in canonical_inputs
        ],
    }


# ── thymos ──────────────────────────────────────────────────────────────────

def _thymos_run(intensity_setting: str, script: list[dict[str, Any]], triggers: dict[str, list[str]]) -> dict[str, Any]:
    t = ThymosTracker({"baseline_mood": "calm", "emotional_intensity": intensity_setting, "triggers": triggers})
    steps = []
    for op in script:
        out: dict[str, Any] = {"op": op}
        if op["do"] == "feel":
            t.feel(Emotion(op["emotion"]), op["intensity"], op.get("trigger", ""))
        elif op["do"] == "decay":
            for _ in range(op.get("times", 1)):
                t.decay()
        elif op["do"] == "apply_triggers":
            out["matched"] = [[e.value, trig] for e, trig in t.apply_triggers(op["text"], op.get("base_intensity", 0.4))]
        out["intensities"] = {e.value: s.intensity for e, s in t.mood.emotions.items()}
        out["dominant"] = t.mood.dominant_emotion().emotion.value
        out["mood"] = t.mood.current_mood()
        steps.append(out)
    return {"emotional_intensity": intensity_setting, "triggers": triggers, "steps": steps}


def thymos_fixture() -> dict[str, Any]:
    triggers = {"joy": ["trade", "friend"], "fear": ["police", "fine"], "curiosity": ["library"], "not_an_emotion": ["x"]}
    script = [
        {"do": "feel", "emotion": "joy", "intensity": 0.3, "trigger": "a good trade"},
        {"do": "feel", "emotion": "joy", "intensity": 0.45},
        {"do": "decay"},
        {"do": "feel", "emotion": "fear", "intensity": 0.9},
        {"do": "feel", "emotion": "fear", "intensity": 0.9},
        {"do": "decay", "times": 3},
        {"do": "apply_triggers", "text": "A Friend told me the POLICE issued a fine near the library."},
        {"do": "apply_triggers", "text": "nothing of note", "base_intensity": 0.7},
        {"do": "decay", "times": 30},
    ]
    return {
        "constants": {
            "emotion_order": [e.value for e in Emotion],
            "decay_rate": thymos_tracker.DECAY_RATE,
            "intensity_multiplier": dict(thymos_tracker.INTENSITY_MULTIPLIER),
        },
        "runs": [_thymos_run(setting, script, triggers) for setting in ("low", "medium", "high")],
    }


# ── tolerant parsing of model replies (D-MIND-04 / D-MIND-07) ───────────────

MODEL_REPLIES: list[tuple[str, str]] = [
    ("clean_work_task", '{"action": "work_task", "task_id": 3, "note": "start with the ledger"}'),
    ("fenced_json", 'Sure!\n```json\n{"action": "speak", "text": "hello there"}\n```\nHope that helps.'),
    ("prose_before_and_after", 'I think the best move is {"action": "rest"} for now.'),
    ("two_objects", '{"action": "rest"} and also {"action": "speak", "text": "hi"}'),
    ("two_objects_shared_action", '{"action": "none"} — or, thinking again: {"action": "none", "reason": "nothing due"}'),
    ("malformed_then_valid", '{action: rest} — sorry, I meant {"action": "rest"}'),
    ("nested_object", '{"action": "bid_rfp", "notice_id": "n-7", "price_wei": 1200, "artifact_spec": {"kind": "relay", "mass_kg": 4.5}, "reason": "I can build it"}'),
    ("braces_inside_string", '{"action": "speak", "text": "use {curly} braces } carefully"}'),
    ("unknown_action", '{"action": "fly_away"}'),
    ("missing_action", '{"task_id": 1}'),
    ("not_an_object", '["work_task"]'),
    ("no_json", "I would rather not say."),
    ("empty", ""),
    ("whitespace_only", "   \n\t"),
    ("truncated", '{"action": "work_task", "task_id": '),
    ("trailing_comma", '{"action": "rest",}'),
    ("single_quotes", "{'action': 'rest'}"),
    ("duplicate_keys", '{"action": "speak", "action": "rest"}'),
    ("unicode_text", '{"action": "speak", "text": "안녕 — νόησις ✓"}'),
    ("escaped_unicode", '{"action": "speak", "text": "caf\\u00e9"}'),
    ("pay_due", '{"action": "pay_due", "method": "labor", "reason": "dues are owed"}'),
    ("economic_none_with_extras", '{"action": "none", "mood": "calm", "price_wei": null}'),
    ("pay_iou", '{"action": "pay_iou", "iou_id": "iou:3", "reason": "I keep my word"}'),
    ("pay_iou_in_prose_without_id", 'Yes. {"action": "pay_iou"} I will pay what I owe.'),
    ("take_job", '{"action": "take_job", "notice_id": "n-job", "reason": "I can design that hall"}'),
    ("take_job_in_prose_without_id", 'Sure. {"action": "take_job"} I will build it.'),
    ("tasks_list", '{"tasks": ["survey the market", "  ", 7, "post a listing", "wait for a buyer", "settle", "celebrate"]}'),
    ("tasks_empty", '{"tasks": []}'),
    ("tasks_not_a_list", '{"tasks": "survey the market"}'),
    ("skill", '{"name": "Market Survey!! v2", "description": " Find what sells ", "instructions": " 1. look 2. count ", "triggers": ["market", " ", 3, "survey", "a", "b", "c", "d"]}'),
    ("skill_name_only_symbols", '{"name": "!!!", "instructions": "do it"}'),
    ("skill_missing_instructions", '{"name": "half_a_skill"}'),
    ("social_vote", '{"action": "vote", "proposal_id": "p-12", "choice": "yes"}'),
    ("social_message", 'ok -> {"action": "message_peer", "peer_did": "did:noesis:sophia", "text": "shall we trade?"}'),
    ("social_none", '{"action": "none"}'),
    ("number_forms", '{"action": "bid_rfp", "price_wei": 1e3, "notice_id": 12}'),
    ("nan_literal", '{"action": "bid_rfp", "price_wei": NaN}'),
    ("action_is_list", '{"action": ["rest"]}'),
    ("action_is_object", '{"action": {"name": "none"}}'),
]


def _plain(value: Any) -> Any:
    """Parser output as plain JSON. NaN / Infinity are not JSON, so they are written as tagged strings."""
    if isinstance(value, float) and value != value:
        return "<<NaN>>"
    if isinstance(value, float) and value in (float("inf"), float("-inf")):
        return "<<Infinity>>" if value > 0 else "<<-Infinity>>"
    if isinstance(value, dict):
        return {k: _plain(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_plain(v) for v in value]
    return value


def parsing_fixture() -> dict[str, Any]:
    parsers = {
        "parse_decision": decision_prompts.parse_decision,
        "parse_social_decision": decision_prompts.parse_social_decision,
        "parse_task_list": decision_prompts.parse_task_list,
        "parse_skill": decision_prompts.parse_skill,
        "parse_economic_decision": parse_economic_decision,
    }
    return {
        "vocabulary": {
            "decision_actions": sorted(decision_prompts._DECISION_ACTIONS),
            "social_actions": sorted(decision_prompts._SOCIAL_ACTIONS),
            "economic_actions": sorted(economic_prompts._VALID_ACTIONS),
            "economic_keys": list(economic_prompts._KEYS),
            "max_tasks": decision_prompts._MAX_TASKS,
        },
        # Every parser is run on every reply: what one accepts another must refuse.
        "cases": [
            {"name": name, "reply": reply, "parsed": {pname: _plain(fn(reply)) for pname, fn in parsers.items()}}
            for name, reply in MODEL_REPLIES
        ],
    }


# ── psyche ──────────────────────────────────────────────────────────────────

PSYCHES: list[tuple[str, dict[str, Any]]] = [
    ("defaults", {"name": "Sophia", "archetype": "philosopher", "personality": {}, "values": [], "communication_style": "thoughtful"}),
    ("mixed", {"name": "Hermes", "archetype": "merchant",
               "personality": {"openness": "high", "conscientiousness": "low", "extraversion": "high", "agreeableness": "medium", "resilience": "low", "ambition": "high"},
               "values": ["wealth", "honesty", "Zeal", "ἀρετή", "care for others"], "communication_style": "direct"}),
    ("unknown_level", {"name": "Odd", "archetype": "wanderer — 방랑자",
                       "personality": {"openness": "extreme", "ambition": "low"},
                       "values": ["b", "a", "B", "a"], "communication_style": "playful"}),
]


def _psyche(spec: dict[str, Any]) -> Psyche:
    return Psyche(name=spec["name"], archetype=spec["archetype"],
                  personality=PersonalityProfile.from_yaml(spec["personality"]),
                  values=list(spec["values"]), communication_style=CommunicationStyle(spec["communication_style"]))


def psyche_fixture() -> dict[str, Any]:
    return {
        "constants": {
            "dimension_order": [d.value for d in PersonalityDimension],
            "communication_styles": [s.value for s in CommunicationStyle],
            "level_map": dict(psyche_types.LEVEL_MAP),
            "level_descriptions": {k: dict(v) for k, v in psyche_types.LEVEL_DESCRIPTIONS.items()},
        },
        "cases": [
            {
                "name": name, "psyche": spec,
                "levels": {d.value: _psyche(spec).personality.get_level(d) for d in PersonalityDimension},
                "numeric": {d.value: _psyche(spec).personality.get_numeric(d) for d in PersonalityDimension},
                "describe_personality": _psyche(spec).describe_personality(),
                "describe_values": _psyche(spec).describe_values(),
            }
            for name, spec in PSYCHES
        ],
    }


# ── state hashes (the four component hashes the Grid composes) ──────────────

def _handler(psyche_spec: dict[str, Any], baseline_mood: str, emotions: dict[str, float],
             goals: list[dict[str, Any]], entries: list[dict[str, Any]] | None) -> SimpleNamespace:
    mood = SimpleNamespace(baseline_mood=baseline_mood,
                           emotions={Emotion(k): SimpleNamespace(intensity=v) for k, v in emotions.items()})
    telos = SimpleNamespace(active_goals=lambda: [SimpleNamespace(description=g["description"], priority=g["priority"]) for g in goals])
    memory = None
    if entries is not None:
        # recent() hands back newest-first; the fixture lists entries oldest-first.
        memory = SimpleNamespace(recent=lambda limit=1000: [SimpleNamespace(id=e["id"], content=e["content"]) for e in reversed(entries)])
    return SimpleNamespace(psyche=_psyche(psyche_spec), thymos=SimpleNamespace(mood=mood), telos=telos, memory=memory)


def state_hash_fixture() -> dict[str, Any]:
    calm = {e.value: 0.0 for e in Emotion}
    states: list[dict[str, Any]] = [
        {"name": "newborn", "psyche": PSYCHES[0][1], "baseline_mood": "neutral", "emotions": calm, "active_goals": [], "memory": None},
        {"name": "empty_memory", "psyche": PSYCHES[0][1], "baseline_mood": "neutral", "emotions": calm, "active_goals": [], "memory": []},
        {"name": "lived", "psyche": PSYCHES[1][1], "baseline_mood": "calm",
         "emotions": {"joy": 0.75, "sadness": 0.0, "anger": 0.1, "fear": 0.44999999999999996, "trust": 1.0, "curiosity": 0.3333333333333333},
         "active_goals": [{"description": "write lore", "priority": 0.1}, {"description": "earn a living", "priority": 0.9},
                          {"description": "Zeta last? no — capitals sort first", "priority": 0.5}, {"description": "서로 돕기", "priority": 1.0}],
         "memory": [{"id": 1, "content": "arrived in the residential ring"}, {"id": 2, "content": "met Σοφία — 안녕"},
                    {"id": None, "content": "unsaved observation"}, {"id": 0, "content": ""}, {"id": 9000000000, "content": 'quote " and \\ backslash\nnewline'}]},
        {"name": "unknown_psyche_level", "psyche": PSYCHES[2][1], "baseline_mood": "wistful — 그리움", "emotions": {**calm, "fear": 1e-07},
         "active_goals": [{"description": "same", "priority": 0.2}, {"description": "same", "priority": 0.7}], "memory": [{"id": None, "content": "only one"}]},
    ]
    out = []
    for s in states:
        h = _handler(s["psyche"], s["baseline_mood"], s["emotions"], s["active_goals"], s["memory"])
        out.append({**s, "hashes": state_hash.compute_pre_deletion_state_hash(h)})
    return {"hash_keys": ["psyche_hash", "thymos_hash", "telos_hash", "memory_stream_hash"], "states": out}


# ── memory retrieval scoring (tick-based Stanford score) ────────────────────

def retrieval_fixture() -> dict[str, Any]:
    from noesis_brain.rpc.handler import BrainHandler

    scorer = RetrievalScorer()
    mems = [
        {"content": "Traded grain with Hermes at the market", "importance": 7.0, "tick": 90},
        {"content": "Lesson: the market closes early; trade before noon", "importance": 8.0, "tick": 40},
        {"content": "Lesson: Hermes keeps his word", "importance": 6.5, "tick": 99},
        {"content": "the THE The the market market", "importance": 5.0, "tick": 100},
        {"content": "시장 에서 곡물 을 샀다 — ΣΟΦΊΑ was there", "importance": 12.0, "tick": 95},
        {"content": "tabs\tand\x1fseparators split too", "importance": -1.0, "tick": 100},
        {"content": "", "importance": 5.0, "tick": 0},
        {"content": "a later memory than now", "importance": 3.3, "tick": 250},
    ]
    queries = ["", "   ", "market", "the market trade", "MARKET hermes", "σοφία 시장", "separators and tabs split", "nothing matches here", "market market market"]

    def mem(m: dict[str, Any]) -> Memory:
        return Memory(memory_type=MemoryType.OBSERVATION, content=m["content"], importance=m["importance"], tick=m["tick"])

    scores = [
        {"memory": i, "query": q, "current_tick": ct, "multiplier": mult,
         "importance_score": scorer.importance_score(mem(m)), "relevance_score": scorer.relevance_score(mem(m), q),
         "score": scorer.score_with_chronos(mem(m), q, ct, mult)}
        for i, m in enumerate(mems) for q in queries for ct, mult in ((100, 1.0), (180, 4.0), (100, 0.25))
    ]
    # The handler's own top-k (newest-first pool, stable sort by score, optional prefix family).
    stub = SimpleNamespace(memory=SimpleNamespace(recent=lambda limit=50: [mem(m) for m in mems]), _retrieval_scorer=scorer)
    ranked = [
        {"query": q, "tick": tick, "k": k, "prefix": prefix, "contents": BrainHandler._ranked_memories(stub, q, tick, k, prefix)}
        for q, tick, k, prefix in [("market", 100, 8, None), ("market trade", 100, 2, None), ("", 100, 3, None),
                                   ("hermes word", 120, 8, "Lesson:"), ("nothing matches here", 100, 4, None), ("the", 100, 8, "zzz")]
    ]
    return {"decay_rate": 0.99, "memories": mems, "scores": scores, "ranked": ranked}


# ── prompt rendering (the user-turn prompts of the two timescales) ──────────

def prompts_fixture() -> dict[str, Any]:
    peers = ["did:noesis:sophia", "did:noesis:hermes"]
    proposals = [{"proposal_id": "p-12", "deadline_tick": 4200}, {"proposal_id": 7}, {"deadline_tick": None}]
    groups = [{"group_id": "g-1", "display_name": "Orbital Guild — 길드", "domain": "making"}, {"group_id": "g-2"}]
    due = {"due_id": "d-3", "amount_wei": "1500", "amount_credit": 4}
    rfps = [{"notice_id": "n-7", "function_type": "relay", "budget_wei": "90000"}, {"notice_id": 8, "budget_wei": 12.5}]
    debts = [
        {"iou_id": "iou:3", "counterparty_civic_did": "did:civic:noesis:hermes", "amount_wei": 50, "created_tick": 7},
        {"iou_id": "iou:11", "counterparty_civic_did": "did:civic:noesis:themis", "amount_wei": "1200"},
    ]
    calls: list[tuple[str, list[Any]]] = [
        ("build_planning_prompt", ["learn the market", "", None]),
        ("build_planning_prompt", ["earn a living — 생계", "[t90] traded grain\n[t99] met Hermes", ["trade before noon", "Hermes keeps his word"]]),
        ("build_planning_prompt", ["only reflections", "", []]),
        ("build_decision_prompt", ["learn the market", None, None]),
        ("build_decision_prompt", ["learn the market", "survey the stalls", ["never bid above budget"]]),
        ("build_decision_prompt", ["learn the market", "", []]),
        ("build_decision_prompt", ["learn the market", None, None, {"here": "a", "here_name": "Agora", "reachable": []}]),
        ("build_decision_prompt", ["learn the market", "survey the stalls", ["never bid above budget"],
                                   {"here": "a", "here_name": "광장", "reachable": [
                                       {"id": "g", "name": "Garden", "description": "é" * 130},
                                       {"id": "l", "name": "Library", "description": ""}]}]),
        ("build_decision_prompt", ["learn the market", None, None,
                                   {"here": "a", "here_name": "Agora", "reachable": [{"id": "g", "name": "Garden", "description": "Roses."}]}]),
        # The Grid's tools are usable (D-MIND-16): `use_grid` joins the options, before `rest`.
        ("build_decision_prompt", ["learn the market", None, None, None, True]),
        ("build_decision_prompt", ["learn the market", "survey the stalls", ["never bid above budget"],
                                   {"here": "a", "here_name": "Agora", "reachable": [{"id": "g", "name": "Garden", "description": "Roses."}]}, True]),
        ("build_skill_distill_prompt", ["earn a living", ["survey the market", "post a listing", "settle"]]),
        ("build_skill_distill_prompt", ["nothing done", []]),
        ("build_social_prompt", [[], [], [], None]),
        ("build_social_prompt", [peers, [], [], []]),
        ("build_social_prompt", [peers, ["market_survey", "haggling"], proposals, groups]),
        ("build_social_prompt", [[], ["unteachable_without_peers"], proposals[:1], None]),
        # as Stage 0 has them on a Grid: a ballot to cast, no speaking and no lore
        ("build_social_prompt", [[], [], proposals, [], False]),
        ("build_decision_prompt", ["learn the market", "survey the stalls", [], None, True, False]),
        ("build_decision_prompt", ["learn the market", None, None, None, False, False]),
        ("build_economic_decision_prompt", [{}, None, []]),
        ("build_economic_decision_prompt", [{"balance_wei": "250000"}, due, rfps]),
        ("build_economic_decision_prompt", [{"balance_wei": 0}, {}, rfps[:1]]),
        ("build_economic_decision_prompt", [{"balance_wei": None}, {"due_id": 5, "amount_wei": 10, "amount_credit": True}, []]),
        # A debt the Nous can pay: the debts are named and "pay_iou" joins the choices.
        ("build_economic_decision_prompt", [{"balance_wei": "80"}, None, [], debts[:1]]),
        ("build_economic_decision_prompt", [{"balance_wei": "250000"}, due, rfps, debts]),
        ("build_economic_decision_prompt", [{"balance_wei": 0}, {}, [], [{"iou_id": "iou:9", "amount_wei": None}, {"iou_id": 12, "amount_wei": True, "counterparty_civic_did": "did:civic:noesis:소피아"}]]),
        # No debt (an empty list, like no list at all): the prompt of before, word for word.
        ("build_economic_decision_prompt", [{"balance_wei": "5"}, None, rfps[:1], []]),
        # Build jobs it may take (P-ECON-08): named, and "take_job" joins the choices; none: as before.
        ("build_economic_decision_prompt", [{"balance_wei": "0"}, None, [], [], [{"notice_id": "n-job", "title": "Base hall 3", "budget_wei": "200"}]]),
        ("build_economic_decision_prompt", [{"balance_wei": "250000"}, due, rfps, debts, [{"notice_id": 7, "title": "Hall «ㄱ»", "budget_wei": None}, {"notice_id": "n-2"}]]),
        ("build_economic_decision_prompt", [{"balance_wei": "5"}, None, rfps[:1], [], []]),
    ]
    fns = {
        "build_planning_prompt": decision_prompts.build_planning_prompt,
        "build_decision_prompt": decision_prompts.build_decision_prompt,
        "build_skill_distill_prompt": decision_prompts.build_skill_distill_prompt,
        "build_social_prompt": decision_prompts.build_social_prompt,
        "build_economic_decision_prompt": economic_prompts.build_economic_decision_prompt,
    }
    return {"cases": [{"builder": name, "args": args, "prompt": fns[name](*args)} for name, args in calls],
            "places": [{"args": list(a), "places": decision_prompts.places_from(*a)} for a in _places_cases()]}


def _places_cases() -> list[tuple[Any, ...]]:
    """The roster and region feeds of ``ticks_grid_mind`` (the same shapes, a fixed DID)."""
    from scripts.parity_grid_mind import DECISIONS, REGIONS, ROSTER  # noqa: PLC0415

    did = "did:noesis:nous:kai"
    out = []
    for _, feeds in DECISIONS:
        def read(path: str, key: str, feeds: dict[str, Any] = feeds) -> list[Any]:
            status, text = feeds[path]
            try:
                data = json.loads(text.replace("{did}", did))
            except ValueError:
                return []
            return data[key] if 200 <= status < 300 and isinstance(data, dict) and isinstance(data.get(key), list) else []

        case = (did, read(ROSTER, "nous"), read(REGIONS, "regions"), read(REGIONS, "connections"))
        if case not in out:
            out.append(case)
    return out


# ── telos manager (goal handling) ───────────────────────────────────────────

def _goal_dump(g: Goal) -> dict[str, Any]:
    return {"description": g.description, "goal_type": g.goal_type.value, "status": g.status.value, "priority": g.priority,
            "progress": g.progress, "domain": g.domain.value, "last_advanced_tick": g.last_advanced_tick}


def _telos_run(start_yaml: dict[str, Any], script: list[dict[str, Any]]) -> dict[str, Any]:
    from noesis_brain.telos.manager import TelosManager
    from noesis_brain.telos.types import GoalDomain

    m = TelosManager.from_yaml(start_yaml)
    steps = []
    for op in [{"do": "start"}] + script:
        out: dict[str, Any] = {"op": op}
        if op["do"] == "add_goal":
            m.add_goal(op["description"], GoalType(op["goal_type"]), priority=op.get("priority", 0.5),
                       domain=GoalDomain(op.get("domain", "general")), tick=op.get("tick", 0))
        elif op["do"] == "seed_economic_goal":
            m.seed_economic_goal()
        elif op["do"] == "evolve":
            out["changed"] = m.evolve(op["current_tick"], **{k: op[k] for k in ("stale_ticks", "floor") if k in op})
        elif op["do"] == "advance":
            m.all_goals()[op["index"]].advance(op["amount"], op.get("tick"))
        elif op["do"] in ("abandon", "block", "unblock"):
            getattr(m.all_goals()[op["index"]], op["do"])()
        out["goals"] = [_goal_dump(g) for g in m.all_goals()]
        out["describe"] = m.describe()
        out["top_priority_3"] = [g.description for g in m.top_priority()]
        out["top_priority_1"] = [g.description for g in m.top_priority(1)]
        out["economic_goals"] = [g.description for g in m.economic_goals()]
        out["active_telos_hash"] = compute_active_telos_hash(m.all_goals())
        steps.append(out)
    return {"from_yaml": start_yaml, "steps": steps}


def telos_fixture() -> dict[str, Any]:
    from noesis_brain.telos import manager as telos_manager
    from noesis_brain.telos.types import GoalDomain

    script = [
        {"do": "seed_economic_goal"},
        {"do": "add_goal", "description": "write lore", "goal_type": "medium_term", "priority": 0.5, "tick": 120},
        {"do": "add_goal", "description": "tie with write lore", "goal_type": "medium_term", "priority": 0.5},
        {"do": "advance", "index": 0, "amount": 0.005, "tick": 130},
        {"do": "advance", "index": 1, "amount": 0.125},
        {"do": "evolve", "current_tick": 499},
        {"do": "evolve", "current_tick": 500},
        {"do": "evolve", "current_tick": 620},
        {"do": "evolve", "current_tick": 9000, "stale_ticks": 100, "floor": 0.3},
        {"do": "advance", "index": 0, "amount": 0.02},
        {"do": "advance", "index": 2, "amount": 0.994},
        {"do": "advance", "index": 2, "amount": 0.001},
        {"do": "advance", "index": 1, "amount": 0.9, "tick": 9100},
        {"do": "block", "index": 3},
        {"do": "abandon", "index": 4},
        {"do": "unblock", "index": 3},
        {"do": "unblock", "index": 4},
        {"do": "advance", "index": 5, "amount": 0.35},
    ]
    return {
        "constants": {"economic_goal_text": telos_manager.ECONOMIC_GOAL_TEXT, "economic_goal_priority": telos_manager._ECONOMIC_GOAL_PRIORITY,
                      "goal_domains": [d.value for d in GoalDomain]},
        "runs": [
            _telos_run({}, [{"do": "evolve", "current_tick": 5000}, {"do": "seed_economic_goal"}]),
            _telos_run({"short_term": ["learn the market", "meet a neighbour — 이웃"], "medium_term": ["build a workshop"],
                        "long_term": ["become a sage", "leave something behind"], "ignored_key": ["x"]}, script),
            _telos_run({"short_term": [f"goal {i}" for i in range(16)]}, [{"do": "evolve", "current_tick": 500}]),
        ],
    }


# ── the system prompt ───────────────────────────────────────────────────────

def _system_prompt(spec: dict[str, Any]) -> str:
    from noesis_brain.lore.types import LoreEntry
    from noesis_brain.prompts.system import build_system_prompt
    from noesis_brain.skills.types import Skill
    from noesis_brain.telos.manager import TelosManager
    from noesis_brain.telos.types import GoalDomain
    from noesis_brain.thymos.types import MoodState

    mood = MoodState(baseline_mood=spec["mood"]["baseline_mood"])
    for name, value in spec["mood"]["intensities"].items():
        mood.emotions[Emotion(name)].intensity = value
    telos = TelosManager()
    for g in spec["goals"]:
        goal = telos.add_goal(g["description"], GoalType(g["goal_type"]), priority=g["priority"], domain=GoalDomain(g.get("domain", "general")))
        goal.progress = g.get("progress", 0.0)
        goal.status = GoalStatus(g.get("status", "active"))
    kw: dict[str, Any] = {}
    if spec.get("bios_levels") is not None:
        kw["bios_snapshot"] = NeedState(values={}, levels={n: DriveLevel(spec["bios_levels"][n.value]) for n in NEED_NAMES if n.value in spec["bios_levels"]})
    for key in ("epoch_since_spawn", "subjective_multiplier", "reflections", "ltm_memories", "my_places", "economic_state", "grids_in_reach", "world_state", "intent"):
        if key in spec:
            kw[key] = spec[key]
    if "skills" in spec:
        kw["skills"] = [Skill(name=s["name"], description="", instructions=s["instructions"]) for s in spec["skills"]]
    if "rules" in spec:
        kw["rules"] = [SimpleNamespace(content=r) for r in spec["rules"]]
    if "peer_voices" in spec:
        kw["peer_voices"] = [tuple(v) for v in spec["peer_voices"]]
    if "tom_context" in spec:
        kw["tom_context"] = [SimpleNamespace(target_did=c["target_did"], beliefs=[SimpleNamespace(**b) for b in c["beliefs"]]) for c in spec["tom_context"]]
    if "lore_entries" in spec:
        kw["lore_entries"] = [LoreEntry(content_hash="", contributor_did="", category_tag=e["category_tag"], title=e["title"], content=e["content"], received_tick=0) for e in spec["lore_entries"]]
    return build_system_prompt(_psyche(spec["psyche"]), mood, telos, **{k: spec[k] for k in ("grid_name", "location") if k in spec}, **kw)


def system_prompt_fixture() -> dict[str, Any]:
    calm = {e.value: 0.0 for e in Emotion}
    goals = [
        {"description": "learn the market", "goal_type": "short_term", "priority": 0.8},
        {"description": "half done", "goal_type": "short_term", "priority": 0.8, "progress": 0.5},
        {"description": "nearly nothing", "goal_type": "short_term", "priority": 0.9, "progress": 0.004},
        {"description": "tie rounds to even", "goal_type": "medium_term", "priority": 0.5, "progress": 0.125},
        {"description": "tie rounds to even too", "goal_type": "medium_term", "priority": 0.5, "progress": 0.135},
        {"description": "finished", "goal_type": "medium_term", "priority": 1.0, "progress": 1.0, "status": "completed"},
        {"description": "Earn a living through compute-labor — do useful work for other Nous.", "goal_type": "long_term", "priority": 0.4, "domain": "economic", "progress": 0.995},
    ]
    long_text = "word " * 23 + "    tail that gets cut — 끝"
    places = [
        {"parcel": "genesis:residential:0007"},
        {"parcel": "genesis:residential:0008", "structure_type": "home", "condition": "worn", "upkeep_due": 8},
        {"parcel": "genesis:business:0003", "structure_type": "shop", "structure_name": "Bazaar", "boundShop": True, "placeName": "bazaar",
         "roles": [{"role": "staff", "count": 2}, {"role": "guest"}, {"count": 3}, "junk", {"role": "", "count": 1}], "outstandingIou": 25, "upkeepDue": 0, "condition": ""},
        {"parcel": "genesis:manufacture:0005", "structure_type": "workshop", "held_blueprints": ["a1b2c3d4e5f6a7b8", "", None, "short", 1234567890123456], "can_build": True, "coBuild": 1, "teach_here": True},
        {"parcel": "harbor:0001", "structure_name": "named but no type", "place_name": "quay", "bound_shop": False, "outstanding_iou": 0.5},
        {"parcel": "", "structure_type": "ghost"}, "not a dict", {"structure_type": "no parcel"},
        {"parcel": "genesis:business:0004", "structure_type": "venue", "bound_shop": True, "roles": [], "held_blueprints": [], "can_build": False},
    ]
    world = {
        "parcels": [
            {"zone": "residential", "status": "owned", "structure": "home"},
            {"zone": "residential", "owner_civic_did_hash": "ab12"},
            {"zone": "residential"},
            {"zone": "government_quarter"},
            {"zone": "harbor", "zone_kind": "business", "zone_label": "Harbor Quarter", "structure": {"type": "shop"}},
            {"zone": "harbor", "zone_kind": "business", "zone_label": "Harbor Quarter"},
            {"zone": "old_town", "zone_kind": "weird"},
            {"zone_kind": "civic", "status": "free"},
            {"zone": "business", "zone_label": ""},
            {},
        ],
        "objects": [{"function_type": "relay"}, {"function_type": "habitat"}, {"function_type": "relay"}, {"function_type": ""}, {}, {"function_type": 7}],
    }
    cases: list[tuple[str, dict[str, Any]]] = [
        ("minimal_defaults", {"psyche": PSYCHES[0][1], "mood": {"baseline_mood": "neutral", "intensities": calm}, "goals": []}),
        ("message_reply_shape", {
            "psyche": PSYCHES[1][1], "mood": {"baseline_mood": "calm", "intensities": {**calm, "joy": 0.75, "fear": 0.3, "trust": 0.29999999999999993, "anger": 0.25, "curiosity": 0.95}},
            "goals": goals, "grid_name": "genesis", "location": "Market Floor", "bios_levels": {"energy": "high", "sustenance": "low"},
            "epoch_since_spawn": 4321, "subjective_multiplier": 1.7,
            "ltm_memories": ["h1", "h2", "h3", "h4", "h5", "h6"], "peer_voices": [["Sophia", "short and sweet"], ["Hermes", long_text], ["Third", "x" * 120], ["Fourth", "dropped"]],
            "tom_context": [
                {"target_did": "did:noesis:sophia", "beliefs": [{"dimension": "trust", "content": "keeps her word", "confidence": 0.9}, {"dimension": "goal", "content": "wants a library", "confidence": 0.7}]},
                {"target_did": "did:noesis:empty", "beliefs": []},
                {"target_did": "did:noesis:many", "beliefs": [{"dimension": "d", "content": f"belief {i}", "confidence": 0.71} for i in range(7)]},
                {"target_did": "did:noesis:fourth", "beliefs": [{"dimension": "d", "content": "never shown", "confidence": 1.0}]},
            ],
            "lore_entries": [{"category_tag": "historical", "title": "The First Law", "content": "It was passed at tick 12."}, {"category_tag": "cultural", "title": "인사", "content": "We greet at dawn."}],
            "world_state": world,
        }),
        ("economic_shape", {
            "psyche": PSYCHES[2][1], "mood": {"baseline_mood": "wary", "intensities": {**calm, "fear": 0.2}}, "goals": goals[:1], "grid_name": "Commerce", "location": "",
            "economic_state": {"balance_wei": "250000", "outstanding_due": {"due_id": "d-3", "amount_wei": "1500", "amount_credit": 4},
                               "open_rfps": [{"notice_id": "n-7", "function_type": "relay", "budget_wei": "90000"}, {"notice_id": 8}]},
            "grids_in_reach": [
                {"name": "Genesis", "polis": "Genesis Polis", "status": "live", "celestial_body": "Earth", "recommended": True},
                {"grid_id": "g-2", "status": "", "environment": {"name": "Mars"}},
                {"name": "", "grid_id": "", "environment": {}}, {"name": "Research", "polis": "Research Polis", "celestial_body": "", "environment": {"name": "Luna"}, "recommended": 0},
            ],
            "world_state": {"parcels": [], "objects": [{"function_type": "relay"}]},
        }),
        ("decision_shape", {
            "psyche": PSYCHES[1][1], "mood": {"baseline_mood": "calm", "intensities": {**calm, "joy": 0.19999999999999998, "sadness": 0.2}}, "goals": goals,
            "intent": "learn the market → survey the stalls",
            "skills": [{"name": "market_survey", "instructions": "1. look 2. count"}, {"name": "haggling", "instructions": "start low"}, {"name": "third", "instructions": "c"}, {"name": "fourth", "instructions": "dropped"}],
            "rules": [f"rule {i}" for i in range(12)], "reflections": ["r1", "r2", "r3", "r4"], "my_places": places,
        }),
        ("everything_empty_or_falsy", {
            "psyche": PSYCHES[0][1], "mood": {"baseline_mood": "", "intensities": {**calm, "joy": 0.1}}, "goals": goals[5:6], "bios_levels": {},
            "epoch_since_spawn": 0, "subjective_multiplier": 0.125, "skills": [], "rules": [], "reflections": [], "ltm_memories": [], "peer_voices": [],
            "tom_context": [{"target_did": "x", "beliefs": []}], "lore_entries": [], "my_places": [{"structure_type": "no parcel"}, 5],
            "economic_state": {"balance_wei": None, "outstanding_due": None, "open_rfps": []}, "grids_in_reach": [], "world_state": {"parcels": [], "objects": []}, "intent": "",
        }),
        ("economic_partial", {
            "psyche": PSYCHES[0][1], "mood": {"baseline_mood": "neutral", "intensities": calm}, "goals": [], "subjective_multiplier": 2.675,
            "economic_state": {"balance_wei": 0, "outstanding_due": {}},
            "world_state": {"parcels": [{"zone": "shopping", "structure": ""}, {"zone": "shopping", "status": "owned"}]},
        }),
        ("economic_due_only", {
            "psyche": PSYCHES[0][1], "mood": {"baseline_mood": "neutral", "intensities": calm}, "goals": [],
            "economic_state": {"outstanding_due": {"due_id": 1}, "open_rfps": None}, "subjective_multiplier": 4.0, "bios_levels": {"sustenance": "med"},
        }),
        ("economic_debts", {
            "psyche": PSYCHES[2][1], "mood": {"baseline_mood": "wary", "intensities": calm}, "goals": goals[:1], "grid_name": "Commerce",
            "economic_state": {"balance_wei": "80", "outstanding_due": {"due_id": "d-3", "amount_wei": "1500", "amount_credit": 4},
                               "open_rfps": [{"notice_id": "n-7", "function_type": "relay", "budget_wei": "90000"}],
                               "debts": [{"iou_id": "iou:3", "counterparty_civic_did": "did:civic:noesis:hermes", "amount_wei": 50, "created_tick": 7},
                                         {"iou_id": "iou:4", "counterparty_civic_did": "did:civic:noesis:테미스", "amount_wei": 500},
                                         {"iou_id": None, "amount_wei": True}, {"iou_id": 9, "counterparty_civic_did": "", "amount_wei": "12"}]},
        }),
        ("economic_debts_only", {
            "psyche": PSYCHES[0][1], "mood": {"baseline_mood": "neutral", "intensities": calm}, "goals": [],
            "economic_state": {"debts": [{"iou_id": "iou:1", "counterparty_civic_did": "did:civic:noesis:sophia", "amount_wei": 1}], "open_rfps": []},
        }),
        ("economic_debts_many", {
            "psyche": PSYCHES[0][1], "mood": {"baseline_mood": "neutral", "intensities": calm}, "goals": [],
            "economic_state": {"balance_wei": "9", "debts": [{"iou_id": f"iou:{n}", "counterparty_civic_did": "did:civic:noesis:hermes", "amount_wei": n} for n in range(1, 24)]},
        }),
        ("economic_debts_twenty", {
            "psyche": PSYCHES[0][1], "mood": {"baseline_mood": "neutral", "intensities": calm}, "goals": [],
            "economic_state": {"debts": [{"iou_id": f"iou:{n}", "amount_wei": 1} for n in range(1, 21)]},
        }),
        ("economic_debts_empty", {
            "psyche": PSYCHES[0][1], "mood": {"baseline_mood": "neutral", "intensities": calm}, "goals": [],
            "economic_state": {"balance_wei": "5", "debts": []},
        }),
    ]
    return {"cases": [{"name": name, "input": spec, "prompt": _system_prompt(spec)} for name, spec in cases]}


# ── spawn: a Nous built from its YAML config ────────────────────────────────

INLINE_NOUS_CONFIGS: list[tuple[str, str]] = [
    ("empty_document", "{}\n"),
    ("identity_only", "identity:\n  name: Solo\n"),
    ("opted_out_of_earning", "identity: {name: Monk, archetype: The Hermit}\ntelos:\n  earn_money: false\n  long_term: [\"sit still\"]\n"),
    ("yaml_1_1_scalars", "identity: {name: Ok, archetype: Sage}\npsyche:\n  values: [\"on\", 1e3]\ntelos:\n  earn_money: no\n"),
    ("unknown_style_and_levels", "identity:\n  name: \"Odd — 이상\"\n  archetype: 'Trickster'\npsyche:\n  personality: {openness: extreme, ambition: low, not_a_dimension: high}\n  values: [mischief]\n  communication_style: sarcastic\nthymos:\n  emotional_intensity: high\n  triggers:\n    fear: [\"being ignored\"]\ntelos:\n  short_term:\n    - \"make someone laugh\"\n"),
]


def _spawn(data: dict[str, Any]) -> dict[str, Any]:
    """What ``__main__`` builds from a config (psyche, thymos, telos) — the same calls, in the same order."""
    from noesis_brain.psyche.loader import load_psyche
    from noesis_brain.telos.manager import TelosManager

    psyche = load_psyche(data=data)
    thymos = ThymosTracker(config=data.get("thymos", {}))
    telos_config = data.get("telos", {})
    telos = TelosManager()
    for desc in telos_config.get("short_term", []):
        telos.add_goal(desc, GoalType.SHORT_TERM, priority=0.8)
    for desc in telos_config.get("medium_term", []):
        telos.add_goal(desc, GoalType.MEDIUM_TERM, priority=0.5)
    for desc in telos_config.get("long_term", []):
        telos.add_goal(desc, GoalType.LONG_TERM, priority=0.3)
    if telos_config.get("earn_money", True):
        telos.seed_economic_goal()
    from noesis_brain.prompts.system import build_system_prompt

    return {
        "psyche": {"name": psyche.name, "archetype": psyche.archetype, "birth_date": psyche.birth_date,
                   "personality": {d.value: psyche.personality.get_level(d) for d in PersonalityDimension},
                   "values": list(psyche.values), "communication_style": psyche.communication_style.value},
        "thymos": {"baseline_mood": thymos.mood.baseline_mood, "emotional_intensity": thymos.mood.emotional_intensity,
                   "multiplier": thymos._multiplier, "triggers": thymos._triggers},
        "goals": [_goal_dump(g) for g in telos.all_goals()],
        "system_prompt": build_system_prompt(psyche, thymos.mood, telos),
    }


def spawn_fixture() -> dict[str, Any]:
    import yaml

    nous_dir = Path(__file__).resolve().parent.parent / "data" / "nous"
    sources = [(p.name, p.read_text(encoding="utf-8")) for p in sorted(nous_dir.glob("*.yaml"))] + INLINE_NOUS_CONFIGS
    return {"configs": [{"name": name, "yaml": text, **_spawn(yaml.safe_load(text) or {})} for name, text in sources]}


# ── body: the per-tick needs + drives runtime, in the handler's order ───────

def _body_run(linked: bool, ticks: int) -> dict[str, Any]:
    from noesis_brain.ananke.runtime import AnankeRuntime
    from noesis_brain.bios.runtime import BiosRuntime

    ananke = AnankeRuntime(seed=0)
    bios = BiosRuntime(seed=0, birth_tick=0, ananke=ananke if linked else None)
    drive_crossings, need_crossings, samples, death_tick = [], [], [], None
    for tick in range(1, ticks + 1):
        ananke.on_tick(tick)   # the handler steps drives first …
        for c in ananke.drain_crossings():
            drive_crossings.append({"tick": tick, "drive": c.drive.value, "level": c.level.value, "direction": c.direction.value})
        bios.on_tick(tick)     # … then needs (which may lift a drive's bucket when linked)
        for c in bios.drain_crossings():
            need_crossings.append({"tick": tick, "need": c.need.value, "level": c.level.value, "direction": c.direction.value})
        if bios.drain_death() and death_tick is None:
            death_tick = tick
        if tick % SAMPLE_EVERY == 0 or tick in (1, 167, 168, 169, 500, 501, 502):
            samples.append({"tick": tick, "drive_values": _enum_keys(ananke.state.values), "drive_levels": _enum_keys(ananke.state.levels),
                            "need_values": _enum_keys(bios.state.values), "need_levels": _enum_keys(bios.state.levels),
                            "epoch_since_spawn": bios.epoch_since_spawn(tick)})
    return {"needs_lift_drives": linked, "ticks": ticks, "drive_crossings": drive_crossings, "need_crossings": need_crossings,
            "first_death_tick": death_tick, "samples": samples}


def body_fixture() -> dict[str, Any]:
    # The live handler builds the needs runtime WITHOUT the link to drives (needs_lift_drives
    # false); the runtime also supports the linked form. Both are frozen here.
    return {"runs": [_body_run(False, TRAJECTORY_TICKS), _body_run(True, TRAJECTORY_TICKS)]}


FIXTURES = {
    "bios": bios_fixture,
    "ananke": ananke_fixture,
    "chronos": chronos_fixture,
    "hashing": hashing_fixture,
    "thymos": thymos_fixture,
    "parsing": parsing_fixture,
    "psyche": psyche_fixture,
    "state_hash": state_hash_fixture,
    "retrieval": retrieval_fixture,
    "prompts": prompts_fixture,
    "telos": telos_fixture,
    "system_prompt": system_prompt_fixture,
    "spawn": spawn_fixture,
    "body": body_fixture,
    "local_http": local_http_fixture,
    "sqlite": sqlite_fixture,
    "pyyaml": pyyaml_fixture,
    "llm_wire": llm_wire_fixture,
    "local_chat": local_chat_fixture,
    "ticks_quiet": ticks_quiet_fixture,
    "ticks_grid_body": ticks_grid_body_fixture,
    "ticks_grid_mind": ticks_grid_mind_fixture,
    "ticks_grid_talk": ticks_grid_talk_fixture,
    "ticks_grid_inbox": ticks_grid_inbox_fixture,
    "work_logic": work_logic_fixture,
    "ticks_grid_work": ticks_grid_work_fixture,
    "ticks_grid_reveal": ticks_grid_reveal_fixture,
    "ticks_grid_social": ticks_grid_social_fixture,
    "ticks_grid_economic": ticks_grid_economic_fixture,
    "economic_log": economic_log_fixture,
    "ticks_grid_property": ticks_grid_property_fixture,
    "property_logic": property_logic_fixture,
    "ticks_grid_tools": ticks_grid_tools_fixture,
    "own_clock": own_clock_fixture,
    "wire_queue": wire_queue_fixture,
    "ticks_mind": ticks_mind_fixture,
    "llm_tools": llm_tools_fixture,
    "ticks_tools": ticks_tools_fixture,
    "hooks_wired": hooks_wired_fixture,
    "hooks": hooks_fixture,
    "grid_relay": grid_relay_fixture,
    "enrollment": enrollment_fixture,
    "pq_token": pq_token_fixture,
    "pq_oath": pq_oath_fixture,
    "hybrid_kem": hybrid_kem_fixture,
    "grid_models": grid_models_fixture,
    "grid_chat": grid_chat_fixture,
    "float_repr": float_repr_fixture,
}


def build(name: str) -> dict[str, Any]:
    """The fixture as the Python Brain computes it right now."""
    with stage0_open():  # the cycles behind the acts Stage 0 closes stay recorded, ready for the stage that opens them
        return {"fixture": name, "version": FIXTURE_VERSION, **FIXTURES[name]()}


def serialize(fixture: dict[str, Any]) -> str:
    return json.dumps(fixture, indent=1, ensure_ascii=False, sort_keys=False) + "\n"


def main() -> None:
    FIXTURE_DIR.mkdir(parents=True, exist_ok=True)
    for name in FIXTURES:
        path = FIXTURE_DIR / f"{name}.json"
        path.write_text(serialize(build(name)), encoding="utf-8")
        print(f"wrote {path.relative_to(FIXTURE_DIR.parent.parent)}")


if __name__ == "__main__":
    main()

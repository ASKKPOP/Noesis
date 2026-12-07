"""Parity fixture for the pure part of a Nous's property cycle (port piece P4, PR 8b; P-PROPERTY-01..03):
every pure function of ``property_logic``, the property decision prompt and parser, and the schema gate
``build_civic_land_action``, on generated parcel feeds, balances, interiors and model answers. The Rust
Brain replays it (``brain-rs/tests/property_parity.rs``).

Generated with a fixed seed, so the same input every run. Values that may be larger than 64 bits, and
every JSON input, are kept as JSON text so that nothing is rounded on the way into the fixture; results
are JSON text too, parsed on the Rust side with the Brain's own reader."""
from __future__ import annotations

import json
import random
from typing import Any

from noesis_brain import property_logic as pl
from noesis_brain.prompts import property_decision as pd
from noesis_brain.rpc.types import (
    _CIVIC_LAND_REQUIRED_KEYS, _CIVIC_LAND_VERBS, ActionType, build_civic_land_action,
)

DID = "did:civic:genesis:0001"
OTHER = "did:civic:genesis:0002"
ZONES = ("residential", "business", "shopping", "manufacture", "government", "infrastructure", "", "Residential", None, 7)
PRICES: tuple[Any, ...] = (
    1, 9, 10, 99, 100, 1000, 12345, 2**63 - 1, 2**63, 10**20, 10**30, "5", "100", "0", "007", "00", "12345678901234567890123",
    "²", "٣", "1_0", " 5", "5 ", "", "-5", "1.5", "5e3", 0, -1, -50, 2.5, 1e21, True, False, None, [], {},
)
WORDS = ("a lighthouse", "읽을 곳", "  padded  ", "", "   ", "x" * 40, "y" * 41, "name with\nnewline", "ß", "tab\tinside", "　wide　")
KINDS = tuple(pl.MIRROR_KINDS + pl.FUNCTIONAL_KINDS) + ("sofa", "", "BED", None, 3)
AREAS = ("kitchen", "room_1", "a" * 24, "a" * 25, "", "Room", "room 1", "room\n", "ä", "r-1", "0", None, 5)
ODD: tuple[Any, ...] = (None, True, False, 0, 1, -3, 2.5, 1e21, "x", [], [1, "a"], {}, {"k": None})
ACTIONS = ("buy_parcel", "build", "furnish", "none", "", "BUY_PARCEL", None, 4, ["buy_parcel"])


class _Gen:
    def __init__(self, seed: str) -> None:
        self.rng = random.Random(seed)
        self.n = 0

    def chance(self, p: float) -> bool:
        return self.rng.random() < p

    def pick(self, items: Any) -> Any:
        return self.rng.choice(items)

    def parcel(self, mine: bool = False) -> Any:
        if self.chance(0.04):
            return self.pick(ODD)
        self.n += 1
        row: dict[str, Any] = {
            "id": self.pick((f"p-{self.n}", f"p-{self.rng.randint(1, 6)}", f"q{self.rng.randint(1, 3)}", "", 5, None)) if self.chance(0.9) else f"p-{self.n}",
            "zone": self.pick(ZONES[:4]) if self.chance(0.8) else self.pick(ZONES),
            "status": "available" if self.chance(0.8) else self.pick(("owned", "reserved", "", None)),
            "price_wei": self.pick(PRICES[:12]) if self.chance(0.7) else self.pick(PRICES),
        }
        if self.chance(0.3):
            row["owner_civic_did_hash"] = pl.civic_did_hash(self.pick((DID, OTHER)))
        if mine:
            row["owner_civic_did_hash"] = pl.civic_did_hash(DID)
            row["status"] = "owned"
            if self.chance(0.9):
                row["id"] = f"mine-{self.n}"
        if self.chance(0.25):
            row["structure"] = self.pick((
                {"type": "home"}, {"type": "shop", "name": "s"}, {"type": "venue"}, {"type": "workshop"}, {"type": None}, {},
                {"type": 5}, "tall", 3, None, [],
            ))
        return {k: v for k, v in row.items() if self.chance(0.97)}

    def feed(self) -> Any:
        if self.chance(0.03):
            return self.pick(ODD)
        parcels = [self.parcel() for _ in range(self.rng.randint(0, 9))]
        if self.chance(0.5):
            parcels.insert(self.rng.randint(0, len(parcels)), self.parcel(mine=True))
        if self.chance(0.1):
            parcels.append(parcels[0] if parcels else self.parcel())  # the same row twice
        return parcels

    def balance(self) -> int:
        return self.pick((0, 5, 11, 100, 110, 111, 120, 500, 1000, 5000, 10**6, 10**20, 10**31, -1, 7 * 10**3,
                          self.rng.randint(0, 20000), self.rng.randint(0, 10**9)))

    def interior(self) -> Any:
        if self.chance(0.12):
            return self.pick(ODD)
        areas: Any = []
        for _ in range(self.rng.randint(0, 4)):
            objects: Any = [self.pick(({"kind": self.pick(KINDS), "name": "x", "state": "on"}, {"kind": 3}, {"name": "z"}, "str", None))
                            for _ in range(self.rng.randint(0, 5))]
            if self.chance(0.1):
                objects = self.pick(ODD)
            areas.append(self.pick(({"name": self.pick(AREAS[:4] + (None,)), "objects": objects}, {"objects": objects}, "area", None)))
        if self.chance(0.05):
            areas = self.pick(ODD)
        if self.chance(0.15):  # full
            areas = [{"name": "main", "objects": [{"kind": "bed"} for _ in range(self.rng.randint(11, 14))]}]
        return {"areas": areas} if self.chance(0.9) else self.pick(ODD)

    def decision(self, stage: pl.Stage | None) -> Any:
        if self.chance(0.1):
            return self.pick(ODD)
        action = self.pick(ACTIONS)
        if stage is not None and self.chance(0.7):
            action = {"land": "buy_parcel", "build": "build", "furnish": "furnish"}.get(stage.name, "none")
        d: dict[str, Any] = {"action": action}
        if stage is not None and stage.name == "land" and stage.options and self.chance(0.7):
            d["parcel"] = self.pick(stage.options).get("id")
        elif self.chance(0.5):
            d["parcel"] = self.pick(("p-1", "p-2", "", None, 5, "mine-1"))
        if stage is not None and stage.name == "build" and stage.options and self.chance(0.7):
            d["type"] = self.pick(stage.options)
        elif self.chance(0.5):
            d["type"] = self.pick(("home", "shop", "workshop", "venue", "palace", None, 3))
        if self.chance(0.8):
            d["name"] = self.pick(WORDS) if self.chance(0.9) else self.pick(ODD)
        if self.chance(0.8):
            d["visibility"] = self.pick(("open", "private", "public", "", None, 1))
        if self.chance(0.8):
            d["area"] = self.pick(AREAS)
        if stage is not None and stage.name == "furnish" and stage.options and self.chance(0.7):
            d["kind"] = self.pick(stage.options)
        elif self.chance(0.7):
            d["kind"] = self.pick(KINDS)
        return {k: v for k, v in d.items() if self.chance(0.95)}

    def reply(self, decision: Any) -> Any:
        if self.chance(0.1):
            return self.pick((None, 5, True, "", "   ", "no json here", "{", "}", "{}", "[]", "null", '{"action": "none"}',
                              '[{"action": "none"}]', '{"action": "none"} and {"action": "build"}', "} backwards {",
                              '{"a": NaN}', '{"action": "teleport"}', '{"action": 5}', '{"action": ["none"]}'))
        text = json.dumps(decision)
        return self.pick((text, f"I think: {text} done.", f"```json\n{text}\n```", f"{{bad {text}", f"{text} {text}", f"x {{ y }} {text}"))


def _j(value: Any) -> str:
    return json.dumps(value)


def _stage_json(stage: pl.Stage | None) -> Any:
    if stage is None:
        return None
    return {"name": stage.name, "parcel": _j(stage.parcel), "options": _j(stage.options)}


def _verdict(result: Any) -> Any:
    return None if result is None else _j(list(result))


def property_logic_fixture() -> dict[str, Any]:
    g = _Gen("property-logic-v1")
    constants = {
        "purchasable_zones": list(pl.PURCHASABLE_ZONES),
        "structure_zone_fit": [[k, list(v)] for k, v in pl.STRUCTURE_ZONE_FIT.items()],
        "mirror_kinds": list(pl.MIRROR_KINDS), "functional_kinds": list(pl.FUNCTIONAL_KINDS),
        "visibilities": list(pl.VISIBILITIES), "reserve_bps": pl.RESERVE_BPS, "max_candidates": pl.MAX_CANDIDATES,
        "furnish_cap": pl.FURNISH_CAP, "name_max": pl.NAME_MAX, "verbs": [pl.VERB_BUY, pl.VERB_BUILD, pl.VERB_EXTEND],
        "valid_actions": sorted(pd._VALID_ACTIONS), "keys": list(pd._KEYS), "closing": pd._CLOSING,
        "civic_land_verbs": sorted(v.value for v in _CIVIC_LAND_VERBS),
        "civic_land_required": {v.value: list(keys) for v, keys in sorted(_CIVIC_LAND_REQUIRED_KEYS.items(), key=lambda kv: kv[0].value)},
    }

    reserves = [{"price": str(p), "reserve": str(pl.reserve_for(p))}
                for p in (0, 1, 9, 10, 11, 99, 100, 101, 12345, -1, -9, -10, -11, -50, 2**63, 10**20, 10**31 + 7, -(10**31) - 3)]
    dids = ["", DID, OTHER, "did:civic:genesis:소피아", "a" * 300, "x\u0000y"]
    hashes = [{"did": d, "hash": pl.civic_did_hash(d)} for d in dids]

    zones = [{"zone": _j(z), "types": pl.allowed_types(z)} for z in list(ZONES) + [[], {}, 1.5]]
    kinds = [{"type": _j(t), "tick": tick, "kinds": pl.valid_kinds(t, tick)}
             for t in ("home", "shop", "workshop", "venue", "", None, 5, ["home"])
             for tick in (0, 1, 5, 12, 13, 14, 999, -1, -14, 10**12)]

    interiors = []
    for _ in range(120):
        interior = g.interior()
        interiors.append({"interior": _j(interior), "summary": _j(pl.interior_summary(interior)), "count": pl.interior_count(interior)})

    cases = []
    stages = {"land": 0, "build": 0, "furnish": 0, "none": 0}
    for _ in range(420):
        feed, balance, tick, interior = g.feed(), g.balance(), g.rng.randint(0, 40), g.interior()
        did = DID if g.chance(0.9) else OTHER
        mine = pl.own_parcel(feed, did) if isinstance(feed, list) else None
        picked = pl.candidates(feed, balance) if isinstance(feed, list) else None
        stage = pl.plan_stage(feed, did, balance, tick) if isinstance(feed, list) else None
        stages[stage.name if stage else "none"] += 1
        case: dict[str, Any] = {
            "feed": _j(feed), "did": did, "balance": str(balance), "tick": tick, "interior": _j(interior),
            "own": None if mine is None else _j(mine),
            "candidates": None if picked is None else _j(picked),
            "stage": _stage_json(stage), "checks": [],
        }
        if stage is not None:
            for _ in range(6):
                decision = g.decision(stage)
                verdict = pl.validate(stage, decision, balance, interior)
                case["checks"].append({"decision": _j(decision), "verdict": _verdict(verdict)})
            lessons = g.pick((None, [], ["a lesson"], ["one", "two", "three", "four"], ["x" * 300, 5, None], ["ß" * 150 + "😀" * 100]))
            given = g.chance(0.8)
            case["prompt"] = {"lessons": _j(lessons), "interior_given": given,
                              "text": pd.build_property_decision_prompt(stage, balance, interior if given else None, lessons)}
            case["prompt"]["with_interior"] = _j(interior)
        cases.append(case)

    # One price of more than 4300 digits (int() refuses it), among good ones.
    feed = [{"id": "p-1", "zone": "business", "status": "available", "price_wei": "9" * 4301},
            {"id": "p-2", "zone": "business", "status": "available", "price_wei": "8" * 4298},
            {"id": "p-3", "zone": "shopping", "status": "available", "price_wei": "50"}]
    stage = pl.plan_stage(feed, DID, 10**4299, 3)
    cases.append({"feed": _j(feed), "did": DID, "balance": str(10**4299), "tick": 3, "interior": "null", "own": None,
                  "candidates": _j(pl.candidates(feed, 10**4299)), "stage": _stage_json(stage), "checks": []})

    # Stages that plan_stage would not make from this feed: hand-built ones, to reach the odd rows.
    manual = []
    for _ in range(110):
        balance, interior = g.balance(), g.interior()
        name = g.pick(("land", "build", "furnish", "other"))
        parcel = g.pick((None, g.parcel(mine=True), {"id": "p-9", "zone": "residential"}, {"id": "p-9", "zone": "business", "structure": {"type": "shop"}}))
        if isinstance(parcel, dict) and not isinstance(parcel.get("id"), str):
            parcel = {**parcel, "id": "p-9"}
        if name == "land":
            options: list[Any] = [c for c in (g.parcel() for _ in range(g.rng.randint(0, 6))) if isinstance(c, dict)]
        elif name == "build":
            options = [g.pick(("home", "shop", "workshop", "venue", "palace")) for _ in range(g.rng.randint(0, 4))]
        else:
            options = [g.pick(KINDS[:14]) for _ in range(g.rng.randint(0, 5))]
        stage = pl.Stage(name, parcel if isinstance(parcel, dict) else None, options)
        checks = []
        for _ in range(8):
            decision = g.decision(stage)
            verdict = _verdict(pl.validate(stage, decision, balance, interior))
            checks.append({"decision": _j(decision), "verdict": verdict})
        manual.append({"stage": _stage_json(stage), "balance": str(balance), "interior": _j(interior), "checks": checks})

    replies = []
    for _ in range(500):
        reply = g.reply(g.decision(None))
        parsed = pd.parse_property_decision(reply)
        replies.append({"reply": _j(reply), "parsed": _j(parsed)})

    land = []
    for verb in sorted(_CIVIC_LAND_VERBS, key=lambda v: v.value):
        required = _CIVIC_LAND_REQUIRED_KEYS.get(verb, ())
        shapes: list[dict[str, Any]] = [{}, {"parcel": "p-1"}, {k: "v" for k in required}, {k: None for k in required},
                                        {k: 0 for k in required}, {**{k: "v" for k in required}, "extra": 1}]
        for key in required:
            shapes.append({k: "v" for k in required if k != key})
            shapes.append({k: ("v" if k != key else None) for k in required})
        for shape in shapes:
            try:
                action = build_civic_land_action(verb, **shape)
                out: Any = {"ok": _j({"type": action.action_type.value, "metadata": action.metadata})}
            except ValueError as error:
                out = {"error": str(error)}
            land.append({"verb": verb.value, "metadata": _j(shape), **out})
    for verb in (ActionType.SPEAK, ActionType.MOVE, ActionType.TRADE_REQUEST):
        try:
            build_civic_land_action(verb, parcel="p-1")
            out = {"ok": "?"}
        except ValueError as error:
            out = {"error": str(error)}
        land.append({"verb": verb.value, "metadata": _j({"parcel": "p-1"}), **out})

    return {
        "constants": constants, "reserves": reserves, "hashes": hashes, "zones": zones, "kinds": kinds,
        "interiors": interiors, "cases": cases, "manual": manual, "replies": replies, "land": land, "stages": stages,
    }

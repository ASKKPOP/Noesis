"""Property tests for the rules of the property cycle: P-PROPERTY-01, P-PROPERTY-02, P-PROPERTY-03.

Generated parcel feeds, balances, ticks, interiors and model answers, run through the pure
functions of property_logic and the property decision parser. What may be offered and what may
be sent is worked out here, apart from the Brain. The same IDs mark
verification/lean/Verification/NousProperty.lean (the TLA+ leg is N/A, V-9.2: pure functions,
no state between calls); the Rust twin is brain-rs/tests/property_properties.rs.

Seed: set PBT_SEED to repeat a run. Cases per property: PBT_CASES (default 1000).
"""
from __future__ import annotations

import os
import random
from collections import Counter

import pytest
from hypothesis import HealthCheck, given, seed, settings
from hypothesis import strategies as st

from noesis_brain import property_logic as pl
from noesis_brain.prompts.property_decision import parse_property_decision

SEED = int(os.environ.get("PBT_SEED") or random.SystemRandom().randrange(2**32))
CASES = int(os.environ.get("PBT_CASES") or 1000)
DID, OTHER = "did:civic:genesis:0001", "did:civic:genesis:0002"
SEEN: Counter = Counter()
HUGE = [10**20, 10**24 + 7, 10**30]


@pytest.fixture(scope="module", autouse=True)
def _print_seed(pytestconfig):
    out = pytestconfig.get_terminal_writer()
    out.line(f"\n[pbt] property cycle: seed={SEED} cases={CASES}")
    yield
    out.line(f"\n[pbt] property cycle reached: {dict(SEEN)}")
    for name in ("none", "land", "build", "furnish", "stuck", "full", "refused", "bought", "built", "furnished", "read", "unread"):
        assert SEEN[name] > 0, f"the generator never reached {name}"


def prop_settings():
    return settings(max_examples=CASES, deadline=None, database=None, suppress_health_check=list(HealthCheck))


prices = st.one_of(
    st.integers(1, 3000), st.integers(1, 3000).map(str), st.sampled_from(HUGE), st.sampled_from(HUGE).map(str),
    st.sampled_from(["²", "٣", "1_0", " 5", "", "-5", 0, -4, 2.5, True, None, [], "0"]),
)
rows = st.fixed_dictionaries(
    {
        "id": st.sampled_from([f"p{i}" for i in range(12)]),
        "zone": st.sampled_from(["residential", "business", "shopping", "manufacture", "government", "infrastructure", "x"]),
        "status": st.sampled_from(["available", "available", "available", "owned"]),
        "price_wei": prices,
    },
    optional={
        "owner_civic_did_hash": st.sampled_from([pl.civic_did_hash(DID), pl.civic_did_hash(OTHER)]),
        "structure": st.sampled_from([{"type": "home"}, {"type": "shop"}, None, "tall"]),
    },
)
feeds = st.lists(rows, max_size=11)
balances = st.one_of(st.integers(0, 4000), st.sampled_from([10**20, 2 * 10**24, 10**31]))


def number(price):
    """What a feed price is worth when it can be read: whole, positive, ASCII digits."""
    if isinstance(price, bool):
        return None
    if isinstance(price, int):
        return price if price > 0 else None
    if isinstance(price, str) and price.isascii() and price.isdigit() and int(price) > 0:
        return int(price)
    return None


def buyable(row, balance):
    price = number(row.get("price_wei"))
    ok = (row.get("status") == "available" and row.get("zone") in pl.PURCHASABLE_ZONES and row.get("id")
          and price is not None and price + price // 10 <= balance)
    return price if ok else None


@seed(SEED)
@prop_settings()
@given(feeds, balances, st.integers(0, 60))
def test_p_property_01_only_what_the_grid_would_accept_is_offered(feed, balance, tick):
    picked = pl.candidates(feed, balance)
    for c in picked:
        assert c in feed and buyable(c, balance) is not None
    assert len(picked) <= pl.MAX_CANDIDATES
    keys = [(buyable(c, balance), c["id"]) for c in picked]
    assert keys == sorted(keys), "ordered by price then id"
    affordable = [r for r in feed if buyable(r, balance) is not None]
    assert len(picked) == min(len(affordable), pl.MAX_CANDIDATES)
    zones = {r["zone"] for r in affordable}
    if len(zones) <= pl.MAX_CANDIDATES:
        assert {c["zone"] for c in picked} == zones, "every affordable zone is shown before any is shown twice"
    mine = pl.own_parcel(feed, DID)
    stage = pl.plan_stage(feed, DID, balance, tick)
    if mine is None and stage is None:
        assert not picked
        SEEN["none"] += 1
    elif mine is None:
        assert stage.name == "land" and stage.options == picked and picked
        SEEN["land"] += 1
    elif stage is None:
        # an owner of a bare parcel in a zone that takes no structure has nothing to do
        assert not isinstance(mine.get("structure"), dict) and not [t for t, z in pl.STRUCTURE_ZONE_FIT.items() if mine.get("zone") in z]
        SEEN["stuck"] += 1
    else:
        assert stage.parcel == mine and not (stage.options and isinstance(stage.options[0], dict))
        if isinstance(mine.get("structure"), dict):
            home = mine["structure"].get("type") == "home"
            assert stage.name == "furnish" and len(stage.options) == (13 if home else 7)
            assert home or not set(stage.options) & set(pl.MIRROR_KINDS)
            SEEN["furnish"] += 1
        else:
            assert stage.name == "build"
            fit = [t for t, z in pl.STRUCTURE_ZONE_FIT.items() if mine.get("zone") in z]
            assert stage.options == fit
            SEEN["build"] += 1
    SEEN["full"] += len(picked) == pl.MAX_CANDIDATES


@st.composite
def stage_and_decisions(draw):
    feed, balance, tick = draw(feeds), draw(balances), draw(st.integers(0, 60))
    stage = pl.plan_stage(feed, DID, balance, tick)
    if stage is None:
        return feed, balance, tick, None, []
    if stage.name == "land":
        ids = [c["id"] for c in stage.options] + ["zz", ""]
    else:
        ids = ["zz"]
    names = [o for o in stage.options if isinstance(o, str)] + ["palace", "home", "sofa", "bed", ""]
    decision = st.fixed_dictionaries(
        {},
        optional={
            "action": st.sampled_from(["buy_parcel", "build", "furnish", "none", "teleport"]),
            "parcel": st.sampled_from(ids), "type": st.sampled_from(names),
            "name": st.sampled_from(["a lighthouse", "  padded  ", "x" * 40, "y" * 41, "", "   ", "名前", None, 5]),
            "visibility": st.sampled_from(["open", "private", "public", ""]),
            "area": st.sampled_from(["kitchen", "room_1", "a" * 24, "a" * 25, "", "Room", "room 1", "ä", "room\n"]),
            "kind": st.sampled_from(names),
        },
    )
    good = {"land": {"action": "buy_parcel", "parcel": ids[0]}, "build": {"action": "build", "type": names[0], "name": " a lighthouse ", "visibility": "open"},
            "furnish": {"action": "furnish", "kind": names[0], "area": "kitchen"}}[stage.name]
    return feed, balance, tick, stage, draw(st.lists(st.one_of(decision, st.just(good)), min_size=1, max_size=5))


@seed(SEED)
@prop_settings()
@given(stage_and_decisions(), st.integers(0, 15), st.sampled_from(["same", "same", "half", "edge"]))
def test_p_property_01_02_what_a_decision_may_send(case, filled, spent):
    _feed, offered_at, _tick, stage, decisions = case
    if stage is None:
        return
    # the balance may have gone down while the model was thinking: the decision is judged against what is left
    balance = {"same": offered_at, "half": offered_at // 2}.get(spent)
    if balance is None:  # one wei short of the first parcel's price and its reserve
        first = number(stage.options[0]["price_wei"]) if stage.name == "land" else 0
        balance = first + first // 10 - 1
    interior = {"areas": [{"name": "main", "objects": [{"kind": "bed"}] * filled}]}
    for d in decisions:
        got = pl.validate(stage, d, balance, interior)
        if got is None:
            SEEN["refused"] += 1
            continue
        verb, pid, meta = got
        if stage.name == "land":
            chosen = next(c for c in stage.options if c["id"] == d["parcel"])  # a parcel that was offered
            price = buyable(chosen, balance)
            assert d.get("action") == "buy_parcel" and verb == "buy_parcel" and pid == d["parcel"] and meta["max_price"] == price
            assert price + price // 10 <= balance, "the balance holds the price and its reserve"
            SEEN["bought"] += 1
        elif stage.name == "build":
            assert d.get("action") == "build" and verb == "build" and meta["type"] in stage.options and meta["visibility"] in pl.VISIBILITIES
            assert 1 <= len(meta["name"]) <= pl.NAME_MAX and meta["name"] == meta["name"].strip()
            SEEN["built"] += 1
        else:
            assert d.get("action") == "furnish" and verb == "extend_interior" and meta["kind"] in stage.options and 1 <= len(meta["area"]) <= 24
            assert all(c.islower() and c.isascii() or c.isdigit() and c.isascii() or c == "_" for c in meta["area"])
            assert filled < pl.FURNISH_CAP, "furnishing past the cap"
            SEEN["furnished"] += 1


@seed(SEED)
@prop_settings()
@given(st.integers(0, 2**100))
def test_p_property_02_the_reserve_is_a_tenth_of_the_price(price):
    assert pl.reserve_for(price) == price // 10


chunks = st.sampled_from([
    "{", "}", '"', "action", ":", "none", "build", "buy_parcel", "furnish", "teleport", '{"action": "none"}',
    '{"action":"build","type":"home"}', " ", "\n", "text", "[", "]", "null", ",", "```", '{"a": NaN}', "5",
])
stages = [
    pl.Stage("land", None, [{"id": "p1", "zone": "business", "status": "available", "price_wei": 10}]),
    pl.Stage("build", {"id": "m1", "zone": "residential"}, ["home", "venue"]),
    pl.Stage("furnish", {"id": "m1", "zone": "residential", "structure": {"type": "home"}}, ["bed"]),
]


@seed(SEED)
@prop_settings()
@given(st.lists(chunks, max_size=13).map("".join), st.sampled_from([None, 5, "buy_parcel", [{"action": "none"}], True]))
def test_p_property_03_an_answer_that_cannot_be_read_does_nothing(text, other):
    parsed = parse_property_decision(text)
    if parsed is not None:
        assert parsed["action"] in {"buy_parcel", "build", "furnish", "none"} and list(parsed) == list(
            ["action", "parcel", "type", "name", "visibility", "area", "kind", "reason"])
        SEEN["read"] += 1
    else:
        SEEN["unread"] += 1
    for stage in stages:
        assert pl.validate(stage, None, 10**6, None) is None and pl.validate(stage, other, 10**6, None) is None
        if parsed is not None:
            assert pl.validate(stage, {**parsed, "action": "none"}, 10**6, None) is None, "`none` sends nothing"
            SEEN["none"] += 1

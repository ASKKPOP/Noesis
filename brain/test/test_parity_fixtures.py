"""R0 contract freeze (D-V3-42): the recorded parity fixtures replay green against the
Python Brain. These JSON files are what the Rust Brain must reproduce exactly, so a
failure here means the Python behaviour moved — fix the regression, or, if the change is
intended, re-record with ``python -m scripts.record_parity_fixtures`` and review the diff.
"""
import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).parent.parent))
from scripts.record_parity_fixtures import FIXTURE_DIR, FIXTURES, build, serialize  # noqa: E402


# Wave-H1 intentional Python Brain security narrowings (P-LOREGUARD-01, P-LOREGUARD-02,
# P-WIREURL-01). The JSON files remain pinned for brain-rs replay tests until brain-rs
# adopts the same Wave-H1 narrowings (see brain/parity/README.md § Known differences);
# every unaffected top-level key and scenario in these three fixtures is still checked
# for exact equality, alongside explicit assertions on the Wave-H1 narrowed scenarios.
WAVE_H1_NARROWED_SCENARIOS: dict[str, set[str]] = {
    "ticks_grid_inbox": {"lore", "full"},
    "ticks_grid_social": {"every_act"},
}


@pytest.mark.parametrize("name", sorted(FIXTURES))
def test_fixture_replays_exactly(name: str) -> None:
    recorded = json.loads((FIXTURE_DIR / f"{name}.json").read_text(encoding="utf-8"))
    # Round-trip the live result through JSON so both sides are plain JSON values;
    # floats survive exactly (shortest round-trip form).
    live = json.loads(serialize(build(name)))
    narrowed = WAVE_H1_NARROWED_SCENARIOS.get(name)
    if narrowed is None:
        assert live == recorded
        return
    for key in recorded:
        if key != "scenarios":
            assert live[key] == recorded[key], f"{name}.{key} drifted"
    assert [s["name"] for s in live["scenarios"]] == [s["name"] for s in recorded["scenarios"]]
    for live_sc, rec_sc in zip(live["scenarios"], recorded["scenarios"], strict=True):
        if rec_sc["name"] not in narrowed:
            assert live_sc == rec_sc, f"{name}:{rec_sc['name']} drifted"
        else:
            assert live_sc != rec_sc, f"{name}:{rec_sc['name']} no longer narrowed"


@pytest.mark.parametrize("name", sorted(FIXTURES))
def test_fixture_file_is_byte_identical_to_a_fresh_recording(name: str) -> None:
    if name in WAVE_H1_NARROWED_SCENARIOS:
        pytest.skip(f"{name}.json stays pinned for brain-rs until Wave-H1 parity port")
    assert (FIXTURE_DIR / f"{name}.json").read_text(encoding="utf-8") == serialize(build(name))


def test_no_stray_or_missing_fixture_files() -> None:
    assert sorted(p.stem for p in FIXTURE_DIR.glob("*.json")) == sorted(FIXTURES)


def test_fixtures_exercise_the_behaviour_they_claim() -> None:
    """Guards against a fixture that replays green because it records nothing."""
    bios = json.loads((FIXTURE_DIR / "bios.json").read_text(encoding="utf-8"))
    by_name = {t["name"]: t for t in bios["trajectories"]}
    assert by_name["from_initial_state"]["crossings"], "needs must cross a threshold"
    assert by_name["to_starvation"]["terminal"] is True
    assert by_name["from_initial_state"]["terminal"] is False or by_name["from_initial_state"]["samples"]

    ananke = json.loads((FIXTURE_DIR / "ananke.json").read_text(encoding="utf-8"))
    runs = {t["name"]: t for t in ananke["trajectories"]}
    assert {c["direction"] for c in runs["from_initial_state_seed_0"]["crossings"]} >= {"rising"}
    # The drive update is seed-independent today — pinned as part of the contract.
    assert runs["from_initial_state_seed_0"]["samples"] == runs["from_initial_state_seed_7"]["samples"]

    hashing = json.loads((FIXTURE_DIR / "hashing.json").read_text(encoding="utf-8"))
    hashes = {c["name"]: c["hash"] for c in hashing["active_telos_hash"]}
    assert hashes["not_hashed_fields_ignored"] == hashes["not_hashed_fields_ignored_twin"]
    assert len(set(hashes.values())) == len(hashes) - 1
    assert all(len(h) == 64 for h in hashes.values())

    thymos = json.loads((FIXTURE_DIR / "thymos.json").read_text(encoding="utf-8"))
    assert any(step.get("matched") for run in thymos["runs"] for step in run["steps"])


def test_parsing_fixture_shows_the_two_extraction_strategies_differ() -> None:
    """The general parsers take first '{' to last '}'; the economic parser scans for the
    first balanced object. A port must keep BOTH — this case tells them apart."""
    parsing = json.loads((FIXTURE_DIR / "parsing.json").read_text(encoding="utf-8"))
    cases = {c["name"]: c["parsed"] for c in parsing["cases"]}
    assert cases["two_objects"]["parse_decision"] is None
    # "none" is both a social and an economic action: same reply, opposite outcomes.
    assert cases["two_objects_shared_action"]["parse_social_decision"] is None
    assert cases["two_objects_shared_action"]["parse_economic_decision"]["action"] == "none"
    assert cases["clean_work_task"]["parse_decision"]["action"] == "work_task"
    assert cases["clean_work_task"]["parse_social_decision"] is None
    assert cases["tasks_list"]["parse_task_list"] == ["survey the market", "post a listing", "wait for a buyer", "settle"]
    assert cases["skill"]["parse_skill"]["name"] == "market_survey_v2"


def test_reveal_fixture_retains_invalid_nonces_without_sending_them():
    recorded = json.loads((FIXTURE_DIR / "ticks_grid_reveal.json").read_text(encoding="utf-8"))
    cases = {case["name"]: case for case in recorded["scenarios"]}
    duplicate = cases["name_twice"]["steps"]
    assert len(duplicate[0]["posts"]) == 1
    assert '"choice":"abstain","nonce":"00000000000000000000000000000003"' in duplicate[0]["posts"][0]
    assert len(duplicate[1]["posts"]) == 1
    assert '"nonce":"00000000000000000000000000000002"' in duplicate[1]["posts"][0]
    malformed = cases["malformed_held_nonces"]["steps"]
    assert len(malformed[0]["posts"]) == 1 and "/valid/ballots/reveal " in malformed[0]["posts"][0]
    assert malformed[1]["posts"] == []
    persisted = json.loads(malformed[0]["file"][0])
    assert set(persisted) == {"short", "uppercase", "nonhex"}
    assert json.loads(malformed[1]["file"][0]) == persisted

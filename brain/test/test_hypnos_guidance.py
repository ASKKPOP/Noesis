"""P-HYPNOS-01 and P-ADPLAN-01 in the Python planner."""
import os
import sqlite3
from contextlib import closing

from hypothesis import example, given, seed, settings
from hypothesis import strategies as st

from noesis_brain.memory.hypnos import guidance

SEED = int(os.environ.get("PBT_SEED", "20270101"))
print(f"P-HYPNOS-01 P-ADPLAN-01 seed={SEED} sequences=1000")


@example(["fail", "revise"])
@seed(SEED)
@settings(max_examples=1000, deadline=None)
@given(st.lists(st.sampled_from(["fail", "pass", "peer", "revise", "task", "complete"]), min_size=1, max_size=15))
def test_current_evidence(steps):
    with closing(sqlite3.connect(":memory:")) as db:
        db.executescript("""
            CREATE TABLE memories(id INTEGER PRIMARY KEY, content, source_did, memory_type);
            CREATE TABLE skills(id, name, source_did, peer_verified);
            CREATE TABLE skill_outcomes(skill_id, version, success);
            CREATE TABLE skill_versions(skill_id, version);
            INSERT INTO skills VALUES (1,'tile_check','',1);
            INSERT INTO skill_versions VALUES (1,1);
        """)
        version = 1
        wins = losses = done = failed = 0
        for step in steps:
            if step == "revise":
                version += 1
                db.execute("INSERT INTO skill_versions VALUES (1,?)", (version,))
                wins = losses = 0
            elif step in ("pass", "fail"):
                wins += step == "pass"
                losses += step == "fail"
                db.execute("INSERT INTO skill_outcomes VALUES (1,?,?)", (version, step == "pass"))
            else:
                done += step == "complete"
                failed += step == "task"
                text = ("Completed task '점검' toward 'private'" if step == "complete"
                        else "Lesson: failed '점검' — private")
                db.execute("INSERT INTO memories VALUES (NULL,?,?,'event')",
                           (text, "peer" if step == "peer" else "me"))
            for query, yes, no in (("tile check", wins, losses), ("점검", done, failed)):
                hints = guidance(db, "me", query)
                assert hints == guidance(db, "me", query)
                assert len(hints) == int(no > 0)
                if hints:
                    label = "Mixed outcomes" if yes else "Repeated failures" if no > 1 else "One failure"
                    assert hints[0].startswith(label)
                    assert f"{yes} succeeded, {no} failed" in hints[0]
                    assert "private" not in hints[0]

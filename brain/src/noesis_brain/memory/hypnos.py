"""P-HYPNOS-01 and P-ADPLAN-01. Match the Rust planner's local evidence window."""
from __future__ import annotations

import re
import sqlite3
from collections import defaultdict
from collections.abc import Iterator


def _words(text: str) -> list[str]:
    return re.findall(r"[^\W_]+", text.lower())


def _outcomes(conn: sqlite3.Connection, did: str) -> Iterator[tuple[str, int | None, int, int]]:
    counts: defaultdict[str, list[int]] = defaultdict(lambda: [0, 0])
    for (text,) in conn.execute(
        """SELECT content FROM memories WHERE source_did=? AND memory_type='event'
           AND (content GLOB 'Lesson: failed ''*'' — *' OR content GLOB 'Completed task ''*'' toward ''*')
           ORDER BY id DESC LIMIT 256""", (did,)
    ):
        if text.startswith("Lesson: failed '"):
            subject = text.removeprefix("Lesson: failed '").split("' — ", 1)[0]
            counts[subject][0] += 1
        else:
            subject = text.removeprefix("Completed task '").split("' toward '", 1)[0]
            counts[subject][1] += 1
    for subject, (failed, succeeded) in sorted(counts.items()):
        yield subject, None, failed, succeeded

    if conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='skill_outcomes'").fetchone():
        yield from conn.execute(
            """WITH reports AS (
                   SELECT s.id,s.name,o.version,o.success FROM skill_outcomes o
                   JOIN skills s ON s.id=o.skill_id
                   WHERE s.source_did='' AND s.peer_verified=1 AND o.success IN (0,1)
                   ORDER BY o.rowid DESC LIMIT 256
               )
               SELECT name,version,SUM(1-success),SUM(success) FROM reports r
               WHERE version=(SELECT MAX(v.version) FROM skill_versions v WHERE v.skill_id=r.id)
               GROUP BY id,version ORDER BY version,name"""
        )


def guidance(conn: sqlite3.Connection | None, did: str, work: str) -> list[str]:
    tokens = _words(work)
    if not isinstance(conn, sqlite3.Connection) or not tokens:
        return []
    hints = []
    for subject, version, failed, succeeded in _outcomes(conn, did):
        phrase = _words(subject)
        if not failed or not phrase:
            continue
        start = next((i for i in range(len(tokens)) if tokens[i:i + len(phrase)] == phrase), None)
        if start is None:
            continue
        if succeeded:
            priority, title = 0, "Mixed outcomes"
            advice = "Verify the conflicting evidence and prerequisites before choosing a method."
        elif failed >= 2:
            priority, title = 1, "Repeated failures"
            advice = "Check prerequisites and change strategy before retrying."
        else:
            priority, title = 2, "One failure"
            advice = "Check the failed step before retrying."
        source = "task history" if version is None else f"unverified skill reports for version {version}"
        hints.append((priority, (
            f"{title} ({source}). {succeeded + failed} total outcomes: {succeeded} succeeded, {failed} failed. "
            f"Cause unknown. Counts alone do not establish a cause. {advice} Do not invent causes or missing "
            f"outcomes. Text location only: matching phrase starts at word {start + 1}."
        )))
    hints.sort(key=lambda hint: hint[0])
    return [text for _, text in hints[:3]]

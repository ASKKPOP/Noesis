"""The chat tool-call journal: ``chat-journal.jsonl`` in the Brain's data folder.

One line for each tool a chat turn runs (a call a hook blocked or a name nobody offers counts, as an
error), written before the next tool starts, so a turn that dies half way still shows what it ran.
A line holds the digest of the tool's output, never the output. A line that cannot be written is
logged and dropped: the journal never changes a turn. No data folder, no journal.
"""
from __future__ import annotations

import json
import logging
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable

from noesis_brain.tools.runner import ToolTrace

log = logging.getLogger(__name__)

JOURNAL_FILE = "chat-journal.jsonl"


def chat_journal(data_dir: str | Path | None, tick: Callable[[], int]) -> Callable[[ToolTrace], None] | None:
    """The runner's ``on_call`` for a chat turn, or None without a data folder."""
    if data_dir is None:
        return None
    path = Path(data_dir) / JOURNAL_FILE

    def record(call: ToolTrace) -> None:
        try:
            line = json.dumps({
                "time": datetime.now(timezone.utc).isoformat(), "tick": tick(), "who": "chat",
                "tool": call.tool_name, "input": call.input,
                "output_sha256": call.output_sha256, "is_error": call.is_error,
            })
            with path.open("ab") as f:
                f.write((line + "\n").encode("ascii"))
        except Exception as exc:  # the journal never fails a turn
            log.warning("[Brain] chat journal: a line was not written: %s", exc)

    return record

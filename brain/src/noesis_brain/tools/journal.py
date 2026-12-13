"""The chat tool-call journal: ``chat-journal.jsonl`` in the Brain's data folder.

One line for each tool a chat turn runs (a call a hook blocked or a name nobody offers counts, as an
error), written before the next tool starts, so a turn that dies half way still shows what it ran.
A line holds the digest of the tool's output, never the output. A line that cannot be written is
logged and dropped: the journal never changes a turn. No data folder, no journal.
"""
from __future__ import annotations

import json
import logging
import os
import stat
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable

from noesis_brain.tools.runner import ToolTrace

log = logging.getLogger(__name__)

JOURNAL_FILE = "chat-journal.jsonl"
MAX_CHAT_JOURNAL_BYTES = 2 * 1024 * 1024


def chat_journal(data_dir: str | Path | None, tick: Callable[[], int]) -> Callable[[ToolTrace], None] | None:
    """The runner's ``on_call`` for a chat turn, or None without a data folder."""
    if data_dir is None:
        return None
    path = Path(data_dir) / JOURNAL_FILE
    rotated = path.with_name(f"{JOURNAL_FILE}.1")

    def record(call: ToolTrace) -> None:
        try:
            if os.path.islink(path):
                raise ValueError(f"Refusing symlink chat journal path: {path}")
            line = json.dumps({
                "time": datetime.now(timezone.utc).isoformat(), "tick": tick(), "who": "chat",
                "tool": call.tool_name, "input": call.input,
                "output_sha256": call.output_sha256, "is_error": call.is_error,
            })
            payload = (line + "\n").encode("ascii")
            try:
                st_info = path.lstat()
            except FileNotFoundError:
                st_info = None
            if st_info is not None:
                if stat.S_ISLNK(st_info.st_mode):
                    raise ValueError(f"Refusing symlink chat journal path: {path}")
                if (
                    stat.S_ISREG(st_info.st_mode)
                    and st_info.st_size > 0
                    and (st_info.st_size > MAX_CHAT_JOURNAL_BYTES or st_info.st_size + len(payload) > MAX_CHAT_JOURNAL_BYTES)
                ):
                    if os.path.islink(rotated):
                        raise ValueError(f"Refusing symlink rotated chat journal path: {rotated}")
                    os.chmod(path, 0o600)
                    os.replace(path, rotated)
                    os.chmod(rotated, 0o600)
            path.parent.mkdir(parents=True, exist_ok=True)
            flags = os.O_WRONLY | os.O_CREAT | os.O_APPEND | getattr(os, "O_NOFOLLOW", 0)
            fd = os.open(path, flags, 0o600)
            with os.fdopen(fd, "wb") as f:
                os.fchmod(fd, 0o600)
                f.write(payload)
        except Exception as exc:  # the journal never fails a turn
            log.warning("[Brain] chat journal: a line was not written: %s", exc)

    return record

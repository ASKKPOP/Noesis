#!/usr/bin/env python3
"""brain/scripts/check_mypy_ratchet.py

Ratchet gate for mypy strict error count in brain/src (Potato Method audit Correction Log).
The error count may go down, never up.

Run (from brain/):
    uv run --frozen python scripts/check_mypy_ratchet.py
Lower baseline:
    uv run --frozen python scripts/check_mypy_ratchet.py --update
"""
from __future__ import annotations

import json
import re
import subprocess
import sys
from pathlib import Path

BRAIN_DIR = Path(__file__).resolve().parent.parent
BASELINE_PATH = BRAIN_DIR / "mypy-baseline.json"
FOUND_RE = re.compile(r"^Found (\d+) errors? in \d+ files?", re.MULTILINE)


def count_mypy_errors() -> tuple[int, str]:
    proc = subprocess.run(
        [sys.executable, "-m", "mypy", "src"],
        cwd=BRAIN_DIR,
        capture_output=True,
        text=True,
    )
    output = (proc.stdout or "") + (proc.stderr or "")
    if proc.returncode == 0 and "Success: no issues found" in output:
        return 0, output
    m = FOUND_RE.search(output)
    if not m:
        print("[check-mypy-ratchet] Unexpected mypy output:", file=sys.stderr)
        print(output, file=sys.stderr)
        sys.exit(2)
    return int(m.group(1)), output


def main() -> int:
    baseline_data = json.loads(BASELINE_PATH.read_text(encoding="utf-8"))
    baseline = int(baseline_data["mypy_errors"])
    update = "--update" in sys.argv[1:]

    actual, output = count_mypy_errors()

    if actual > baseline:
        print(output, file=sys.stderr)
        print(
            f"[check-mypy-ratchet] FAILED: mypy errors rose from {baseline} to {actual} (+{actual - baseline}).",
            file=sys.stderr,
        )
        return 1

    if actual < baseline:
        if update:
            baseline_data["mypy_errors"] = actual
            BASELINE_PATH.write_text(json.dumps(baseline_data, indent=4) + "\n", encoding="utf-8")
            print(f"[check-mypy-ratchet] mypy_errors: {baseline} -> {actual} (lowered to {actual})")
        else:
            print(
                f"[check-mypy-ratchet] mypy_errors: {baseline} -> {actual} "
                f"(can be lowered to {actual} — run with --update)"
            )

    print(f"[check-mypy-ratchet] OK — {actual} mypy error(s) at or below baseline {baseline}.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

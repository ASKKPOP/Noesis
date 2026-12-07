"""A per-test watchdog for CI: with PYTEST_WATCHDOG=<seconds>, a test that runs longer prints every
thread's stack and ends the run, so a hang names itself instead of waiting for the job's timeout.
Off when unset (the long live differential tests run in their own CI job without it). Needs
`--capture=sys`: with pytest's default fd capture the stack would go to a capture file lost on exit."""
from __future__ import annotations

import faulthandler
import os
import sys

import pytest

_LIMIT = float(os.environ.get("PYTEST_WATCHDOG") or 0)


@pytest.fixture(autouse=True)
def _watchdog():
    if _LIMIT <= 0:
        yield
        return
    faulthandler.dump_traceback_later(_LIMIT, exit=True, file=sys.__stderr__)
    try:
        yield
    finally:
        faulthandler.cancel_dump_traceback_later()

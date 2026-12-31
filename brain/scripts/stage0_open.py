"""Hold the Stage 0 gate open, for recording and testing the code behind the acts it closes. The program has
no such switch: this empties the gate's tables for the length of the block (brain/test/test_stage0_gate_properties.py
tests the gate itself)."""
from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from unittest.mock import patch

from noesis_brain import stage0_gate


@contextmanager
def stage0_open() -> Iterator[None]:
    with patch.multiple(stage0_gate, _TOOLS=frozenset(), _VERBS=frozenset(), _ROUTES=()):
        yield

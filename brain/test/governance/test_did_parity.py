"""P-GOVDID-01 (2026-12-01): the Brain's voter DID pattern is the Grid's GOVERNANCE_DID_RE — a Nous DID
in either form (did:noesis:<name>, did:noesis:nous:<id>), never a person's or a Civic-DID.
Hypothesis, generated inputs; HYPOTHESIS_SEED / derandomize via settings (printed by pytest -v)."""
import re

from hypothesis import given, settings, strategies as st

from noesis_brain.governance.commit_reveal import DID_RE, compute_commit_hash

# grid/src/util/id-patterns.ts GOVERNANCE_DID_RE, copied verbatim (a drift fails these tests)
GRID_GOVERNANCE_DID_RE = re.compile(r"^did:noesis:(?:[a-z0-9_\-]+|nous:[a-z0-9_\-][a-z0-9_:\-]*)$", re.IGNORECASE)

seg = st.from_regex(r"[a-z0-9_-]{1,16}", fullmatch=True)
nous = st.builds(lambda a, rest: "did:noesis:nous:" + ":".join([a, *rest]), seg, st.lists(seg, max_size=2))
person = st.builds(lambda a, rest: "did:noesis:human:" + ":".join([a, *rest]), seg, st.lists(seg, max_size=2))
civic = seg.map(lambda s: f"did:civic:noesis:{s}")


@settings(max_examples=10_000)
@given(nous)
def test_nous_existence_dids_vote(did: str) -> None:
    assert DID_RE.match(did)
    assert len(compute_commit_hash("yes", "0" * 32, did)) == 64


@settings(max_examples=10_000)
@given(st.one_of(person, civic))
def test_people_and_civic_dids_never_vote(did: str) -> None:
    assert not DID_RE.match(did)


@settings(max_examples=10_000)
@given(st.one_of(nous, person, civic, st.text(max_size=40), seg.map(lambda s: f"did:noesis:{s}")))
def test_same_pattern_as_the_grid(did: str) -> None:
    assert bool(DID_RE.match(did)) == bool(GRID_GOVERNANCE_DID_RE.match(did))

"""Property tests for how a Brain enrols with the Grid (P-ENROLL-01, P-ENROLL-02).

Generated inputs only. The same IDs mark the Lean theorems in
verification/lean/Verification/Enroll.lean and the TLA+ spec verification/tla/Enroll.tla.

What runs for real: noesis_brain.identity and noesis_brain.wire.enrollment (classify and
enroll). The Grid is replaced by an httpx MockTransport that plays a generated sequence of
answers. The Grid's own ID rules are read from grid/src/util/id-patterns.ts, so the test
fails if the two sides drift apart.

Seed: set PBT_SEED to repeat a run; it is printed in the test header either way.
Cases per property: PBT_CASES (default 1000).
"""
from __future__ import annotations

import asyncio
import os
import random
import re
from pathlib import Path

import httpx
import pytest
from hypothesis import HealthCheck, given, seed, settings
from hypothesis import strategies as st

from noesis_brain.identity import SYSTEM_AGENTS, default_nous_did, slugify_nous_name
from noesis_brain.wire import enrollment

SEED = int(os.environ.get("PBT_SEED") or random.SystemRandom().randrange(2**32))
CASES = int(os.environ.get("PBT_CASES") or 1000)
SETTINGS = settings(max_examples=CASES, deadline=None, suppress_health_check=[HealthCheck.too_slow,
                                                                             HealthCheck.function_scoped_fixture])
print(f"[test_enrollment_properties] PBT_SEED={SEED} PBT_CASES={CASES}")

_PATTERNS = (Path(__file__).resolve().parents[3] / "grid/src/util/id-patterns.ts").read_text()


def _grid_regex(name: str) -> re.Pattern[str]:
    m = re.search(rf"export const {name} = /(.+)/(i?);", _PATTERNS)
    assert m, f"{name} not found in grid/src/util/id-patterns.ts"
    return re.compile(m.group(1).replace("\\-", "-").replace("-]", "\\-]"), re.I if m.group(2) else 0)


NOUS_EXISTENCE_DID_RE = _grid_regex("NOUS_EXISTENCE_DID_RE")
SYSTEM_AGENT_DID_RE = _grid_regex("SYSTEM_AGENT_DID_RE")
EXISTENCE_DID_RE = _grid_regex("EXISTENCE_DID_RE")

names = st.text(st.characters(codec="utf-8"), min_size=0, max_size=40)


@seed(SEED)
@SETTINGS
@given(names)
def test_p_enroll_01_default_id_is_one_the_grid_accepts(name: str) -> None:
    """P-ENROLL-01: whenever a name gives an ID at all, the Grid accepts it — a Nous as an
    existence-DID, a system agent as its own DID; a name with nothing usable is refused here,
    never sent."""
    slug = slugify_nous_name(name)
    if not slug:
        with pytest.raises(ValueError):
            default_nous_did(name)
        return
    did = default_nous_did(name)
    if slug in SYSTEM_AGENTS:
        assert did == f"did:noesis:{slug}" and SYSTEM_AGENT_DID_RE.fullmatch(did)
    else:
        assert did == f"did:noesis:nous:{slug}"
        assert NOUS_EXISTENCE_DID_RE.fullmatch(did) and EXISTENCE_DID_RE.fullmatch(did)


def test_p_enroll_01_examples() -> None:
    assert default_nous_did("June") == "did:noesis:nous:june"
    assert default_nous_did("Sophia") == "did:noesis:sophia"
    assert not EXISTENCE_DID_RE.fullmatch("did:noesis:june")  # what the Brain used to send


# One Grid answer to a request: ("ok"/"issued", ...), ("pending"), ("busy", status), ("down"), ("refused", status, error)
CIVIC = "did:civic:noesis:june-1"
busy = st.tuples(st.just("busy"), st.sampled_from([429, 500, 502, 503, 504]))
civic_waits = st.one_of(st.just(("pending",)), busy, st.just(("down",)))
civic_finals = st.one_of(
    st.just(("issued",)), st.just(("already",)),
    st.tuples(st.just("refused"), st.sampled_from([400, 401, 403, 404, 409, 422]),
              st.sampled_from(["invalid_existence_did", "brain_key_not_enrolled", "nope"])),
)
token_waits_s = st.one_of(busy, st.just(("down",)))
token_finals = st.one_of(
    st.just(("ok",)),
    st.tuples(st.just("refused"), st.sampled_from([400, 401, 403]), st.just("brain_key_not_enrolled")),
)


def _respond(answer: tuple, request: httpx.Request) -> httpx.Response:
    kind = answer[0]
    if kind == "down":
        raise httpx.ConnectError("grid unreachable", request=request)
    if kind == "pending":
        return httpx.Response(403, json={"error": "portal_approval_required"})
    if kind == "busy":
        return httpx.Response(answer[1], text="<html>Bad Gateway</html>")
    if kind == "issued":
        return httpx.Response(201, json={"civic_did": CIVIC})
    if kind == "already":
        return httpx.Response(409, json={"error": "already_registered", "civic_did": CIVIC})
    if kind == "ok":
        return httpx.Response(200, json={"ok": True})
    return httpx.Response(answer[1], json={"error": answer[2]})


def _expected(civic_seq: list[tuple], token_seq: list[tuple]) -> tuple[str, int, int]:
    """The oracle: ("issued"|"refused", civic requests made, token requests made)."""
    for i, a in enumerate(civic_seq):
        if a[0] == "refused":
            return "refused", i + 1, 0
        if a[0] in ("issued", "already"):
            for j, b in enumerate(token_seq):
                if b[0] == "refused":
                    return "refused", i + 1, j + 1
                if b[0] == "ok":
                    return "issued", i + 1, j + 1
    raise AssertionError("sequences always end in a final answer")


@seed(SEED)
@SETTINGS
@given(st.lists(civic_waits, max_size=8), civic_finals, st.lists(token_waits_s, max_size=5), token_finals)
def test_p_enroll_02_waits_on_what_time_can_fix_and_stops_only_on_a_refusal(
    tmp_path_factory, waits, final, token_waits, token_final,
) -> None:
    """P-ENROLL-02: pending approval, a busy Grid (429/5xx, even an HTML error page) and an
    unreachable Grid never stop enrolment — the Brain asks again; only a refusal stops it, and
    then nothing is cached; a Civic-DID is returned (and cached) only after the Grid issued it
    and accepted the token key."""
    civic_seq = [*waits, final]
    token_seq = [*token_waits, token_final]
    data = tmp_path_factory.mktemp("brain")
    key = enrollment.load_or_create_brain_key(str(data))
    calls = {"civic": 0, "token": 0}

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/civic-did/request"):
            calls["civic"] += 1
            return _respond(civic_seq[calls["civic"] - 1], request)
        calls["token"] += 1
        return _respond(token_seq[calls["token"] - 1], request)

    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            return await enrollment.enroll(grid_url="http://grid", nous_did="did:noesis:nous:june",
                                           data_dir=str(data), key=key, client=client, poll_seconds=0)

    outcome, civic_calls, token_calls = _expected(civic_seq, token_seq)
    if outcome == "refused":
        with pytest.raises(enrollment.EnrollmentError):
            asyncio.run(run())
        assert enrollment.load_cached_civic_did(str(data)) is None
    else:
        assert asyncio.run(run()) == CIVIC
        assert enrollment.load_cached_civic_did(str(data)) == CIVIC
    assert (calls["civic"], calls["token"]) == (civic_calls, token_calls)


@seed(SEED)
@SETTINGS
@given(st.integers(100, 599), st.one_of(st.none(), st.text(max_size=12)), st.one_of(st.none(), st.text(max_size=12)))
def test_p_enroll_02_classify(status: int, error, civic) -> None:
    body = {k: v for k, v in (("error", error), ("civic_did", civic)) if v is not None}
    outcome, detail = enrollment.classify(status, body)
    if status in (201, 409) and isinstance(civic, str):
        assert (outcome, detail) == ("issued", civic)
    elif (status == 403 and error == "portal_approval_required") or status == 429 or 500 <= status <= 599:
        assert outcome == "wait"
    else:
        assert outcome == "refused"


def test_p_enroll_01_shared_fixture() -> None:
    """The Mac app (NousID) checks the same file, so the two sides cannot drift."""
    import json
    fixture = json.loads((Path(__file__).resolve().parents[1] / "fixtures/nous-id-cases.json").read_text())
    for case in fixture["cases"]:
        if case["did"] is None:
            with pytest.raises(ValueError):
                default_nous_did(case["name"])
        else:
            assert default_nous_did(case["name"]) == case["did"]

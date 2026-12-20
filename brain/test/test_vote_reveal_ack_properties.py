"""P-GOALACK-01/02: wire acknowledgments and refusal-log privacy on generated responses."""
import os
from types import SimpleNamespace
from unittest.mock import patch

import httpx
import pytest
from hypothesis import given, seed, settings, strategies as st

from noesis_brain.wire import client as wire
from test.test_vote_reveal import reserved_ballot

SEED = int(os.environ.get("PBT_SEED") or "1729")
CASES = int(os.environ.get("PBT_CASES") or "10000")


@pytest.fixture(scope="module", autouse=True)
def _print_seed(pytestconfig):
    pytestconfig.get_terminal_writer().line(f"[P-GOALACK-01/02] seed={SEED} cases={CASES}")


@st.composite
def responses(draw):
    status = draw(st.one_of(st.just(409), st.integers(100, 599)))
    whitespace = draw(st.text(alphabet=" \t\r\n", max_size=7))
    marker = draw(st.text(alphabet="abcdefghijklmnopqrstuvwxyz0123456789", min_size=6, max_size=24))
    escaped_key = draw(st.booleans())
    escaped_value = draw(st.booleans())
    key = r'"\u0065rror"' if escaped_key else '"error"'
    value = r'"already_\u0072evealed"' if escaped_value else '"already_revealed"'
    exact = f"{whitespace}{{{whitespace}{key}{whitespace}:{whitespace}{value}{whitespace}}}{whitespace}"
    kind = draw(st.sampled_from([
        "exact", "duplicate", "extra", "different", "nested", "array", "pair_array",
        "trailing", "malformed", "utf16", "bom", "invalid_utf8",
    ]))
    if kind == "exact":
        body = exact.encode()
    elif kind == "duplicate":
        body = f'{{{key}:{value},"error":{value}}}'.encode()
    elif kind == "extra":
        body = f'{{{key}:{value},"{marker}":0}}'.encode()
    elif kind == "different":
        body = draw(st.sampled_from([b'{"error":"civic_did_frozen"}', f'{{"error":"{marker}"}}'.encode()]))
    elif kind == "nested":
        body = f'{{"error":{exact}}}'.encode()
    elif kind == "array":
        body = f"[{exact}]".encode()
    elif kind == "pair_array":
        body = f"[[{key},{value}]]".encode()
    elif kind == "trailing":
        body = f"{exact}{marker}".encode()
    elif kind == "malformed":
        body = b"!" + draw(st.binary(max_size=64))
    elif kind == "utf16":
        body = exact.encode("utf-16")
    elif kind == "bom":
        body = b"\xef\xbb\xbf" + exact.encode()
    else:
        body = b"\xff" + exact.encode()
    return status, body, 200 <= status < 300 or (status == 409 and kind == "exact")


def run(coro):
    """The fixture transport resolves each request immediately, so no loop is necessary."""
    try:
        coro.send(None)
    except StopIteration as done:
        return done.value
    raise AssertionError("scripted HTTP request unexpectedly suspended")


@seed(SEED)
@settings(max_examples=CASES, deadline=None, database=None)
@given(responses())
def test_p_goalack_01_02_wire_response_and_log_privacy(case):
    """Run the actual client against responses with generated encodings, shapes and statuses."""
    status, body, acknowledged = case

    async def post(url, *, json, headers):
        assert url.endswith("/api/v1/governance/proposals/fixture/ballots/reveal")
        assert json == {"choice": "yes", "nonce": "ab" * 16}
        assert headers == {"Authorization": "Bearer fixture"}
        return httpx.Response(status, content=body)

    client = wire.GridWireClient(
        grid_url="https://grid.test",
        token_manager=SimpleNamespace(get_valid_token=lambda: "fixture"),
        brain_did="did:noesis:fixture",
    )
    client._client = SimpleNamespace(post=post)
    with patch.object(wire.log, "warning") as warning:
        assert run(client.reveal_ballot(*reserved_ballot("fixture", "yes", "ab" * 16))) is acknowledged
        if acknowledged:
            warning.assert_not_called()
        else:
            warning.assert_called_once_with("[Brain] reveal refused: status=%s", status)

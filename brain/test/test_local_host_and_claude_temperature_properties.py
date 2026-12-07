"""Property tests: where the Brain's operator API listens (P-BRAINHOST-01) and Claude models
that refuse `temperature` (P-CLAUDETEMP-01). Generated inputs only. The same IDs mark the Lean
theorems in verification/lean/Verification/LocalBrain.lean and the TLA+ spec
verification/tla/ClaudeTemperature.tla.

What runs for real: http_host_from_env, BrainHttpServer on real sockets, and
ClaudeAdapter.generate / generate_with_tools against a fake Anthropic client that plays a
generated model (takes `temperature` or refuses it) and generated other failures.

Seed: set PBT_SEED to repeat a run; it is printed in the test header either way.
Cases per property: PBT_CASES (default 1000).
"""
from __future__ import annotations

import asyncio
import os
import random
import socket
from types import SimpleNamespace

import pytest
from hypothesis import HealthCheck, given, seed, settings
from hypothesis import strategies as st

from noesis_brain.http.server import LOCAL_ONLY_HOST, BrainHttpServer, http_host_from_env
from noesis_brain.llm.base import LLMError
from noesis_brain.llm.claude import ClaudeAdapter, rejects_temperature
from noesis_brain.llm.types import GenerateOptions

SEED = int(os.environ.get("PBT_SEED") or random.SystemRandom().randrange(2**32))
CASES = int(os.environ.get("PBT_CASES") or 1000)
SETTINGS = settings(max_examples=CASES, deadline=None, suppress_health_check=[HealthCheck.too_slow])
print(f"[test_local_host_and_claude_temperature_properties] PBT_SEED={SEED} PBT_CASES={CASES}")


@seed(SEED)
@SETTINGS
@given(st.one_of(st.none(), st.text(max_size=20), st.sampled_from(["", " ", "\t", "0.0.0.0", " 0.0.0.0 ", "::1"])))
def test_p_brainhost_01_unset_means_this_machine_only(value) -> None:
    """P-BRAINHOST-01: with BRAIN_HTTP_HOST unset or blank the API listens on 127.0.0.1;
    only an explicit value (the container's 0.0.0.0) widens it."""
    host = http_host_from_env(value)
    if value is None or not value.strip():
        assert host == LOCAL_ONLY_HOST == "127.0.0.1"
    else:
        assert host == value.strip()


def _lan_address() -> str | None:
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("192.0.2.1", 9))  # no packet is sent; picks the outward interface
        addr = s.getsockname()[0]
    except OSError:
        return None
    finally:
        s.close()
    return None if addr.startswith("127.") else addr


def _connects(host: str, port: int) -> bool:
    try:
        with socket.create_connection((host, port), timeout=1):
            return True
    except OSError:
        return False


def test_p_brainhost_01_real_socket_default_is_not_reachable_from_the_network() -> None:
    lan = _lan_address()
    if lan is None:
        pytest.skip("no non-loopback IPv4 address on this machine")

    async def run() -> tuple[bool, bool]:
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            port = s.getsockname()[1]
        server = BrainHttpServer(handler=SimpleNamespace(), secret="x", port=port,
                                 host=http_host_from_env(None))
        await server.start()
        try:
            loop = asyncio.get_running_loop()
            local = await loop.run_in_executor(None, _connects, "127.0.0.1", port)
            network = await loop.run_in_executor(None, _connects, lan, port)
        finally:
            await server.stop()
        return local, network

    local, network = asyncio.run(run())
    assert local, "this Mac reaches its own Brain"
    assert not network, "the Brain is not reachable on the network address"


class _ApiError(Exception):
    def __init__(self, status: int, message: str) -> None:
        super().__init__(f"Error code: {status} - {message}")
        self.status_code = status


class _FakeMessages:
    """A generated model: takes `temperature` or refuses it; may also fail for other reasons."""

    def __init__(self, refuses_temperature: bool, failures: list[str]) -> None:
        self.refuses = refuses_temperature
        self.failures = failures  # per call: "none" | "overloaded" | "bad_request"
        self.calls: list[dict] = []

    async def create(self, **kwargs):
        self.calls.append(kwargs)
        fail = self.failures[len(self.calls) - 1] if len(self.calls) <= len(self.failures) else "none"
        if fail == "overloaded":
            raise _ApiError(529, "overloaded_error")
        if fail == "bad_request":
            raise _ApiError(400, "messages: field required")
        if self.refuses and "temperature" in kwargs:
            raise _ApiError(400, "`temperature` is deprecated for this model.")
        return SimpleNamespace(content=[SimpleNamespace(type="text", text="hi")],
                               usage=SimpleNamespace(input_tokens=1, output_tokens=1))


@seed(SEED)
@SETTINGS
@given(st.booleans(), st.lists(st.sampled_from(["none", "none", "none", "overloaded", "bad_request"]), max_size=12),
       st.lists(st.booleans(), min_size=1, max_size=5))
def test_p_claudetemp_01_refused_temperature_is_dropped_once_and_nothing_else_changes(
    refuses: bool, failures: list[str], with_tools: list[bool],
) -> None:
    """P-CLAUDETEMP-01: a model that takes `temperature` always gets it; a model that refuses it
    gets one retry without it, after which it is never sent again; any other failure is
    reported, never retried; every call is otherwise unchanged."""
    adapter = ClaudeAdapter(model="claude-sonnet-5-5", api_key="test")
    fake = _FakeMessages(refuses, failures)
    adapter._client = SimpleNamespace(messages=fake)  # type: ignore[assignment]
    opts = GenerateOptions(temperature=0.7, max_tokens=64)

    async def one(tools: bool):
        if tools:
            return await adapter.generate_with_tools([{"role": "user", "content": "x"}], [], opts)
        return await adapter.generate("x", opts)

    retries = 0
    for tools in with_tools:
        before = len(fake.calls)
        try:
            asyncio.run(one(tools))
            ok = True
        except LLMError:
            ok = False
        made = fake.calls[before:]
        assert 1 <= len(made) <= 2
        if len(made) == 2:  # the one retry: same call, minus temperature
            retries += 1
            assert "temperature" in made[0] and "temperature" not in made[1]
            assert {k: v for k, v in made[0].items() if k != "temperature"} == made[1]
        for call in made:
            if not refuses:
                assert call["temperature"] == 0.7, "a model that takes temperature always gets it"
        if ok:
            assert made[-1].get("temperature") == (None if refuses else 0.7)
    assert retries <= 1, "the refusal is remembered: at most one retry per adapter"
    if adapter._omit_temperature:
        assert refuses


@seed(SEED)
@SETTINGS
@given(st.integers(100, 599), st.text(max_size=40))
def test_p_claudetemp_01_only_a_400_about_temperature_counts(status: int, text: str) -> None:
    err = _ApiError(status, text)
    assert rejects_temperature(err) == (status == 400 and "temperature" in str(err).lower())
    assert not rejects_temperature(Exception("temperature"))  # no status: not an API refusal

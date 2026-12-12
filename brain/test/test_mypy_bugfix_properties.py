"""Property-based tests for defects surfaced while driving brain/src mypy to 0.

Properties verified:
  - P-BRAINRPC-01: RPCServer dispatches both synchronous handlers
    (brain.scheduleReminder, brain.scheduleTask) and asynchronous handlers
    (brain.getState, custom async) over JSON-RPC 2.0 requests and notifications
    without raising TypeError on non-awaitable return values.
  - P-HERMESSOUL-01: _build_nous_soul renders identity and all six
    PersonalityDimension numeric scores for any Psyche without AttributeError.
  - P-OBSLEARN-01: ObservationalLearner._extract_skill works with both real
    LLMAdapter instances (generate()) and legacy .complete() stub callers,
    enforcing the >= 20 char floor and <= 800 char cap.
"""

from __future__ import annotations

import asyncio
import json
import os
from typing import Any

from hypothesis import HealthCheck, given, settings
from hypothesis import strategies as st

from noesis_brain.__main__ import create_brain_app
from noesis_brain.hermes.handler import _build_nous_soul
from noesis_brain.learning.observational import ObservationalLearner
from noesis_brain.llm.base import LLMAdapter
from noesis_brain.llm.types import GenerateOptions, LLMResponse
from noesis_brain.memory.sqlite_store import MemoryStore
from noesis_brain.psyche.types import (
    CommunicationStyle,
    LEVEL_MAP,
    PersonalityDimension,
    PersonalityProfile,
    Psyche,
)
from noesis_brain.rpc.types import ERR_INTERNAL
from noesis_brain.skills.store import SkillStore

_PBT_SEED = int(os.environ.get("NOESIS_PBT_SEED", "20261214"))
print(f"[mypy-bugfix-pbt] seed={_PBT_SEED} max_examples=1000")


class _StubAdapter(LLMAdapter):
    """Real LLMAdapter subclass implementing generate() (no .complete() method)."""

    def __init__(self, reply: str) -> None:
        self._reply = reply
        self.last_options: GenerateOptions | None = None

    @property
    def provider_name(self) -> str:
        return "stub_adapter"

    async def is_available(self) -> bool:
        return True

    async def list_models(self) -> list[str]:
        return ["stub"]

    async def generate(
        self,
        prompt: str,
        options: GenerateOptions | None = None,
    ) -> LLMResponse:
        self.last_options = options
        return LLMResponse(text=self._reply, model="stub", provider="stub_adapter")


class _LegacyCompleteStub:
    """Legacy test stub implementing .complete() rather than LLMAdapter.generate()."""

    def __init__(self, reply: str) -> None:
        self._reply = reply

    async def complete(self, prompt: str, *, max_tokens: int = 120) -> str:
        return self._reply


_LEVELS = st.sampled_from(["low", "medium", "high"])
_SAFE_TEXT = st.text(
    alphabet=st.characters(whitelist_categories=("Lu", "Ll", "Nd", "Zs"), min_codepoint=32, max_codepoint=126),
    min_size=1,
    max_size=40,
).map(lambda s: s.strip() or "Nous")


@settings(
    max_examples=1000,
    deadline=None,
    derandomize=False,
    suppress_health_check=[HealthCheck.too_slow],
)
@given(
    note=st.text(min_size=0, max_size=30),
    has_due=st.booleans(),
    due_tick=st.integers(min_value=1, max_value=500),
    req_id=st.one_of(st.none(), st.integers(min_value=1, max_value=999)),
    method=st.sampled_from([
        "brain.scheduleReminder",
        "brain.scheduleTask",
        "brain.getState",
        "brain.doesNotExist",
    ]),
)
def test_p_brainrpc_01_sync_and_async_rpc_dispatch(
    note: str,
    has_due: bool,
    due_tick: int,
    req_id: int | None,
    method: str,
) -> None:
    """P-BRAINRPC-01: create_brain_app's RPCServer dispatches sync & async methods cleanly."""
    app = create_brain_app(
        nous_name="pbt",
        config_data={
            "identity": {
                "name": "PbtNous",
                "archetype": "Verifier",
            },
            "personality": {},
            "values": ["truth"],
        },
    )

    if method == "brain.scheduleReminder":
        params: dict[str, Any] = {"note": note}
        if has_due:
            params["due_tick"] = due_tick
    elif method == "brain.scheduleTask":
        params = {"kind": "remember", "payload": {"note": note}}
        if has_due:
            params["due_tick"] = due_tick
    else:
        params = {}

    envelope: dict[str, Any] = {"jsonrpc": "2.0", "method": method, "params": params}
    if req_id is not None:
        envelope["id"] = req_id

    # Notifications to unknown methods raise ValueError inside fire-and-forget;
    # requests with an id always catch and return an RPCResponse dict.
    if req_id is None and method == "brain.doesNotExist":
        return

    raw = json.dumps(envelope).encode("utf-8")
    resp = asyncio.run(app.rpc._process_line(raw))

    if req_id is None:
        assert resp is None
    elif method == "brain.doesNotExist":
        assert resp is not None
        assert resp["id"] == req_id
        assert resp["error"]["code"] == ERR_INTERNAL
    elif method == "brain.scheduleReminder":
        assert resp is not None
        assert resp["id"] == req_id
        assert "error" not in resp
        expected_ok = bool(note.strip()) and has_due
        assert resp["result"]["ok"] is expected_ok
    elif method == "brain.scheduleTask":
        assert resp is not None
        assert resp["id"] == req_id
        assert "error" not in resp
        # In-memory default create_brain_app has no data_dir task queue unless configured,
        # or validates kind & due_tick cleanly as a synchronous dict result.
        assert isinstance(resp["result"]["ok"], bool)
    elif method == "brain.getState":
        assert resp is not None
        assert resp["id"] == req_id
        assert "error" not in resp
        assert resp["result"]["name"] == "PbtNous"


@settings(max_examples=1000, deadline=None)
@given(
    name=_SAFE_TEXT,
    archetype=st.one_of(st.just(""), _SAFE_TEXT),
    grid_name=_SAFE_TEXT,
    location=_SAFE_TEXT,
    openness=_LEVELS,
    conscientiousness=_LEVELS,
    extraversion=_LEVELS,
    agreeableness=_LEVELS,
    resilience=_LEVELS,
    ambition=_LEVELS,
    style=st.sampled_from(list(CommunicationStyle)),
)
def test_p_hermessoul_01_builds_soul_for_any_psyche(
    name: str,
    archetype: str,
    grid_name: str,
    location: str,
    openness: str,
    conscientiousness: str,
    extraversion: str,
    agreeableness: str,
    resilience: str,
    ambition: str,
    style: CommunicationStyle,
) -> None:
    """P-HERMESSOUL-01: _build_nous_soul renders identity and all 6 dimensions without AttributeError."""
    profile = PersonalityProfile(
        openness=openness,
        conscientiousness=conscientiousness,
        extraversion=extraversion,
        agreeableness=agreeableness,
        resilience=resilience,
        ambition=ambition,
    )
    psyche = Psyche(
        name=name,
        archetype=archetype,
        personality=profile,
        values=["rigor"],
        communication_style=style,
    )
    soul = _build_nous_soul(psyche, grid_name, location)
    assert f"You are {name}," in soul
    if archetype:
        assert f"{archetype} — a Nous named {name}." in soul
    else:
        assert f"A Nous named {name}." in soul
    for dim in PersonalityDimension:
        expected_num = round(LEVEL_MAP[profile.get_level(dim)], 2)
        assert f"{dim.value}={expected_num}" in soul


@settings(
    max_examples=1000,
    deadline=None,
    suppress_health_check=[HealthCheck.too_slow],
)
@given(
    use_real_adapter=st.booleans(),
    raw_reply=st.text(
        alphabet=st.characters(whitelist_categories=("Lu", "Ll", "Zs"), min_codepoint=32, max_codepoint=122),
        min_size=0,
        max_size=950,
    ),
)
def test_p_obslearn_01_extract_skill_adapter_and_stub(
    use_real_adapter: bool,
    raw_reply: str,
) -> None:
    """P-OBSLEARN-01: ObservationalLearner._extract_skill works on both LLMAdapter and .complete() stubs."""
    mem = MemoryStore(":memory:")
    skills = SkillStore(mem._conn)
    caller: Any = _StubAdapter(raw_reply) if use_real_adapter else _LegacyCompleteStub(raw_reply)
    learner = ObservationalLearner(store=mem, skill_store=skills, llm=caller, my_name="Tester")

    extracted = asyncio.run(
        learner._extract_skill(
            buyer_did="did:noesis:nous:buyer",
            seller_did="did:noesis:nous:seller",
            item="compute_hours",
            tick=42,
            llm=caller,
        )
    )
    stripped = raw_reply.strip()
    if len(stripped) < 20:
        assert extracted is None
    else:
        assert extracted == stripped[:800]
        assert 20 <= len(extracted) <= 800
    if use_real_adapter:
        assert isinstance(caller, _StubAdapter)
        assert caller.last_options is not None
        assert caller.last_options.max_tokens == 120

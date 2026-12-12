"""Property-based tests for Brain Grid-join startup token minting & settings fetch.

Property: P-BRAINSTART-01
Exercises the real `create_brain_app_from_env()` and real `TokenManager` across generated
DIDs, clock timestamps, PQ/KEM binding outcomes, and Grid `local_ai` settings payloads.
"""
from __future__ import annotations

import asyncio
import base64
import json
import os
import tempfile
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from hypothesis import given, seed, settings, strategies as st

from noesis_brain import __main__ as main_mod
from noesis_brain.crypto import suite
from noesis_brain.wire import enrollment
from noesis_brain.wire.token_manager import (
    ROTATE_BEFORE_EXPIRY_SECONDS,
    TOKEN_TTL_SECONDS,
    TokenManager,
)

SEED = int(os.environ.get("PBT_SEED", "20261212"))
CASES = int(os.environ.get("PBT_RUNS", "1000"))
print(f"startup-token properties: PBT_SEED={SEED} PBT_RUNS={CASES}")

SETTINGS = settings(max_examples=CASES, deadline=None)

nous_dids = st.from_regex(r"did:noesis:nous:[a-z0-9][a-z0-9_\-]{0,15}", fullmatch=True)
civic_dids = st.from_regex(r"did:civic:noesis:[a-z0-9]{1,16}", fullmatch=True)
model_names = st.sampled_from(["qwen3:4b", "qwen3:8b", "llama3.2:3b", "mistral:7b"])


def _decode_jwt_parts(compact_jws: str) -> tuple[dict[str, Any], dict[str, Any]]:
    parts = compact_jws.split(".")
    assert len(parts) == 3
    header_raw = base64.urlsafe_b64decode(parts[0] + "=" * (-len(parts[0]) % 4))
    payload_raw = base64.urlsafe_b64decode(parts[1] + "=" * (-len(parts[1]) % 4))
    return json.loads(header_raw), json.loads(payload_raw)


@seed(SEED)
@SETTINGS
@given(
    nous_did=nous_dids,
    civic_did=civic_dids,
    now=st.integers(min_value=1_700_000_000, max_value=2_000_000_000),
    elapsed=st.integers(min_value=0, max_value=TOKEN_TTL_SECONDS + 7200),
)
def test_p_brainstart_01_token_manager_get_valid_token_freshness(
    nous_did: str,
    civic_did: str,
    now: int,
    elapsed: int,
) -> None:
    """P-BRAINSTART-01: TokenManager.get_valid_token() issues or rotates whenever absent or within
    ROTATE_BEFORE_EXPIRY_SECONDS of expiry, and always returns a valid 3-part JWS outside the
    rotation window."""
    clock_now = float(now)
    with tempfile.TemporaryDirectory() as data_dir:
        key = enrollment.load_or_create_brain_key(data_dir)
    mgr = TokenManager(
        existence_did=nous_did,
        civic_did=civic_did,
        signing_key=key,
        clock=lambda: clock_now,
    )
    first = mgr.get_valid_token()
    first_hdr, first_payload = _decode_jwt_parts(first)
    assert first_hdr["kid"] == suite.kid(key)
    assert first_payload["iss"] == nous_did
    assert first_payload["sub"] == civic_did
    assert first_payload["scope"] == "brain_wire"
    assert first_payload["exp"] == now + TOKEN_TTL_SECONDS

    clock_now = float(now + elapsed)
    second = mgr.get_valid_token()
    _, second_payload = _decode_jwt_parts(second)
    if elapsed >= TOKEN_TTL_SECONDS - ROTATE_BEFORE_EXPIRY_SECONDS:
        assert second_payload["iat"] == now + elapsed
        assert second_payload["exp"] == now + elapsed + TOKEN_TTL_SECONDS
    else:
        assert second == first
    assert (now + elapsed) + ROTATE_BEFORE_EXPIRY_SECONDS < second_payload["exp"]


@seed(SEED)
@SETTINGS
@given(
    nous_did=nous_dids,
    civic_did=civic_dids,
    pq_bound=st.booleans(),
    kem_bound=st.booleans(),
    small=model_names,
    primary=model_names,
    large=model_names,
    temp=st.floats(min_value=0.0, max_value=1.5, allow_nan=False, allow_infinity=False),
    max_tok=st.integers(min_value=128, max_value=8192),
)
def test_p_brainstart_01_startup_passes_valid_token_to_settings_fetch(
    nous_did: str,
    civic_did: str,
    pq_bound: bool,
    kem_bound: bool,
    small: str,
    primary: str,
    large: str,
    temp: float,
    max_tok: int,
) -> None:
    """P-BRAINSTART-01: create_brain_app_from_env() mints a real bearer JWT via
    TokenManager.get_valid_token() and passes it to _fetch_operator_settings before
    constructing the Brain app with the fetched 3-tier settings."""
    captured: dict[str, Any] = {}

    class _StopAfterCreate(Exception):
        pass

    async def fake_fetch(grid_url: str, token: str) -> dict[str, Any]:
        captured["grid_url"] = grid_url
        captured["token"] = token
        return {
            "local_ai": {
                "small_model": small,
                "primary_model": primary,
                "large_model": large,
                "temperature": temp,
                "max_tokens": max_tok,
            }
        }

    def fake_create_brain_app(**kwargs: Any) -> MagicMock:
        captured["app_kwargs"] = kwargs
        raise _StopAfterCreate

    with tempfile.TemporaryDirectory() as data_dir:
        env = {
            "GRID_URL": "https://grid.example.com",
            "CIVIC_DID": civic_did,
            "NOUS_DID": nous_did,
            "BRAIN_DATA_DIR": data_dir,
            "LLM_PROVIDER": "ollama",
        }
        with (
            patch.dict(os.environ, env, clear=False),
            patch(
                "noesis_brain.wire.enrollment.bind_pq_key",
                new=AsyncMock(return_value=pq_bound),
            ),
            patch(
                "noesis_brain.wire.enrollment.bind_kem_key",
                new=AsyncMock(return_value=kem_bound),
            ),
            patch.object(main_mod, "_fetch_operator_settings", side_effect=fake_fetch),
            patch.object(main_mod, "create_brain_app", side_effect=fake_create_brain_app),
        ):
            with pytest.raises(_StopAfterCreate):
                asyncio.run(main_mod.create_brain_app_from_env())

        stored_ed = enrollment.load_or_create_brain_key(data_dir)
        stored_pq = enrollment.load_or_create_pq_key(data_dir)

    assert captured["grid_url"] == "https://grid.example.com"
    hdr, payload = _decode_jwt_parts(captured["token"])
    assert payload["iss"] == nous_did
    assert payload["sub"] == civic_did
    assert payload["scope"] == "brain_wire"
    if pq_bound:
        assert hdr["alg"] == "ML-DSA-44"
        assert hdr["kid"] == suite.pq_kid(stored_pq)
    else:
        assert hdr["alg"] == "EdDSA"
        assert hdr["kid"] == suite.kid(stored_ed)
    assert captured["app_kwargs"]["small_model_override"] == small
    assert captured["app_kwargs"]["primary_model_override"] == primary
    assert captured["app_kwargs"]["large_model_override"] == large
    assert captured["app_kwargs"]["max_tokens_override"] == max_tok

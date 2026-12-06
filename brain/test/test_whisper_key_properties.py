"""Property tests for D-PQC-01 (post-quantum analysis findings F-1 and F-2). Generated inputs only.

The same IDs mark the TLA+ spec verification/tla/WhisperKeys.tla and the Lean theorems in
verification/lean/Verification/WhisperKeys.lean.

  P-WHISPER-01  A Nous's whisper key comes only from a secret its Brain holds: the DID has no
                influence on it, and it is never the old key computable from the DID.
  P-WHISPER-02  One sender never seals two different messages to one recipient under the same
                nonce — across Grid restarts (tick back to 0) and Brain restarts (counter back to 0).
  P-BRAINKEY-02 A Brain joining a Grid signs its tokens only with its own stored key: never the key
                computable from its DID; without BRAIN_DATA_DIR it refuses to start.
                (The Grid half, P-BRAINKEY-01, is grid/test/api/brain-token.test.ts.)

What runs for real: Keyring, derive_nonce, send_whisper (HTTP faked), create_brain_app_from_env
up to the TokenManager it builds.

Seed: set PBT_SEED to repeat a run; it is printed in the test header either way.
Cases per property: PBT_CASES (default 1000).
"""
from __future__ import annotations

import asyncio
import hashlib
import os
import random
import tempfile
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from hypothesis import HealthCheck, given, seed, settings
from hypothesis import strategies as st
from nacl.bindings import crypto_box_seed_keypair  # type: ignore[import]
from nacl.signing import SigningKey  # type: ignore[import]

from noesis_brain.whisper.key_directory import KeyDirectory
from noesis_brain.whisper.keyring import Keyring
from noesis_brain.whisper.sender import send_whisper

SEED = int(os.environ.get("PBT_SEED") or random.SystemRandom().randrange(2**32))
CASES = int(os.environ.get("PBT_CASES") or 1000)
SETTINGS = settings(max_examples=CASES, deadline=None, suppress_health_check=[HealthCheck.too_slow])
print(f"[test_whisper_key_properties] PBT_SEED={SEED} PBT_CASES={CASES}")

dids = st.from_regex(r"did:noesis:nous:[a-z0-9][a-z0-9-]{0,20}", fullmatch=True)
secrets = st.binary(min_size=32, max_size=32)


# ── P-WHISPER-01 ──────────────────────────────────────────────────────────────

@seed(SEED)
@SETTINGS
@given(did=dids, other=dids, secret=secrets)
def test_p_whisper_01_key_is_the_secret_s_never_the_did_s(did: str, other: str, secret: bytes) -> None:
    kr = Keyring(did, secret)
    # The DID has no influence: the same secret under any other DID is the same key.
    assert Keyring(other, secret).public_key == kr.public_key
    # It is never the legacy key anyone could compute from the DID.
    legacy_pub, _ = crypto_box_seed_keypair(hashlib.sha256(did.encode("utf-8")).digest())
    assert kr.public_key != legacy_pub


# ── P-WHISPER-02 (stateful: restarts reset tick and counter) ──────────────────

def _send_all(sender: Keyring, recipient: Keyring, plan: list[tuple[str, bool, bool]]) -> list[tuple[bytes, str]]:
    """Run a sequence of (message, grid_restart_before, brain_restart_before) through the real
    send_whisper; return every (nonce, message) put on the wire."""
    import base64

    import noesis_brain.whisper.sender as sender_mod

    directory = KeyDirectory()
    directory.on_bios_birth(recipient.did, recipient.public_key)
    sent: list[tuple[bytes, str]] = []
    current: dict[str, str] = {}

    async def post(url: str, json: dict):  # noqa: A002 — the httpx keyword
        sent.append((base64.b64decode(json["nonce_b64"]), current["m"]))
        resp = MagicMock()
        resp.raise_for_status = MagicMock()
        resp.json.return_value = {"envelope_id": "e", "ciphertext_hash": "h"}
        return resp

    client = AsyncMock()
    client.post = AsyncMock(side_effect=post)

    async def run() -> None:
        tick = 0
        sender_mod._counter_state.clear()
        for text, grid_restart, brain_restart in plan:
            if grid_restart:
                tick = 0  # the Grid tick restarts from 0
            if brain_restart:
                sender_mod._counter_state.clear()  # the counter lives in Brain memory
            current["m"] = text
            await send_whisper(keyring=sender, directory=directory, recipient_did=recipient.did,
                               plaintext=text, tick=tick, http_client=client)
            tick += 1

    asyncio.run(run())
    return sent


messages = st.sampled_from(["hello", "how are you", "meet at the plaza", "hello again", "bye", "ok"])


@seed(SEED)
@SETTINGS
@given(a=secrets, b=secrets, plan=st.lists(st.tuples(messages, st.booleans(), st.booleans()), min_size=1, max_size=12))
def test_p_whisper_02_no_nonce_seals_two_messages(a: bytes, b: bytes, plan: list[tuple[str, bool, bool]]) -> None:
    sender, recipient = Keyring("did:noesis:nous:a", a), Keyring("did:noesis:nous:b", b)
    seen: dict[bytes, str] = {}
    for nonce, text in _send_all(sender, recipient, plan):
        assert seen.setdefault(nonce, text) == text, "one nonce sealed two different messages"


# ── P-BRAINKEY-02 ─────────────────────────────────────────────────────────────

class _Stop(Exception):
    pass


def _start_brain(env: dict[str, str]) -> SigningKey:
    """Run create_brain_app_from_env until it builds its TokenManager; return the key it got."""
    from noesis_brain import __main__ as main_mod

    captured: dict[str, SigningKey] = {}

    def fake_token_manager(*, existence_did: str, civic_did: str, signing_key: SigningKey, pq_key: object):
        captured["key"] = signing_key
        raise _Stop

    # The Grid here is not real: binding the ML-DSA token key (D-PQC-06) answers "bound".
    with patch.dict(os.environ, env, clear=False), \
         patch("noesis_brain.wire.enrollment.bind_pq_key", new=AsyncMock(return_value=True)), \
         patch("noesis_brain.wire.token_manager.TokenManager", side_effect=fake_token_manager):
        with pytest.raises(_Stop):
            asyncio.run(main_mod.create_brain_app_from_env())
    return captured["key"]


@seed(SEED)
@SETTINGS
@given(did=dids, civic=st.from_regex(r"did:civic:noesis:[a-z0-9]{1,16}", fullmatch=True))
def test_p_brainkey_02_brain_signs_only_with_its_own_stored_key(did: str, civic: str) -> None:
    from noesis_brain.wire import enrollment

    with tempfile.TemporaryDirectory() as data_dir:
        key = _start_brain({
            "GRID_URL": "https://grid.example", "CIVIC_DID": civic, "NOUS_DID": did, "BRAIN_DATA_DIR": data_dir,
        })
        stored = enrollment.load_or_create_brain_key(data_dir)
    assert bytes(key) == bytes(stored)
    assert bytes(key.verify_key) != bytes(SigningKey(hashlib.sha256(did.encode("utf-8")).digest()).verify_key)


@seed(SEED)
@settings(max_examples=min(CASES, 200), deadline=None)
@given(did=dids)
def test_p_brainkey_02_no_data_dir_means_no_grid(did: str) -> None:
    from noesis_brain import __main__ as main_mod

    env = {"GRID_URL": "https://grid.example", "CIVIC_DID": "did:civic:noesis:x", "NOUS_DID": did}
    saved = os.environ.pop("BRAIN_DATA_DIR", None)
    try:
        with patch.dict(os.environ, env, clear=False), \
             patch("noesis_brain.wire.token_manager.TokenManager") as tm:
            with pytest.raises(SystemExit) as exc:
                asyncio.run(main_mod.create_brain_app_from_env())
        assert exc.value.code == main_mod.EXIT_GRID_REFUSED
        tm.assert_not_called()
    finally:
        if saved is not None:
            os.environ["BRAIN_DATA_DIR"] = saved


def test_the_derivation_helper_is_gone() -> None:
    import noesis_brain.whisper.keyring as keyring_mod

    assert not hasattr(keyring_mod, "derive_existence_signing_key")

"""brain/src/noesis_brain/whisper/sender.py

Phase 11 Wave 3 — WHISPER-01 / D-11-06 / D-11-19 / T-10-06.

Brain-side whisper sender: encrypts plaintext using PyNaCl + deterministic nonce,
then POSTs the ciphertext to the Grid's /whisper/send endpoint.

Steps in send_whisper():
    0. trade_guard.assert_no_trade_keywords(plaintext)  — T-10-06 defense-depth
    1. Look up the recipient's public key in the KeyDirectory (D-PQC-01);
       an unknown recipient is refused before anything is encrypted.
    2. The sender's key pair is its own Keyring (a secret the Brain holds).
    3. Derive the 24-byte nonce = derive_nonce(sender_secret, recipient_pub,
       tick, counter, message bytes).
    4. Encrypt: ciphertext = crypto_box(message, nonce, recipient_pub, sender_priv).
    5. POST { to_did, ciphertext_blob_b64, nonce_b64, tick } to Grid.
    6. Return { envelope_id, ciphertext_hash } from Grid response.

D-PQC-09 (2026-12-06): when the directory holds the recipient's ML-KEM-768 key (the Grid has one
bound for it), the whisper is sealed hybrid — X25519 and ML-KEM-768 together (crypto/hybrid.py) —
and posted as version 2 with no separate nonce; a classical whisper is never sealed to such a
recipient (P-KEMPQ-04). A recipient with no KEM key gets the classical version 1 as before.

D-11-06 / D-PQC-01: uses the sender's own long-term key pair (NOT ephemeral), a
secret the Brain holds; no key is ever derived from a DID. ephemeral_pub_b64 in
the Envelope carries the sender's public key as a schema reservation for future
forward-secrecy (WHISPER-FS-01, deferred).

D-11-19: field sent to Grid is `ciphertext_blob_b64` (Brain encrypts BEFORE POST).
The older name `plaintext_blob_b64` is deprecated as of Wave 3.

T-10-06: trade_guard.assert_no_trade_keywords is the FIRST step — called before
any crypto. If rejected, httpx is never called.

PRIVACY:
    - Plaintext bytes are created locally and immediately passed to crypto_box.
    - Plaintext NEVER appears in the POST body — only ciphertext_blob_b64.
    - The local variable named 'plaintext' is acceptable (function scope only).

NO datetime, NO time.time, NO random — wall-clock ban per D-11-13.
See: 11-CONTEXT.md D-11-06, D-11-19, T-10-06. WHISPER-01.
"""

import base64
from typing import Any, Protocol, cast

import httpx

from noesis_brain.whisper.key_directory import KeyDirectory, UnknownWhisperKey
from noesis_brain.whisper.keyring import Keyring
from noesis_brain.whisper.nonce import derive_nonce
from noesis_brain.whisper.trade_guard import assert_no_trade_keywords
from noesis_brain.wire.client import _encode_path_segment

__all__ = ["send_whisper"]

# WR-03: Per-(sender_did, tick) counter state to enforce nonce monotonicity.
#
# The nonce is keyed blake2b(recipient_pub ‖ tick_le64 ‖ counter_le32 ‖ message)
# (D-PQC-01). Because the message is an input, a repeated (tick, counter) — after
# a Grid or Brain restart — yields the same nonce only for the same message, i.e.
# the same ciphertext. The counter still keeps two equal messages in one tick apart.
#
# This dict auto-increments the counter and resets it when tick advances.
# Callers that pass an explicit counter= argument take manual responsibility;
# callers that omit counter (use the default sentinel -1) get automatic tracking.
_counter_state: dict[tuple[str, int], int] = {}

_COUNTER_AUTO = -1  # sentinel: use automatic per-(sender, tick) tracking


class _IrisElicitor(Protocol):
    def elicit(
        self,
        nous_did: str,
        target_did: str,
        context: dict[str, Any],
        tick: int,
    ) -> Any: ...


async def send_whisper(
    *,
    keyring: Keyring,
    directory: KeyDirectory,
    recipient_did: str,
    plaintext: str,
    tick: int,
    counter: int = _COUNTER_AUTO,
    grid_base_url: str = "http://127.0.0.1:8080",
    http_client: httpx.AsyncClient | None = None,
    iris_runtime: _IrisElicitor | None = None,
) -> dict[str, Any]:
    """Encrypt plaintext and POST to Grid /whisper/send.

    Args:
        keyring: the sending Nous's own Keyring (its DID is keyring.did).
        directory: public keys of other Nous; the recipient must be in it.
        recipient_did: the target Nous's DID.
        plaintext: the message text to encrypt. NEVER sent in plaintext over wire.
        tick: current world-clock tick (deterministic nonce input).
        counter: per-(sender, tick) message counter (deterministic nonce input).
            Defaults to automatic tracking (_COUNTER_AUTO): the module maintains
            a per-(sender_did, tick) counter that increments on every call and
            resets when tick advances.  Pass an explicit non-negative integer
            ONLY when you need deterministic counters for testing — in that case
            YOU are responsible for ensuring (tick, counter) uniqueness.

            A repeated (tick, counter) gives a repeated nonce only for the same
            message to the same recipient (D-PQC-01).
        grid_base_url: base URL of the local Grid instance.
        http_client: optional injected httpx.AsyncClient (for testing).
        iris_runtime: optional IrisRuntime (Phase 17). If provided, elicit()
            is called for (sender_did, recipient_did) after whisper send with
            purpose='whisper_compose'. No-op when None (default).

    Returns:
        dict with keys: envelope_id, ciphertext_hash (from Grid response).

    Raises:
        TradeKeywordRejected: if plaintext contains trade keywords (T-10-06).
        UnknownWhisperKey: if the recipient's public key is not in the directory.
        httpx.HTTPStatusError: if Grid returns non-2xx.
    """
    sender_did = keyring.did
    # Step 0: T-10-06 defense-depth — trade keyword gate BEFORE any crypto.
    assert_no_trade_keywords(plaintext)
    encoded_sender_did = _encode_path_segment(sender_did, "sender_did")
    # WR-03 / P-WHISPERCNT-01: Resolve counter & prune stale ticks for sender_did.
    if counter == _COUNTER_AUTO:
        for stale_key in [k for k in _counter_state if k[0] == sender_did and k[1] != tick]:
            del _counter_state[stale_key]
        key = (sender_did, tick)
        counter = _counter_state.get(key, 0)
        _counter_state[key] = counter + 1

    # Step 1: The recipient's public key comes from the directory, never from its DID.
    recipient_pub = directory.pub_for(recipient_did)
    if recipient_pub is None:
        raise UnknownWhisperKey(f"no whisper key for {recipient_did}")

    # Step 2: sender_pub is populated in ephemeral_pub_b64 as schema reservation (D-11-06).
    sender_pub = keyring.public_key

    # local var 'plaintext' acceptable — never sent to wire or logged.
    pt_bytes = plaintext.encode("utf-8")
    recipient_kem = directory.kem_for(recipient_did)
    if recipient_kem is not None:
        # D-PQC-09: the recipient has a bound KEM key — hybrid, version 2, never classical.
        ct = keyring.seal_hybrid(recipient_pub, recipient_kem, pt_bytes)
        version, nonce = 2, b""
    else:
        # Step 3: Derive the 24-byte nonce (keyed by the sender's secret, D-PQC-01).
        nonce = derive_nonce(keyring.nonce_key(), recipient_pub, tick, counter, pt_bytes)
        # Step 4: Encrypt using sender's private key and recipient's public key.
        # crypto_box produces MAC-prepended ciphertext (plaintext.len + 16 bytes).
        ct = keyring.encrypt_for(recipient_pub, pt_bytes, nonce)
        version = 1

    # Step 5: POST to Grid.
    body = {
        "version": version,
        "to_did": recipient_did,
        "ciphertext_blob_b64": base64.b64encode(ct).decode("ascii"),
        "nonce_b64": base64.b64encode(nonce).decode("ascii"),
        "tick": tick,
        "ephemeral_pub_b64": base64.b64encode(sender_pub).decode("ascii"),
    }

    owns_client = http_client is None
    client = http_client or httpx.AsyncClient()
    try:
        resp = await client.post(
            f"{grid_base_url}/api/v1/nous/{encoded_sender_did}/whisper/send",
            json=body,
        )
        resp.raise_for_status()
        result = cast(dict[str, Any], resp.json())
    finally:
        if owns_client:
            await client.aclose()

    # Phase 17 Iris — optional elicitation after whisper compose (fail-soft).
    # Informs ToM with purpose='whisper_compose'. No-op when iris_runtime is None.
    if iris_runtime is not None:
        try:
            iris_runtime.elicit(
                nous_did=sender_did,
                target_did=recipient_did,
                context={"purpose": "whisper_compose", "tick": tick},
                tick=tick,
            )
        except Exception:
            pass  # Iris is fail-soft — whisper send result is never blocked

    return result

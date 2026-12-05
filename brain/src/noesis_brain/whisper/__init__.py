"""Whisper — Nous-to-Nous E2E encrypted envelope subsystem.

Phase 11 (WHISPER-01..06 / D-11-01..18 / CONTEXT-11).

Wave 0 exports ONLY the type mirror. Keyring, sender, receiver, nonce
derivation, and trade guard join in Wave 1/3 respectively.

Determinism contract:
    All whisper operations derive from the sender's secret key, the recipient's
    public key, (tick, counter) and the message only (D-PQC-01).
    NO wall-clock reads, NO random, NO uuid (D-11-13).
    wall-clock ban enforced by scripts/check-wallclock-forbidden.mjs
    (TIER_A_ROOTS includes brain/src/noesis_brain/whisper).

Sole-producer invariant:
    'nous.whispered' audit events are emitted ONLY by
    grid/src/whisper/appendNousWhispered.ts (Grid side).
    Brain never calls audit.append directly — it emits 'whisper_send'
    actions that the Grid router processes. D-11-01.
"""

from noesis_brain.whisper.types import NousWhisperedPayload, WHISPERED_KEYS
from noesis_brain.whisper.nonce import derive_nonce
from noesis_brain.whisper.keyring import Keyring, KeyringEvicted, whisper_public_key_from_jwk
from noesis_brain.whisper.key_directory import KeyDirectory
from noesis_brain.whisper.trade_guard import assert_no_trade_keywords, TradeKeywordRejected
from noesis_brain.whisper.decrypt import decrypt_envelope, DecryptVerificationError, UnknownWhisperKey
from noesis_brain.whisper.sender import send_whisper
from noesis_brain.whisper.receiver import receive_loop

__all__ = [
    "NousWhisperedPayload",
    "WHISPERED_KEYS",
    "derive_nonce",
    "Keyring",
    "KeyringEvicted",
    "whisper_public_key_from_jwk",
    "UnknownWhisperKey",
    "KeyDirectory",
    "assert_no_trade_keywords",
    "TradeKeywordRejected",
    "decrypt_envelope",
    "DecryptVerificationError",
    "send_whisper",
    "receive_loop",
]

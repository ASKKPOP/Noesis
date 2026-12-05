"""Tests for brain/src/noesis_brain/whisper/decrypt.py

Phase 11 Wave 3 — WHISPER-06 / D-11-06.

Cases:
  - Round-trip: encrypt (via Keyring + derive_nonce) then decrypt_envelope → original plaintext
  - Tampered ciphertext → DecryptVerificationError or CryptoError
  - Hash mismatch → DecryptVerificationError
  - Wrong recipient key → CryptoError
  - Unknown sender (not in the directory) → UnknownWhisperKey (D-PQC-01)
"""

import base64
import hashlib

import pytest
from nacl.exceptions import CryptoError  # type: ignore[import]

from noesis_brain.whisper.decrypt import decrypt_envelope, DecryptVerificationError
from noesis_brain.whisper.key_directory import UnknownWhisperKey

from .keys import ALICE, BOB, CAROL, directory, keyring, make_envelope


def test_round_trip_encrypt_decrypt():
    """Encrypt as Alice → Bob, decrypt as Bob → original plaintext returned."""
    original = "Hello Bob, this is a secret whisper."
    envelope = make_envelope(ALICE, BOB, original, tick=10, counter=0)
    result = decrypt_envelope(envelope, keyring=keyring(BOB), directory=directory(ALICE))
    assert result == original


def test_round_trip_different_messages():
    """Multiple distinct messages round-trip correctly."""
    for i, msg in enumerate(["first message", "second message", "third longer message here"]):
        envelope = make_envelope(ALICE, BOB, msg, tick=1, counter=i)
        assert decrypt_envelope(envelope, keyring=keyring(BOB), directory=directory(ALICE)) == msg


def test_tampered_ciphertext_raises():
    """Flipping a byte in ciphertext_b64 must raise DecryptVerificationError or CryptoError."""
    envelope = make_envelope(ALICE, BOB, "tamper test", tick=5, counter=0)
    ct_bytes = bytearray(base64.b64decode(envelope["ciphertext_b64"]))
    ct_bytes[0] ^= 0xFF  # Flip first byte.
    envelope["ciphertext_b64"] = base64.b64encode(bytes(ct_bytes)).decode("ascii")

    with pytest.raises((DecryptVerificationError, CryptoError)):
        decrypt_envelope(envelope, keyring=keyring(BOB), directory=directory(ALICE))


def test_forged_ciphertext_hash_raises():
    """Forged ciphertext_hash (doesn't match actual ciphertext) → DecryptVerificationError."""
    envelope = make_envelope(ALICE, BOB, "hash mismatch test", tick=3, counter=0)
    envelope["ciphertext_hash"] = "0" * 64  # Forge the hash.

    with pytest.raises(DecryptVerificationError):
        decrypt_envelope(envelope, keyring=keyring(BOB), directory=directory(ALICE))


def test_wrong_recipient_raises_crypto_error():
    """Decrypting with the wrong private key (Carol's) → CryptoError from NaCl."""
    envelope = make_envelope(ALICE, BOB, "wrong key test", tick=7, counter=0)

    with pytest.raises(CryptoError):
        decrypt_envelope(envelope, keyring=keyring(CAROL), directory=directory(ALICE))


def test_unknown_sender_is_refused():
    """D-PQC-01: a sender whose key is not in the directory is refused, never derived from its DID."""
    envelope = make_envelope(ALICE, BOB, "who are you", tick=7, counter=0)

    with pytest.raises(UnknownWhisperKey):
        decrypt_envelope(envelope, keyring=keyring(BOB), directory=directory())


def test_ephemeral_pub_b64_is_ignored():
    """decrypt_envelope takes sender_pub from the directory and ignores ephemeral_pub_b64."""
    envelope = make_envelope(ALICE, BOB, "ephemeral ignored", tick=2, counter=0)
    # Corrupt ephemeral_pub_b64 — should still decrypt successfully.
    envelope["ephemeral_pub_b64"] = base64.b64encode(b"\x00" * 32).decode("ascii")
    result = decrypt_envelope(envelope, keyring=keyring(BOB), directory=directory(ALICE))
    assert result == "ephemeral ignored"

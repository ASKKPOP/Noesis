"""brain/src/noesis_brain/whisper/decrypt.py

Phase 11 Wave 3 — WHISPER-06 / D-11-06.

Decrypts a whisper Envelope dict received from GET /api/v1/nous/:did/whispers/pending.

Steps:
    1. Verify ciphertext_hash matches the received ciphertext bytes.
    2. Look up the sender's public key in the KeyDirectory (D-PQC-01: it is
       never derived from envelope['from_did']; an unknown sender is refused).
       ephemeral_pub_b64 is reserved for future forward-secrecy — ignored here.
    3. Use our own Keyring (the recipient's secret key).
    4. Decode nonce from nonce_b64.
    5. Call nacl.bindings.crypto_box_open to decrypt ciphertext.
    6. Return plaintext UTF-8 string.

D-PQC-09 (2026-12-06): an envelope of version 2 is a hybrid whisper (X25519 + ML-KEM-768,
crypto/hybrid.py), opened with the recipient's KEM key. Once the recipient's KEM key is bound
(Keyring.kem_bound), a version-1 (classical) envelope is refused with HybridRequired.

SECURITY:
    - Raises DecryptVerificationError on hash mismatch (tampered ciphertext).
    - Raises nacl.exceptions.CryptoError on MAC failure (corrupted / wrong key).
    - Receiver catches both and drops the envelope without crashing.
    - local variable named 'plaintext' is acceptable (local scope only).
      It is NEVER logged, never returned as a wire key, never written to disk.

NO datetime, NO time.time, NO random — wall-clock ban per D-11-13.
See: 11-CONTEXT.md D-11-06. receiver.py for the call site.
"""

import base64
import hashlib
from typing import Any


from noesis_brain.whisper.key_directory import KeyDirectory, UnknownWhisperKey
from noesis_brain.whisper.keyring import HybridRequired, Keyring

__all__ = ["DecryptVerificationError", "HybridRequired", "UnknownWhisperKey", "decrypt_envelope"]


class DecryptVerificationError(Exception):
    """Raised when ciphertext_hash verification fails before decryption.

    Indicates the envelope may have been tampered with in transit.
    Receiver must drop this envelope without crashing.
    """


def decrypt_envelope(
    envelope: dict[str, Any], *, keyring: Keyring, directory: KeyDirectory
) -> str:
    """Decrypt a whisper envelope and return the plaintext string.

    Args:
        envelope: dict with keys from the Envelope wire format:
            ciphertext_b64, ciphertext_hash, nonce_b64, from_did, envelope_id.
        keyring: the recipient's own Keyring (its secret key).
        directory: public keys of other Nous.

    Returns:
        Plaintext string (UTF-8 decoded).

    Raises:
        DecryptVerificationError: if ciphertext_hash does not match the
            decoded ciphertext bytes.
        UnknownWhisperKey: if the sender's public key is not in the directory.
        nacl.exceptions.CryptoError: if NaCl MAC verification fails
            (corrupted or wrong sender key).
        HybridRequired: a version-1 envelope to a Nous whose KEM key is bound.
        noesis_brain.crypto.hybrid.HybridError: a version-2 envelope that does not open.
    """
    ct = base64.b64decode(envelope["ciphertext_b64"])

    # Step 1: Verify hash before attempting decryption.
    expected_hash = hashlib.sha256(ct).hexdigest()
    if expected_hash != envelope["ciphertext_hash"]:
        raise DecryptVerificationError(
            f"ciphertext_hash mismatch for envelope_id={envelope.get('envelope_id')}"
        )

    # Step 2: The sender's public key comes from the directory, never from its DID.
    sender_pub = directory.pub_for(envelope["from_did"])
    if sender_pub is None:
        raise UnknownWhisperKey(f"no whisper key for {envelope['from_did']}")

    if envelope.get("version", 1) == 2:
        # D-PQC-09: hybrid — the nonce comes out of the key schedule, not the envelope.
        return keyring.open_hybrid(sender_pub, ct).decode("utf-8")
    if envelope.get("version", 1) != 1:
        raise DecryptVerificationError(f"unknown envelope version {envelope.get('version')!r}")
    if keyring.kem_bound:
        raise HybridRequired(f"{keyring.did} takes only hybrid whispers")

    # Step 4: Decode nonce.
    nonce = base64.b64decode(envelope["nonce_b64"])

    # Step 5: Decrypt using our private key and the sender's public key.
    # nacl.bindings.crypto_box_open raises CryptoError on MAC failure.
    plaintext_bytes = keyring.decrypt_from(sender_pub, ct, nonce)

    # Step 6: Decode to string. (local var 'plaintext' is intentional — not a wire key)
    return plaintext_bytes.decode("utf-8")

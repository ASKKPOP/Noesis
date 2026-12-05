"""brain/src/noesis_brain/whisper/nonce.py

Phase 11 Wave 1 — D-11-13 deterministic nonce, amended by D-PQC-01 (2026-12-05).

Produces a 24-byte nonce identical to the JS side:
    grid/src/whisper/crypto.ts deriveNonce(nonceKey, recipientPub, tick, counter, data)

Formula (keyed BLAKE2b, a PRF under the sender's secret key):
    nonce_24 = blake2b(
        recipient_pub_32 || tick_le64 || counter_le32 || data,
        key=sender_secret_32, digest_size=24,
    )

Why the message is an input: a nonce may never be used twice with the same key
pair for two different messages (XSalsa20-Poly1305 then leaks their XOR). The
Grid tick restarts from 0 when the Grid restarts and the counter restarts with
the Brain, so (tick, counter) alone repeats. With the message bytes in the
input, the same nonce comes back only for the same message to the same
recipient, which then gives the same ciphertext: nothing new is revealed.
Before D-PQC-01 the key was SHA-256(DID), which anyone can compute, and the
message was not an input.

SECURITY:
    - No wall-clock reads (datetime, time.time, time.monotonic forbidden).
    - Inputs validated: key and recipient public key are 32 bytes; tick and
      counter are non-negative and fit their 8- and 4-byte fields.
    - blake2b via hashlib (stdlib) — no third-party dep.
"""
import hashlib

__all__ = ["derive_nonce"]


def derive_nonce(sender_secret: bytes, recipient_pub: bytes, tick: int, counter: int, data: bytes) -> bytes:
    """Derive the 24-byte nonce for one message.

    Args:
        sender_secret: the sender's 32-byte secret (Keyring.nonce_key()).
        recipient_pub: the recipient's 32-byte X25519 public key.
        tick: non-negative world-clock tick (< 2**64).
        counter: non-negative per-(sender, tick) counter (< 2**32).
        data: the bytes about to be encrypted.

    Raises:
        ValueError: on a key of the wrong length or an out-of-range tick/counter.
    """
    if len(sender_secret) != 32:
        raise ValueError(f"sender_secret must be exactly 32 bytes, got {len(sender_secret)}")
    if len(recipient_pub) != 32:
        raise ValueError(f"recipient_pub must be exactly 32 bytes, got {len(recipient_pub)}")
    if not 0 <= tick < 2**64:
        raise ValueError(f"tick must be in [0, 2**64), got {tick}")
    if not 0 <= counter < 2**32:
        raise ValueError(f"counter must be in [0, 2**32), got {counter}")

    buf = (
        recipient_pub
        + tick.to_bytes(8, "little")      # tick_le64 — matches JS DataView.setBigUint64(LE)
        + counter.to_bytes(4, "little")   # counter_le32 — matches JS DataView.setUint32(LE)
        + data
    )
    return hashlib.blake2b(buf, digest_size=24, key=sender_secret).digest()

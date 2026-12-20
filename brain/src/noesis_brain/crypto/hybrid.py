"""D-PQC-09 (post-quantum plan P3) — hybrid key agreement for whispers and P2P offers:
X25519 and ML-KEM-768 together, so a message stays secret while EITHER holds.

The Grid's reference (grid/src/whisper/hybrid.ts) and the Rust Brain (brain-rs/src/hybrid.rs)
compute the same bytes; fixture brain/parity/fixtures/hybrid_kem.json.

The key schedule (one key and nonce per message):

    ss_x  = X25519(my secret, their public)                 32 bytes, refused if all zero
    ss_m, ct_m = ML-KEM-768.Encaps(recipient's KEM key)     32 bytes, 1088 bytes (fresh randomness)
    info  = label || pk_a || pk_r || SHA-256(ek_r) || SHA-256(ct_m)
    key || nonce = HKDF-SHA256(salt = none, ikm = ss_x || ss_m, info, 44 bytes)
    sealed = ChaCha20-Poly1305(key, nonce, aad = magic, message)

Both shared secrets go into one HKDF extract, so whoever learns only one of them (a quantum
computer that breaks X25519, or a flaw found in ML-KEM) still learns nothing about the key. The
transcript binds both parties' keys and the KEM ciphertext; every field is fixed length, so the
concatenation is unambiguous. A key is used for one message only, so a nonce is never reused.

Whisper (label `noesis-whisper-v2`, magic `NWv2`): pk_a is the SENDER's static X25519 key, so
ss_x authenticates the sender as crypto_box did; blob = magic || ct_m || sealed.
P2P SDP (label `noesis-p2p-sdp-v2`, magic `NPv2`): pk_a is a fresh EPHEMERAL X25519 key (the
SealedBox shape); blob = magic || epk || ct_m || sealed. The Grid authenticates the sender.

Randomness (why D-11-13 still holds): ML-KEM encapsulation and the P2P ephemeral key use fresh
randomness from the operating system. D-11-13 asks that the audit chain replay byte for byte and
that nothing reads a clock: the chain keeps the hash of the bytes the sender posted and replay
never re-encrypts, and no clock is read here. The nonce no longer needs to be derived: it comes
out of the per-message key schedule, so it cannot repeat under one key.
"""

from __future__ import annotations

import hashlib

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import ChaCha20Poly1305
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from nacl.bindings import crypto_scalarmult, crypto_scalarmult_base
from nacl.exceptions import RuntimeError as NaclRuntimeError
from nacl.public import PrivateKey

from noesis_brain.crypto import suite

__all__ = [
    "HybridError",
    "WHISPER_MAGIC",
    "P2P_MAGIC",
    "combine",
    "whisper_seal",
    "whisper_seal_with",
    "whisper_open",
    "is_whisper_v2",
    "p2p_seal",
    "p2p_seal_with",
    "p2p_open",
    "is_p2p_v2",
]

WHISPER_LABEL = b"noesis-whisper-v2"
P2P_LABEL = b"noesis-p2p-sdp-v2"
WHISPER_MAGIC = b"NWv2"
P2P_MAGIC = b"NPv2"
H4_MAGIC = b"NHv1"
H4_LABEL = b"noesis-h4-telos-v1"
_X = 32
_TAG = 16
_OKM = 44


class HybridError(ValueError):
    """A hybrid blob that does not open (wrong key, tampered, malformed), or a key that is unusable."""


def _x25519(secret: bytes, public: bytes) -> bytes:
    if len(secret) != _X or len(public) != _X:
        raise HybridError("X25519 keys are 32 bytes")
    try:
        shared = crypto_scalarmult(secret, public)
    except NaclRuntimeError:
        raise HybridError("X25519 gave the all-zero secret (a low-order public key)") from None
    if shared == bytes(_X):
        raise HybridError("X25519 gave the all-zero secret (a low-order public key)")
    return shared


def combine(ss_x: bytes, ss_m: bytes, label: bytes, pk_a: bytes, pk_r: bytes, ek_r: bytes, ct_m: bytes) -> tuple[bytes, bytes]:
    """The 32-byte key and 12-byte nonce of one message (the combiner above)."""
    info = label + pk_a + pk_r + hashlib.sha256(ek_r).digest() + hashlib.sha256(ct_m).digest()
    okm = HKDF(algorithm=hashes.SHA256(), length=_OKM, salt=None, info=info).derive(ss_x + ss_m)
    return okm[:32], okm[32:]


def _check_ek(ek: bytes) -> None:
    if len(ek) != suite.KEM_PUBLIC_BYTES:
        raise HybridError("an ML-KEM-768 public key is 1184 bytes")


# ── Whispers ───────────────────────────────────────────────────────────────────────────────


def whisper_seal_with(sender_secret: bytes, recipient_pub: bytes, recipient_ek: bytes, data: bytes,
                      ss_m: bytes, ct_m: bytes) -> bytes:
    """A whisper sealed with a given encapsulation (ss_m, ct_m): the fixture's deterministic part."""
    _check_ek(recipient_ek)
    if len(ss_m) != suite.KEM_SHARED_BYTES or len(ct_m) != suite.KEM_CIPHERTEXT_BYTES:
        raise HybridError("bad encapsulation")
    sender_pub = crypto_scalarmult_base(sender_secret)
    key, nonce = combine(_x25519(sender_secret, recipient_pub), ss_m, WHISPER_LABEL,
                         sender_pub, recipient_pub, recipient_ek, ct_m)
    return WHISPER_MAGIC + ct_m + ChaCha20Poly1305(key).encrypt(nonce, data, WHISPER_MAGIC)


def whisper_seal(sender_secret: bytes, recipient_pub: bytes, recipient_ek: bytes, data: bytes) -> bytes:
    """Seal `data` from the sender (its X25519 secret) to the recipient (X25519 + ML-KEM-768)."""
    _check_ek(recipient_ek)
    ss_m, ct_m = suite.kem_encapsulate(recipient_ek)
    return whisper_seal_with(sender_secret, recipient_pub, recipient_ek, data, ss_m, ct_m)


def is_whisper_v2(blob: bytes) -> bool:
    """True when `blob` has the shape of a hybrid whisper (magic and minimum length)."""
    return blob[:4] == WHISPER_MAGIC and len(blob) >= 4 + suite.KEM_CIPHERTEXT_BYTES + _TAG


def whisper_open(recipient_secret: bytes, kem_key: suite.KemKey, sender_pub: bytes, blob: bytes) -> bytes:
    """Open a hybrid whisper with the recipient's X25519 secret and ML-KEM-768 key.

    Raises:
        HybridError: on anything but a whisper the sender sealed for this recipient.
    """
    if not is_whisper_v2(blob):
        raise HybridError("not a hybrid whisper")
    ct_m = blob[4:4 + suite.KEM_CIPHERTEXT_BYTES]
    sealed = blob[4 + suite.KEM_CIPHERTEXT_BYTES:]
    ss_m = suite.kem_decapsulate(kem_key, ct_m)
    recipient_pub = crypto_scalarmult_base(recipient_secret)
    key, nonce = combine(_x25519(recipient_secret, sender_pub), ss_m, WHISPER_LABEL,
                         sender_pub, recipient_pub, suite.kem_public_bytes(kem_key), ct_m)
    try:
        return ChaCha20Poly1305(key).decrypt(nonce, sealed, WHISPER_MAGIC)
    except InvalidTag:
        raise HybridError("hybrid whisper did not open") from None


# ── P2P SDP offers and answers ─────────────────────────────────────────────────────────────


def p2p_seal_with(ephemeral_secret: bytes, recipient_pub: bytes, recipient_ek: bytes, data: bytes,
                  ss_m: bytes, ct_m: bytes) -> bytes:
    """An SDP sealed with a given ephemeral X25519 secret and encapsulation (the fixture's part)."""
    _check_ek(recipient_ek)
    if len(ss_m) != suite.KEM_SHARED_BYTES or len(ct_m) != suite.KEM_CIPHERTEXT_BYTES:
        raise HybridError("bad encapsulation")
    epk = crypto_scalarmult_base(ephemeral_secret)
    key, nonce = combine(_x25519(ephemeral_secret, recipient_pub), ss_m, P2P_LABEL,
                         epk, recipient_pub, recipient_ek, ct_m)
    return P2P_MAGIC + epk + ct_m + ChaCha20Poly1305(key).encrypt(nonce, data, P2P_MAGIC)


def p2p_seal(recipient_pub: bytes, recipient_ek: bytes, data: bytes) -> bytes:
    """Seal `data` to the recipient (X25519 + ML-KEM-768) under a fresh ephemeral X25519 key."""
    _check_ek(recipient_ek)
    ss_m, ct_m = suite.kem_encapsulate(recipient_ek)
    return p2p_seal_with(bytes(PrivateKey.generate()), recipient_pub, recipient_ek, data, ss_m, ct_m)


def is_p2p_v2(blob: bytes) -> bool:
    """True when `blob` has the shape of a hybrid P2P blob (magic and minimum length)."""
    return blob[:4] == P2P_MAGIC and len(blob) >= 4 + _X + suite.KEM_CIPHERTEXT_BYTES + _TAG


def p2p_open(recipient_secret: bytes, kem_key: suite.KemKey, blob: bytes) -> bytes:
    """Open a hybrid P2P blob with the recipient's X25519 secret and ML-KEM-768 key.

    Raises:
        HybridError: on anything but a blob sealed for this recipient.
    """
    return _ephemeral_open(recipient_secret, kem_key, blob, P2P_MAGIC, P2P_LABEL)


def h4_open(recipient_secret: bytes, kem_key: suite.KemKey, blob: bytes) -> bytes:
    """Open only a purpose-separated H4 hybrid ciphertext."""
    return _ephemeral_open(recipient_secret, kem_key, blob, H4_MAGIC, H4_LABEL)


def _ephemeral_open(recipient_secret: bytes, kem_key: suite.KemKey, blob: bytes,
                    magic: bytes, label: bytes) -> bytes:
    if blob[:4] != magic or len(blob) < 4 + _X + suite.KEM_CIPHERTEXT_BYTES + _TAG:
        raise HybridError("invalid hybrid ciphertext")
    epk = blob[4:4 + _X]
    ct_m = blob[4 + _X:4 + _X + suite.KEM_CIPHERTEXT_BYTES]
    sealed = blob[4 + _X + suite.KEM_CIPHERTEXT_BYTES:]
    ss_m = suite.kem_decapsulate(kem_key, ct_m)
    recipient_pub = crypto_scalarmult_base(recipient_secret)
    key, nonce = combine(_x25519(recipient_secret, epk), ss_m, label,
                         epk, recipient_pub, suite.kem_public_bytes(kem_key), ct_m)
    try:
        return ChaCha20Poly1305(key).decrypt(nonce, sealed, magic)
    except InvalidTag:
        raise HybridError("hybrid P2P blob did not open") from None

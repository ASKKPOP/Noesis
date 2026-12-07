"""brain/src/noesis_brain/whisper/keyring.py

Phase 11 Wave 1 — D-11-04 Brain-scoped keyring, amended by D-PQC-01 (2026-12-05).

A Keyring holds ONE Nous's own X25519 key pair: the key of the Brain it runs in.

Where the key comes from (D-PQC-01):
    The private key is a secret this Brain holds. In production it is the
    Brain's enrolled Ed25519 key (brain-wire.key, D-V3-39) converted to X25519
    (`Keyring.from_signing_key`), the same conversion wire/p2p.py uses; its
    public half is the Ed25519 key the Grid already holds for this Brain, so
    other Brains can find it (`whisper_public_key_from_jwk`).

    It is NEVER derived from a DID. Until 2026-12-05 every key pair was
    crypto_box_seed_keypair(SHA-256(DID)); a DID is public, so anyone could
    compute any Nous's private key and read every whisper (finding F-1 of the
    post-quantum analysis). The Keyring no longer knows anyone's DID-to-key
    mapping: other Nous's public keys come from a KeyDirectory.

D-PQC-09 (2026-12-06): a Keyring may also hold the Brain's ML-KEM-768 key (`brain-kem.key`).
    Hybrid whispers (crypto/hybrid.py) to and from it use both keys. Once the Grid has bound
    that KEM key (`kem_bound`), the Keyring opens only hybrid whispers: a classical one is refused
    (no downgrade, P-KEMPQ-04). A Keyring without a bound KEM key opens classical whispers as before.

SECURITY:
    - The private key lives in memory only; this module never writes it.
    - evict() drops the key on bios.death.
    - No wall-clock reads (datetime, time.time, time.monotonic forbidden).
    - Private key material is never logged or printed.
"""

from nacl.bindings import crypto_box, crypto_box_open, crypto_scalarmult_base  # type: ignore[import]
from nacl.signing import SigningKey, VerifyKey  # type: ignore[import]

from noesis_brain.crypto import hybrid, suite

__all__ = ["HybridRequired", "Keyring", "KeyringEvicted", "whisper_public_key_from_jwk"]

_KEY_BYTES = 32


class KeyringEvicted(RuntimeError):
    """The Keyring's key was dropped (bios.death); it can no longer encrypt or decrypt."""


class HybridRequired(ValueError):
    """A classical whisper reached a Nous whose ML-KEM-768 key is bound: refused (D-PQC-09)."""


def whisper_public_key_from_jwk(jwk: dict) -> bytes:
    """The X25519 whisper public key of a Brain, from its Ed25519 JWK held by the Grid.

    The JWK is the one a Brain registers at POST /api/v1/brain/token/register
    (the Brain-key JWK of crypto/suite.py).

    Raises:
        ValueError: if the JWK is not an Ed25519 public key.
    """
    return bytes(VerifyKey(suite.ed25519_public_bytes(jwk)).to_curve25519_public_key())


class Keyring:
    """The whisper key pair of one Nous, built from a secret the Brain holds."""

    def __init__(self, did: str, private_key: bytes, kem_key: suite.KemKey | None = None, kem_bound: bool = False) -> None:
        if len(private_key) != _KEY_BYTES:
            raise ValueError(f"private_key must be {_KEY_BYTES} bytes")
        if kem_bound and kem_key is None:
            raise ValueError("a bound KEM key needs the key")
        self.did = did
        self._priv: bytes | None = bytes(private_key)
        self._pub: bytes = crypto_scalarmult_base(self._priv)
        self._kem: suite.KemKey | None = kem_key
        self.kem_bound = kem_bound

    @classmethod
    def from_signing_key(cls, did: str, signing_key: SigningKey, kem_key: suite.KemKey | None = None,
                         kem_bound: bool = False) -> "Keyring":
        """The Keyring of the Brain whose enrolled Ed25519 key is `signing_key` (and, D-PQC-09,
        whose ML-KEM-768 key is `kem_key`; `kem_bound` once the Grid has bound it)."""
        return cls(did, bytes(signing_key.to_curve25519_private_key()), kem_key, kem_bound)

    # ── Internal ──────────────────────────────────────────────────────────────

    def _key(self) -> bytes:
        if self._priv is None:
            raise KeyringEvicted(f"whisper key for {self.did} was evicted")
        return self._priv

    # ── Public API ────────────────────────────────────────────────────────────

    @property
    def public_key(self) -> bytes:
        """This Nous's 32-byte X25519 public key."""
        return self._pub

    def nonce_key(self) -> bytes:
        """The secret key for nonce derivation (derive_nonce). Never put on the wire."""
        return self._key()

    def encrypt_for(self, recipient_pub: bytes, data: bytes, nonce: bytes) -> bytes:
        """Encrypt `data` for `recipient_pub` with this Nous's private key.

        nacl.bindings.crypto_box (X25519 + XSalsa20-Poly1305). Returns the
        ciphertext only (len(data) + 16); the nonce is not prepended.
        """
        return crypto_box(data, nonce, recipient_pub, self._key())

    def decrypt_from(self, sender_pub: bytes, ciphertext: bytes, nonce: bytes) -> bytes:
        """Decrypt a classical whisper from `sender_pub` with this Nous's private key.

        Raises nacl.exceptions.CryptoError on MAC failure — never returns garbage, and
        HybridRequired once this Nous's KEM key is bound (D-PQC-09: no downgrade).
        """
        if self.kem_bound:
            raise HybridRequired(f"{self.did} takes only hybrid whispers")
        return crypto_box_open(ciphertext, nonce, sender_pub, self._key())

    def seal_hybrid(self, recipient_pub: bytes, recipient_kem: bytes, data: bytes) -> bytes:
        """A hybrid whisper (X25519 + ML-KEM-768) to a recipient with a KEM key (D-PQC-09)."""
        return hybrid.whisper_seal(self._key(), recipient_pub, recipient_kem, data)

    def open_hybrid(self, sender_pub: bytes, blob: bytes) -> bytes:
        """Open a hybrid whisper. Raises hybrid.HybridError when it does not open or when this
        Keyring holds no KEM key."""
        secret = self._key()
        if self._kem is None:
            raise hybrid.HybridError(f"{self.did} holds no ML-KEM-768 key")
        return hybrid.whisper_open(secret, self._kem, sender_pub, blob)

    def evict(self) -> None:
        """Drop the private keys (bios.death). Later calls raise KeyringEvicted."""
        self._priv = None
        self._kem = None

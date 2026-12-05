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

SECURITY:
    - The private key lives in memory only; this module never writes it.
    - evict() drops the key on bios.death.
    - No wall-clock reads (datetime, time.time, time.monotonic forbidden).
    - Private key material is never logged or printed.
"""
import base64

from nacl.bindings import crypto_box, crypto_box_open, crypto_scalarmult_base  # type: ignore[import]
from nacl.signing import SigningKey, VerifyKey  # type: ignore[import]

__all__ = ["Keyring", "KeyringEvicted", "whisper_public_key_from_jwk"]

_KEY_BYTES = 32


class KeyringEvicted(RuntimeError):
    """The Keyring's key was dropped (bios.death); it can no longer encrypt or decrypt."""


def whisper_public_key_from_jwk(jwk: dict) -> bytes:
    """The X25519 whisper public key of a Brain, from its Ed25519 JWK held by the Grid.

    The JWK is the one a Brain registers at POST /api/v1/brain/token/register
    (`{"kty": "OKP", "crv": "Ed25519", "x": ...}`).

    Raises:
        ValueError: if the JWK is not an Ed25519 public key.
    """
    if jwk.get("kty") != "OKP" or jwk.get("crv") != "Ed25519" or not isinstance(jwk.get("x"), str):
        raise ValueError("not an Ed25519 JWK")
    x = jwk["x"]
    raw = base64.urlsafe_b64decode(x + "=" * (-len(x) % 4))
    if len(raw) != _KEY_BYTES:
        raise ValueError("Ed25519 public key must be 32 bytes")
    return bytes(VerifyKey(raw).to_curve25519_public_key())


class Keyring:
    """The whisper key pair of one Nous, built from a secret the Brain holds."""

    def __init__(self, did: str, private_key: bytes) -> None:
        if len(private_key) != _KEY_BYTES:
            raise ValueError(f"private_key must be {_KEY_BYTES} bytes")
        self.did = did
        self._priv: bytes | None = bytes(private_key)
        self._pub: bytes = crypto_scalarmult_base(self._priv)

    @classmethod
    def from_signing_key(cls, did: str, signing_key: SigningKey) -> "Keyring":
        """The Keyring of the Brain whose enrolled Ed25519 key is `signing_key`."""
        return cls(did, bytes(signing_key.to_curve25519_private_key()))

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
        """Decrypt a ciphertext from `sender_pub` with this Nous's private key.

        Raises nacl.exceptions.CryptoError on MAC failure — never returns garbage.
        """
        return crypto_box_open(ciphertext, nonce, sender_pub, self._key())

    def evict(self) -> None:
        """Drop the private key (bios.death). Later calls raise KeyringEvicted."""
        self._priv = None

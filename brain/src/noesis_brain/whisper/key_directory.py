"""brain/src/noesis_brain/whisper/key_directory.py

Phase 11 Wave 1 — observer pattern for DID → public key cache.

D-PQC-01 (2026-12-05): this directory is the ONLY source of another Nous's
whisper public key. Keys are never derived from a DID; a Brain fills the
directory from keys the Grid publishes (whisper_public_key_from_jwk turns a
Brain's registered Ed25519 JWK into its X25519 whisper key).

D-PQC-09 (2026-12-06): the directory also holds a Nous's ML-KEM-768 public key when the Grid has
one bound for it (`GET /api/v1/brain/keys/:did`, `entry_from_grid`). A whisper to a Nous with a
KEM key is sealed hybrid (X25519 + ML-KEM-768); without one, classically as before.

KeyDirectory is a passive in-memory store updated by bios.birth / bios.death
audit stream observation. It holds ONLY public key bytes — never private keys.

Wave 1 ships the class itself. Wave 3 wires it into BiosRuntime as a subscriber.

SECURITY:
    - Never writes to disk (no filesystem calls).
    - Only public key bytes stored — private keys remain in Keyring exclusively.
    - bios.death prunes the entry, consistent with D-11-04 (keyring Brain-only).
"""
from dataclasses import dataclass, field
from typing import Any

from noesis_brain.crypto import suite
from noesis_brain.whisper.keyring import whisper_public_key_from_jwk

__all__ = ["KeyDirectory", "UnknownWhisperKey", "entry_from_grid"]


class UnknownWhisperKey(LookupError):
    """No public key is known for this DID, so nothing can be sent to it or read from it."""


@dataclass
class KeyDirectory:
    """In-memory directory mapping DID → X25519 public key bytes.

    Populated by on_bios_birth() callbacks when a Nous is born.
    Pruned by on_bios_death() callbacks when a Nous dies (tombstone gate).
    """

    _pubkeys: dict[str, bytes] = field(default_factory=dict)
    _kem: dict[str, bytes] = field(default_factory=dict)

    def on_bios_birth(self, did: str, pub_bytes: bytes, kem_pub: bytes | None = None) -> None:
        """Register a DID's public key upon bios.birth.

        Args:
            did: The Nous DID string.
            pub_bytes: 32-byte X25519 public key.
            kem_pub: its 1184-byte ML-KEM-768 public key, when the Grid has one bound (D-PQC-09).
        """
        self._pubkeys[did] = pub_bytes
        if kem_pub is None:
            self._kem.pop(did, None)
        else:
            self._kem[did] = kem_pub

    def on_bios_death(self, did: str) -> None:
        """Remove a DID's public key upon bios.death (tombstone).

        Subsequent pub_for() calls return None — caller must handle gracefully.

        Args:
            did: The Nous DID string to prune.
        """
        self._pubkeys.pop(did, None)
        self._kem.pop(did, None)

    def pub_for(self, did: str) -> bytes | None:
        """Return the registered public key for a DID, or None if unknown.

        Args:
            did: The Nous DID string to look up.

        Returns:
            32-byte public key, or None if DID not registered (born or evicted).
        """
        return self._pubkeys.get(did)

    def kem_for(self, did: str) -> bytes | None:
        """The DID's ML-KEM-768 public key, or None when it has none bound (D-PQC-09)."""
        return self._kem.get(did)


def entry_from_grid(answer: Any) -> tuple[bytes, bytes | None]:
    """(X25519 public key, ML-KEM-768 public key or None) from the Grid's key directory answer
    `{brain_did, public_key_jwk, kem_public_key_jwk}` (GET /api/v1/brain/keys/:did).

    Raises:
        ValueError: when the answer does not hold an Ed25519 key, or holds a KEM key that is not
            an ML-KEM-768 key (a malformed KEM key is never ignored: that would downgrade).
    """
    if not isinstance(answer, dict):
        raise ValueError("not a key directory entry")
    pub_jwk = answer.get("public_key_jwk")
    if not isinstance(pub_jwk, dict):
        raise ValueError("the key directory entry has no Ed25519 key")
    pub = whisper_public_key_from_jwk(pub_jwk)
    kem_jwk = answer.get("kem_public_key_jwk")
    return pub, (None if kem_jwk is None else suite.kem_public_bytes_from_jwk(kem_jwk))

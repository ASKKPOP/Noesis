"""Tests for brain/src/noesis_brain/whisper/keyring.py (D-11-04, amended by D-PQC-01).

D-PQC-01 (2026-12-05): a Keyring holds ONE Nous's own key pair, built from a secret the
Brain holds. It is never derived from a DID (finding F-1 of the post-quantum analysis).
"""
import base64
import hashlib

import pytest
from nacl.bindings import crypto_box_seed_keypair  # type: ignore[import]
from nacl.exceptions import CryptoError  # type: ignore[import]
from nacl.signing import SigningKey  # type: ignore[import]

from noesis_brain.whisper.keyring import Keyring, KeyringEvicted, whisper_public_key_from_jwk
from noesis_brain.whisper.nonce import derive_nonce

from .keys import ALICE, BOB, keyring


def _nonce(sender: Keyring, recipient_pub: bytes, data: bytes, tick: int = 1, counter: int = 0) -> bytes:
    return derive_nonce(sender.nonce_key(), recipient_pub, tick, counter, data)


class TestKeyNotFromDid:
    def test_key_is_not_the_legacy_did_derivation(self) -> None:
        """The old key (crypto_box_seed_keypair(SHA-256(DID))) is not what a Keyring holds."""
        legacy_pub, _ = crypto_box_seed_keypair(hashlib.sha256(ALICE.encode("utf-8")).digest())
        assert keyring(ALICE).public_key != legacy_pub

    def test_same_did_different_secret_gives_different_key(self) -> None:
        """The key is a function of the secret, not of the DID."""
        a = Keyring(ALICE, bytes([1]) * 32)
        b = Keyring(ALICE, bytes([2]) * 32)
        assert a.public_key != b.public_key

    def test_has_no_lookup_by_did(self) -> None:
        """A Keyring cannot produce another Nous's key from its DID."""
        kr = keyring(ALICE)
        assert not hasattr(kr, "pub_for")
        assert not hasattr(kr, "seed_for")

    def test_rejects_wrong_key_length(self) -> None:
        with pytest.raises(ValueError):
            Keyring(ALICE, b"\x00" * 31)


class TestFromSigningKey:
    def test_public_key_matches_the_registered_jwk(self) -> None:
        """A Brain's whisper key, seen by others through its registered Ed25519 JWK, is its own."""
        sk = SigningKey(bytes([7]) * 32)
        x = base64.urlsafe_b64encode(bytes(sk.verify_key)).rstrip(b"=").decode()
        jwk = {"kty": "OKP", "crv": "Ed25519", "x": x, "alg": "EdDSA"}
        assert Keyring.from_signing_key(ALICE, sk).public_key == whisper_public_key_from_jwk(jwk)

    @pytest.mark.parametrize("jwk", [
        {"kty": "EC", "crv": "P-256", "x": "AA"},
        {"kty": "OKP", "crv": "X25519", "x": "AA"},
        {"kty": "OKP", "crv": "Ed25519"},
        {"kty": "OKP", "crv": "Ed25519", "x": "AAAA"},
    ])
    def test_rejects_a_non_ed25519_jwk(self, jwk: dict) -> None:
        with pytest.raises(ValueError):
            whisper_public_key_from_jwk(jwk)


class TestEncryptDecrypt:
    def test_roundtrip(self) -> None:
        alice, bob = keyring(ALICE), keyring(BOB)
        data = b"hello whisper"
        nonce = _nonce(alice, bob.public_key, data)
        ct = alice.encrypt_for(bob.public_key, data, nonce)
        assert bob.decrypt_from(alice.public_key, ct, nonce) == data

    def test_ciphertext_length_is_data_plus_16(self) -> None:
        alice, bob = keyring(ALICE), keyring(BOB)
        data = b"hello whisper"
        ct = alice.encrypt_for(bob.public_key, data, _nonce(alice, bob.public_key, data))
        assert len(ct) == len(data) + 16

    def test_mac_failure_raises(self) -> None:
        alice, bob = keyring(ALICE), keyring(BOB)
        data = b"hello whisper"
        nonce = _nonce(alice, bob.public_key, data)
        ct = bytearray(alice.encrypt_for(bob.public_key, data, nonce))
        ct[0] ^= 0xFF
        with pytest.raises(CryptoError):
            bob.decrypt_from(alice.public_key, bytes(ct), nonce)

    def test_wrong_nonce_raises(self) -> None:
        alice, bob = keyring(ALICE), keyring(BOB)
        data = b"hello whisper"
        ct = alice.encrypt_for(bob.public_key, data, _nonce(alice, bob.public_key, data, tick=1))
        with pytest.raises(CryptoError):
            bob.decrypt_from(alice.public_key, ct, _nonce(alice, bob.public_key, data, tick=2))

    def test_encrypt_is_deterministic(self) -> None:
        alice, bob = keyring(ALICE), keyring(BOB)
        data = b"hello whisper"
        nonce = _nonce(alice, bob.public_key, data)
        assert alice.encrypt_for(bob.public_key, data, nonce) == alice.encrypt_for(bob.public_key, data, nonce)


class TestEvict:
    def test_evicted_keyring_refuses_to_work(self) -> None:
        alice, bob = keyring(ALICE), keyring(BOB)
        nonce_key = alice.nonce_key()
        alice.evict()
        with pytest.raises(KeyringEvicted):
            alice.encrypt_for(bob.public_key, b"x", b"\x00" * 24)
        with pytest.raises(KeyringEvicted):
            alice.nonce_key()
        assert len(nonce_key) == 32

    def test_evict_twice_is_noop(self) -> None:
        kr = keyring(ALICE)
        kr.evict()
        kr.evict()

"""Tests for brain/src/noesis_brain/whisper/nonce.py (D-11-13, amended by D-PQC-01).

nonce = blake2b(recipient_pub ‖ tick_le64 ‖ counter_le32 ‖ data, key=sender_secret, 24 bytes)
"""
import hashlib

import pytest

from noesis_brain.whisper.nonce import derive_nonce

KEY_A = bytes(range(32))
KEY_B = bytes(range(1, 33))
PUB = bytes([9]) * 32
PUB2 = bytes([10]) * 32
DATA = b"a message"


class TestShape:
    def test_output_is_24_bytes(self) -> None:
        assert len(derive_nonce(KEY_A, PUB, 0, 0, DATA)) == 24

    def test_deterministic(self) -> None:
        assert derive_nonce(KEY_A, PUB, 42, 0, DATA) == derive_nonce(KEY_A, PUB, 42, 0, DATA)

    def test_empty_data_is_allowed(self) -> None:
        assert len(derive_nonce(KEY_A, PUB, 0, 0, b"")) == 24

    def test_extreme_tick_and_counter(self) -> None:
        assert len(derive_nonce(KEY_A, PUB, 2**64 - 1, 2**32 - 1, DATA)) == 24


class TestEveryInputMatters:
    def test_tick(self) -> None:
        assert derive_nonce(KEY_A, PUB, 42, 0, DATA) != derive_nonce(KEY_A, PUB, 43, 0, DATA)

    def test_counter(self) -> None:
        assert derive_nonce(KEY_A, PUB, 42, 0, DATA) != derive_nonce(KEY_A, PUB, 42, 1, DATA)

    def test_key(self) -> None:
        assert derive_nonce(KEY_A, PUB, 42, 0, DATA) != derive_nonce(KEY_B, PUB, 42, 0, DATA)

    def test_recipient(self) -> None:
        assert derive_nonce(KEY_A, PUB, 42, 0, DATA) != derive_nonce(KEY_A, PUB2, 42, 0, DATA)

    def test_data(self) -> None:
        """D-PQC-01: the same (tick, counter) for a different message is a different nonce."""
        assert derive_nonce(KEY_A, PUB, 0, 0, b"one") != derive_nonce(KEY_A, PUB, 0, 0, b"two")


class TestValidation:
    @pytest.mark.parametrize("key", [b"", b"\x00" * 31, b"\x00" * 33])
    def test_rejects_bad_key(self, key: bytes) -> None:
        with pytest.raises(ValueError):
            derive_nonce(key, PUB, 0, 0, DATA)

    @pytest.mark.parametrize("pub", [b"", b"\x00" * 31, b"\x00" * 33])
    def test_rejects_bad_recipient(self, pub: bytes) -> None:
        with pytest.raises(ValueError):
            derive_nonce(KEY_A, pub, 0, 0, DATA)

    @pytest.mark.parametrize("tick", [-1, 2**64])
    def test_rejects_bad_tick(self, tick: int) -> None:
        with pytest.raises(ValueError):
            derive_nonce(KEY_A, PUB, tick, 0, DATA)

    @pytest.mark.parametrize("counter", [-1, 2**32])
    def test_rejects_bad_counter(self, counter: int) -> None:
        with pytest.raises(ValueError):
            derive_nonce(KEY_A, PUB, 0, counter, DATA)


def test_formula_matches_expected_bytes() -> None:
    buf = PUB + (42).to_bytes(8, "little") + (7).to_bytes(4, "little") + DATA
    expected = hashlib.blake2b(buf, digest_size=24, key=KEY_A).digest()
    assert derive_nonce(KEY_A, PUB, 42, 7, DATA) == expected

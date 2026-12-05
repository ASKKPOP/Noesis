"""brain/test/whisper/test_roundtrip.py

Phase 11 Wave 1 — JS↔Python byte-compatibility fixture roundtrip, D-PQC-01 key model.

Both fixtures carry explicit TEST private keys (never derived from the DIDs):
    sender (alice_test)    = bytes 1..32
    recipient (bob_test)   = bytes 33..64
and check, across languages, the public key (scalarmult_base), the keyed-BLAKE2b
nonce and crypto_box.

Fixture files:
    brain/test/fixtures/whisper/js-encrypted-envelope.json — node grid/scripts/gen-whisper-jsfixture.mjs
    brain/test/fixtures/whisper/py-encrypted-envelope.json — this file (_generate_py_fixture);
        JS decrypts it in grid/test/whisper/whisper-keyring.test.ts
"""
import base64
import hashlib
import json
import pathlib

from noesis_brain.whisper.keyring import Keyring
from noesis_brain.whisper.nonce import derive_nonce

FIXTURES_DIR = pathlib.Path(__file__).parent.parent / "fixtures" / "whisper"
JS_FIXTURE = FIXTURES_DIR / "js-encrypted-envelope.json"
PY_FIXTURE = FIXTURES_DIR / "py-encrypted-envelope.json"

ALICE_DID = "did:noesis:alice_test"
BOB_DID = "did:noesis:bob_test"
ALICE_KEY = bytes(range(1, 33))   # test vector only
BOB_KEY = bytes(range(33, 65))    # test vector only


def _b(env: dict, k: str) -> bytes:
    return base64.b64decode(env[k])


class TestJSEncryptedPythonDecrypts:
    def test_python_decrypts_js_encrypted_envelope(self) -> None:
        env = json.loads(JS_FIXTURE.read_text())
        bob = Keyring(env["recipient_did"], _b(env, "recipient_private_key_b64"))
        got = bob.decrypt_from(_b(env, "sender_pub_b64"), _b(env, "ciphertext_b64"), _b(env, "nonce_b64"))
        assert got == _b(env, "plaintext_b64")

    def test_public_keys_match_js(self) -> None:
        env = json.loads(JS_FIXTURE.read_text())
        assert Keyring(ALICE_DID, _b(env, "sender_private_key_b64")).public_key == _b(env, "sender_pub_b64")
        assert Keyring(BOB_DID, _b(env, "recipient_private_key_b64")).public_key == _b(env, "recipient_pub_b64")

    def test_fixture_keys_are_not_derived_from_the_dids(self) -> None:
        env = json.loads(JS_FIXTURE.read_text())
        for did, k in ((ALICE_DID, "sender_private_key_b64"), (BOB_DID, "recipient_private_key_b64")):
            assert _b(env, k) != hashlib.sha256(did.encode("utf-8")).digest()

    def test_nonce_matches_js(self) -> None:
        env = json.loads(JS_FIXTURE.read_text())
        nonce = derive_nonce(
            _b(env, "sender_private_key_b64"), _b(env, "recipient_pub_b64"),
            env["tick"], env["counter"], _b(env, "plaintext_b64"),
        )
        assert nonce == _b(env, "nonce_b64")

    def test_python_reencrypts_to_the_same_ciphertext(self) -> None:
        env = json.loads(JS_FIXTURE.read_text())
        alice = Keyring(ALICE_DID, _b(env, "sender_private_key_b64"))
        ct = alice.encrypt_for(_b(env, "recipient_pub_b64"), _b(env, "plaintext_b64"), _b(env, "nonce_b64"))
        assert ct == _b(env, "ciphertext_b64")
        assert hashlib.sha256(ct).hexdigest() == env["ciphertext_hash"]


def _generate_py_fixture() -> dict:
    alice, bob = Keyring(ALICE_DID, ALICE_KEY), Keyring(BOB_DID, BOB_KEY)
    data = b"hello from Python"
    tick, counter = 43, 0
    nonce = derive_nonce(alice.nonce_key(), bob.public_key, tick, counter, data)
    ct = alice.encrypt_for(bob.public_key, data, nonce)
    enc = lambda b: base64.b64encode(b).decode()  # noqa: E731
    return {
        "_generated": {
            "note": "GENERATED — DO NOT EDIT; regenerate via: brain/test/whisper/test_roundtrip.py _generate_py_fixture()",
            "generator": "brain/test/whisper/test_roundtrip.py",
            "phase": "11-mesh-whisper",
            "wave": 1,
            "purpose": "Python->JS byte-compat roundtrip fixture (RESEARCH §2.2 A2 proof; D-PQC-01 key model)",
        },
        "sender_did": ALICE_DID,
        "recipient_did": BOB_DID,
        "sender_private_key_b64": enc(ALICE_KEY),
        "recipient_private_key_b64": enc(BOB_KEY),
        "tick": tick,
        "counter": counter,
        "plaintext_b64": enc(data),
        "nonce_b64": enc(nonce),
        "ciphertext_b64": enc(ct),
        "ciphertext_hash": hashlib.sha256(ct).hexdigest(),
        "sender_pub_b64": enc(alice.public_key),
        "recipient_pub_b64": enc(bob.public_key),
    }


class TestPythonEncryptedFixture:
    def test_committed_fixture_is_what_python_generates(self) -> None:
        """The committed py fixture is exactly this code's output (regenerate if this fails)."""
        assert json.loads(PY_FIXTURE.read_text()) == _generate_py_fixture()

    def test_python_decrypts_python_encrypted(self) -> None:
        env = _generate_py_fixture()
        bob = Keyring(BOB_DID, BOB_KEY)
        assert bob.decrypt_from(_b(env, "sender_pub_b64"), _b(env, "ciphertext_b64"), _b(env, "nonce_b64")) == b"hello from Python"

"""D-PQC-09 — hybrid whispers (X25519 + ML-KEM-768) through the Brain's sender, keyring and
decrypt, end to end with the envelope the Grid hands out.

  P-KEMPQ-02  a hybrid whisper opens for its recipient and gives the message back.
  P-KEMPQ-04  no downgrade: a sender whose directory has the recipient's KEM key seals hybrid
              (version 2), and a recipient whose KEM key is bound refuses a classical whisper.
  P-KEMPQ-05  a recipient without a KEM key gets the classical version 1, as before.
"""

import base64
import hashlib
import json

import pytest
from unittest.mock import AsyncMock, MagicMock

from nacl.signing import SigningKey

from noesis_brain.crypto import hybrid, suite
from noesis_brain.whisper.decrypt import DecryptVerificationError, HybridRequired, decrypt_envelope
from noesis_brain.whisper.key_directory import KeyDirectory, entry_from_grid
from noesis_brain.whisper.keyring import Keyring
from noesis_brain.whisper.sender import send_whisper

from .keys import ALICE, BOB, CAROL, directory, keyring

KEM_SEEDS = {BOB: bytes(range(64)), CAROL: bytes(range(64, 128))}


def kem(did: str):
    return suite.kem_key_from_seed(KEM_SEEDS[did])


def bob_hybrid(bound: bool = True) -> Keyring:
    return Keyring(BOB, keyring(BOB)._key(), kem_key=kem(BOB), kem_bound=bound)


def directory_with_kem(*dids: str) -> KeyDirectory:
    d = directory(*dids)
    for did in dids:
        if did in KEM_SEEDS:
            d.on_bios_birth(did, keyring(did).public_key, suite.kem_public_bytes(kem(did)))
    return d


def client() -> AsyncMock:
    resp = MagicMock(status_code=202)
    resp.json.return_value = {"envelope_id": "e", "ciphertext_hash": "a" * 64}
    resp.raise_for_status = MagicMock()
    c = AsyncMock()
    c.post = AsyncMock(return_value=resp)
    return c


def envelope_from(body: dict, sender: str) -> dict:
    """The envelope the Grid builds from a send body (api/whisper/send.ts)."""
    ct = base64.b64decode(body["ciphertext_blob_b64"])
    return {
        "version": 2 if body.get("version") == 2 else 1,
        "from_did": sender, "to_did": body["to_did"], "tick": body["tick"],
        "nonce_b64": body["nonce_b64"], "ephemeral_pub_b64": "",
        "ciphertext_b64": body["ciphertext_blob_b64"], "ciphertext_hash": hashlib.sha256(ct).hexdigest(),
        "envelope_id": "e",
    }


async def sent_body(recipient: str, dir_: KeyDirectory, text: str = "a whisper") -> dict:
    c = client()
    await send_whisper(keyring=keyring(ALICE), directory=dir_, recipient_did=recipient, plaintext=text,
                       tick=7, counter=0, grid_base_url="http://grid", http_client=c)
    return c.post.call_args.kwargs["json"]


@pytest.mark.asyncio
async def test_a_recipient_with_a_kem_key_gets_a_hybrid_whisper_that_opens():
    body = await sent_body(BOB, directory_with_kem(BOB))
    assert body["version"] == 2 and body["nonce_b64"] == ""
    ct = base64.b64decode(body["ciphertext_blob_b64"])
    assert hybrid.is_whisper_v2(ct)
    assert decrypt_envelope(envelope_from(body, ALICE), keyring=bob_hybrid(), directory=directory(ALICE)) == "a whisper"


@pytest.mark.asyncio
async def test_a_recipient_without_a_kem_key_gets_the_classical_whisper_as_before():
    body = await sent_body(BOB, directory(BOB))
    assert body["version"] == 1 and len(base64.b64decode(body["nonce_b64"])) == 24
    assert decrypt_envelope(envelope_from(body, ALICE), keyring=keyring(BOB), directory=directory(ALICE)) == "a whisper"


@pytest.mark.asyncio
async def test_a_bound_recipient_refuses_a_classical_whisper():
    body = await sent_body(BOB, directory(BOB))  # a stale directory: no KEM key known
    with pytest.raises(HybridRequired):
        decrypt_envelope(envelope_from(body, ALICE), keyring=bob_hybrid(), directory=directory(ALICE))
    with pytest.raises(HybridRequired):
        bob_hybrid().decrypt_from(keyring(ALICE).public_key, b"x" * 40, b"n" * 24)


@pytest.mark.asyncio
async def test_a_recipient_whose_key_is_not_yet_bound_still_opens_both():
    body = await sent_body(BOB, directory(BOB))
    assert decrypt_envelope(envelope_from(body, ALICE), keyring=bob_hybrid(bound=False), directory=directory(ALICE)) == "a whisper"
    body = await sent_body(BOB, directory_with_kem(BOB))
    assert decrypt_envelope(envelope_from(body, ALICE), keyring=bob_hybrid(bound=False), directory=directory(ALICE)) == "a whisper"


@pytest.mark.asyncio
async def test_a_hybrid_whisper_does_not_open_for_another_or_with_one_half():
    body = await sent_body(BOB, directory_with_kem(BOB))
    env = envelope_from(body, ALICE)
    carol = Keyring(BOB, keyring(CAROL)._key(), kem_key=kem(BOB), kem_bound=True)  # wrong X25519 half
    with pytest.raises(hybrid.HybridError):
        decrypt_envelope(env, keyring=carol, directory=directory(ALICE))
    wrong_kem = Keyring(BOB, keyring(BOB)._key(), kem_key=kem(CAROL), kem_bound=True)  # wrong ML-KEM half
    with pytest.raises(hybrid.HybridError):
        decrypt_envelope(env, keyring=wrong_kem, directory=directory(ALICE))
    with pytest.raises(hybrid.HybridError):  # wrong sender
        decrypt_envelope(env, keyring=bob_hybrid(), directory=_as_sender(CAROL, ALICE))
    with pytest.raises(hybrid.HybridError):  # no KEM key held at all
        decrypt_envelope(env, keyring=keyring(BOB), directory=directory(ALICE))


def _as_sender(real: str, claimed: str) -> KeyDirectory:
    d = KeyDirectory()
    d.on_bios_birth(claimed, keyring(real).public_key)
    return d


def test_an_unknown_envelope_version_is_refused():
    env = {"version": 3, "from_did": ALICE, "ciphertext_b64": "AAAA", "ciphertext_hash": hashlib.sha256(b"\0\0\0").hexdigest()}
    with pytest.raises(DecryptVerificationError):
        decrypt_envelope(env, keyring=keyring(BOB), directory=directory(ALICE))


def test_a_bound_keyring_needs_its_kem_key_and_eviction_drops_it():
    with pytest.raises(ValueError):
        Keyring(BOB, keyring(BOB)._key(), kem_key=None, kem_bound=True)
    k = bob_hybrid()
    k.evict()
    with pytest.raises(Exception):
        k.open_hybrid(keyring(ALICE).public_key, b"NWv2" + bytes(1104))


def test_the_directory_entry_from_the_grid():
    ed_pub = bytes(SigningKey(b"\x01" * 32).verify_key)
    pub_jwk = {"kty": "OKP", "crv": "Ed25519", "x": base64.urlsafe_b64encode(ed_pub).rstrip(b"=").decode()}
    kem_jwk = suite.kem_public_jwk(kem(BOB))
    x, k = entry_from_grid({"brain_did": BOB, "public_key_jwk": pub_jwk, "kem_public_key_jwk": kem_jwk})
    assert len(x) == 32 and k == suite.kem_public_bytes(kem(BOB))
    x2, k2 = entry_from_grid({"brain_did": BOB, "public_key_jwk": pub_jwk, "kem_public_key_jwk": None})
    assert x2 == x and k2 is None
    for bad in ({**kem_jwk, "alg": "ML-KEM-512"}, {**kem_jwk, "pub": kem_jwk["pub"][:-2]}, "x", 5):
        with pytest.raises(ValueError):
            entry_from_grid({"brain_did": BOB, "public_key_jwk": pub_jwk, "kem_public_key_jwk": bad})
    with pytest.raises(ValueError):
        entry_from_grid(json.loads('{"brain_did": "x"}'))

"""Test-only whisper keys (D-PQC-01).

Each test Nous gets a fixed 32-byte private key that has NOTHING to do with its
DID — exactly the property production now relies on. Never use these bytes
outside tests.
"""
import base64
import hashlib

from noesis_brain.whisper.key_directory import KeyDirectory
from noesis_brain.whisper.keyring import Keyring
from noesis_brain.whisper.nonce import derive_nonce

ALICE = "did:noesis:alice000000000000000000000000000000"
BOB = "did:noesis:bob0000000000000000000000000000000"
CAROL = "did:noesis:carol00000000000000000000000000000"

_TEST_KEYS = {ALICE: bytes([0xA1]) * 32, BOB: bytes([0xB2]) * 32, CAROL: bytes([0xC3]) * 32}


def keyring(did: str) -> Keyring:
    return Keyring(did, _TEST_KEYS[did])


def directory(*dids: str) -> KeyDirectory:
    d = KeyDirectory()
    for did in dids:
        d.on_bios_birth(did, keyring(did).public_key)
    return d


def make_envelope(sender_did: str, recipient_did: str, text: str, tick: int, counter: int, env_id: str = "env-1") -> dict:
    """A valid Envelope dict from sender to recipient, as the Grid would hand it out."""
    sender = keyring(sender_did)
    recipient_pub = keyring(recipient_did).public_key
    data = text.encode("utf-8")
    nonce = derive_nonce(sender.nonce_key(), recipient_pub, tick, counter, data)
    ct = sender.encrypt_for(recipient_pub, data, nonce)
    return {
        "version": 1,
        "from_did": sender_did,
        "to_did": recipient_did,
        "tick": tick,
        "nonce_b64": base64.b64encode(nonce).decode("ascii"),
        "ephemeral_pub_b64": base64.b64encode(sender.public_key).decode("ascii"),
        "ciphertext_b64": base64.b64encode(ct).decode("ascii"),
        "ciphertext_hash": hashlib.sha256(ct).hexdigest(),
        "envelope_id": env_id,
    }

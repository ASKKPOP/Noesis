"""P-H4DELIVERY-01 and P-H4DELIVERY-02: actual Grid-produced hybrid vector, local receipt transaction/recovery."""
import asyncio
import json
import os
from pathlib import Path
from types import SimpleNamespace

import httpx
import pytest
from hypothesis import example, given, seed, settings, strategies as st
from nacl.signing import SigningKey

from noesis_brain.crypto import suite
from noesis_brain.telos import h4_delivery as delivery
from noesis_brain.telos.h4_force import apply_verified_h4
from noesis_brain.telos.ledger import GoalLedger
from noesis_brain.telos.manager import TelosManager
from noesis_brain.telos.profile import GoalProfile

VECTOR = json.loads((Path(__file__).parents[2] / "verification/fixtures/h4-delivery.json").read_bytes())
ED = SigningKey(bytes([9]) * 32)
KEM = suite.kem_key_from_seed(bytes([8]) * 64)
GRID, DID, CIVIC = (VECTOR[k] for k in ("grid_name", "target_did", "civic_did"))
SEED = int(os.environ.get("PBT_SEED", "1729"))
CASES = int(os.environ.get("PBT_CASES", "10000"))
WINDOW = delivery.ClaimWindow(0, 0, 1001, lambda: 1001, lambda: 0)
EXPIRED = delivery.ClaimWindow(0, 0, 1001, lambda: 1031, lambda: 30)


def opened(vector, window=WINDOW):
    return delivery.open_claim(json.dumps(vector).encode(), GRID, DID, CIVIC, suite.public_jwk(ED)["x"],
                               bytes(ED.to_curve25519_private_key()), KEM, window)


def db():
    ledger = GoalLedger()
    profile = GoalProfile(ledger._conn, DID, TelosManager.from_yaml({"short_term": ["Original private"]}))
    ledger._conn.execute(delivery._SCHEMA)
    return ledger, profile


@seed(SEED)
@settings(max_examples=CASES, deadline=None, database=None)
@given(st.integers(0, 16), st.text(alphabet="abcdefghijklmnopqrstuvwxyz0123456789", min_size=1, max_size=40))
@example(9, "genesis")
def test_generated_scope_ciphertext_and_claim(mutation, text):
    candidate = dict(VECTOR)
    fields = list(sorted(VECTOR))
    if mutation < len(fields):
        candidate[fields[mutation]] = text
    elif mutation == len(fields):
        candidate["unknown"] = text
    # An identical generated value (seed 7106: grid "genesis") remains the exact claim.
    if candidate != VECTOR:
        with pytest.raises(Exception):
            opened(candidate)
    else:
        claim, command, issuer = opened(candidate)
        assert issuer.tier == 4 and claim["request_id"] == VECTOR["request_id"]
        assert command["new_telos"]["short_term"] == ["Private reviewed replacement"]


@seed(SEED)
@settings(max_examples=CASES, deadline=None, database=None)
@given(st.booleans(), st.booleans(), st.integers(0, 12), st.text(alphabet="abcdef0123456789", min_size=1, max_size=32))
def test_generated_atomic_receipt_and_retry(expired, replay, mutation, text):
    ledger, profile = db()
    try:
        claim, command, issuer = opened(VECTOR)
        callback = lambda tx, result: delivery.persist_receipt(tx, claim, result, EXPIRED if expired else WINDOW)
        if expired:
            with pytest.raises(ValueError):
                apply_verified_h4(profile, GRID, issuer, command, delivery=callback)
            assert profile.manager.revision == 0
            assert ledger._conn.execute("SELECT count(*) FROM h4_delivery_receipts").fetchone()[0] == 0
            assert ledger._conn.execute("SELECT count(*) FROM durable_telos_requests").fetchone()[0] == 0
        else:
            apply_verified_h4(profile, GRID, issuer, command, delivery=callback)
            receipt = json.loads(ledger._conn.execute("SELECT receipt_json FROM h4_delivery_receipts").fetchone()[0])
            result = json.loads(ledger._conn.execute("SELECT response_json FROM durable_telos_requests").fetchone()[0])
            assert delivery._receipt_valid(receipt, claim, result, GRID, DID, CIVIC, claim["request_id"])
            assert "Private reviewed replacement" not in json.dumps(receipt)
            fields = sorted(receipt)
            if mutation < len(fields):
                receipt[fields[mutation]] = text
                assert not delivery._receipt_valid(receipt, claim, result, GRID, DID, CIVIC, claim["request_id"])
            if replay:
                with pytest.raises(ValueError):
                    apply_verified_h4(profile, GRID, issuer, command, delivery=callback)
            assert profile.manager.revision == 1
            assert ledger._conn.execute("SELECT count(*) FROM h4_delivery_receipts").fetchone()[0] == 1
    finally:
        ledger._conn.close()


def test_transport_restart_and_hash_only_ack(monkeypatch):
    ledger, profile = db()
    calls = []
    def respond(request):
        assert request.url.host == "joined.test"
        assert request.headers["Authorization"] == "Bearer test-token"
        body = json.loads(request.content)
        calls.append(request.url.path)
        if request.url.path.endswith("/claim"):
            assert body == {"force_telos_version": 1}
            return httpx.Response(200, json=VECTOR)
        assert request.url.path.endswith(VECTOR["request_id"] + "/receipt")
        assert "Private reviewed replacement" not in request.content.decode()
        assert body["revision"] == 1 and body["applied_at"] == 1001
        if calls.count(request.url.path) == 1:
            return httpx.Response(202, json={"force_telos_version":1,"request_id":VECTOR["request_id"],"status":"audit_pending"})
        return httpx.Response(200, json={"force_telos_version":1,"request_id":VECTOR["request_id"],
                                        "status":"completed","audit_event_hash":"a"*64})
    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(respond), follow_redirects=False) as client:
            async def get_client():
                return client
            wire = SimpleNamespace(_base_url="https://joined.test", _brain_did=DID, civic_did=CIVIC,
                                   _get_independent_client=get_client,
                                   _token_manager=SimpleNamespace(_existence_did=DID,_signing_key=ED,get_valid_token=lambda:"test-token"))
            handler = SimpleNamespace(_goal_profile=profile, _grid_wire_client=wire, grid_name=GRID, telos=profile.manager)
            monkeypatch.setattr(delivery, "ClaimWindow", lambda *args: WINDOW)
            assert await delivery.deliver_once(handler,KEM,lambda:False)=="held"
            assert calls==[]
            assert await delivery.deliver_once(handler, KEM, lambda: True) == "applied"
            # Reconstruct the profile from the same durable database before any ACK.
            handler._goal_profile = GoalProfile(ledger._conn, DID, TelosManager.from_yaml({}))
            assert await delivery.deliver_once(handler, KEM, lambda: False) == "held"
            assert await delivery.deliver_once(handler, KEM, lambda: False) == "completed"
            assert await delivery.deliver_once(handler, KEM, lambda: False) == "held"
            assert handler._goal_profile.manager.revision == 1
            assert ledger._conn.execute("SELECT audit_event_hash FROM h4_delivery_receipts").fetchone()[0] == "a"*64
            assert len(calls) == 3
    try:
        asyncio.run(run())
    finally:
        ledger._conn.close()


def test_domain_and_exact_metadata_rejected():
    import base64
    from noesis_brain.crypto import hybrid
    swapped = dict(VECTOR, authorization_ciphertext=VECTOR["command_ciphertext"])
    with pytest.raises(ValueError):
        opened(swapped)
    wrong = dict(VECTOR, operator_id="op:44444444-4444-4444-8444-444444444444")
    with pytest.raises(ValueError):
        opened(wrong)
    with pytest.raises(ValueError):
        opened(VECTOR, EXPIRED)
    secret = bytes(ED.to_curve25519_private_key())
    with pytest.raises(Exception):
        hybrid.p2p_open(secret, KEM, delivery._blob(VECTOR["command_ciphertext"]))
    with pytest.raises(Exception):
        delivery.open_claim(json.dumps(VECTOR).encode(), GRID, DID, CIVIC, suite.public_jwk(ED)["x"],
                            secret, suite.kem_key_from_seed(bytes([7])*64), WINDOW)
    auth = bytearray(delivery._blob(VECTOR["authorization_ciphertext"]))
    auth[-1] ^= 1
    corrupted = dict(VECTOR, authorization_ciphertext=base64.urlsafe_b64encode(auth).decode().rstrip("="))
    with pytest.raises(Exception):
        opened(corrupted)
    raw = json.dumps(VECTOR).encode()
    duplicate = raw[:-1] + b',"tier":4}'
    with pytest.raises(ValueError):
        delivery.open_claim(duplicate, GRID, DID, CIVIC, suite.public_jwk(ED)["x"], secret, KEM, WINDOW)

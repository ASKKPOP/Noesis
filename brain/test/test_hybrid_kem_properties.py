"""D-PQC-09 — properties of the hybrid key agreement and the no-downgrade rule, on generated inputs.

  P-KEMPQ-01  opening needs BOTH secrets (X25519 and ML-KEM-768); one flipped bit opens nothing.
  P-KEMPQ-02  seal then open gives the message back, for whispers and P2P blobs.
  P-KEMPQ-04  no downgrade: once the recipient's KEM key is bound, no classical whisper is opened —
              whatever directory snapshot the sender held (stateful sequence test).
  P-KEMPQ-05  a recipient without a KEM key gets and opens classical whispers as before.
Seed PBT_SEED (printed); cases PBT_CASES (default 1000).
"""
from __future__ import annotations

import base64
import hashlib
import os
import random

from hypothesis import HealthCheck, given, seed, settings
from hypothesis import strategies as st
from hypothesis.stateful import RuleBasedStateMachine, invariant, precondition, rule

from noesis_brain.crypto import hybrid, suite
from noesis_brain.whisper.decrypt import HybridRequired, decrypt_envelope
from noesis_brain.whisper.key_directory import KeyDirectory
from noesis_brain.whisper.keyring import Keyring

SEED = int(os.environ.get("PBT_SEED") or random.SystemRandom().randrange(2**32))
CASES = int(os.environ.get("PBT_CASES") or 1000)
SETTINGS = settings(max_examples=CASES, deadline=None, suppress_health_check=list(HealthCheck))
print(f"[test_hybrid_kem_properties] PBT_SEED={SEED} PBT_CASES={CASES}")

_b32 = st.binary(min_size=32, max_size=32)


@seed(SEED)
@SETTINGS
@given(d=st.binary(min_size=64, max_size=64), rs=_b32, ss=_b32, m=st.binary(max_size=400),
       at=st.integers(min_value=0), bit=st.integers(0, 7), whisper=st.booleans())
def test_p_kempq_01_02_seal_open_and_one_half_is_not_enough(d: bytes, rs: bytes, ss: bytes, m: bytes, at: int, bit: int, whisper: bool) -> None:
    kem = suite.kem_key_from_seed(d)
    ek = suite.kem_public_bytes(kem)
    rpub = hybrid.crypto_scalarmult_base(rs)
    spub = hybrid.crypto_scalarmult_base(ss)
    try:
        blob = hybrid.whisper_seal(ss, rpub, ek, m) if whisper else hybrid.p2p_seal(rpub, ek, m)
    except hybrid.HybridError:
        return  # a generated secret whose public key is low order (never seen; kept for honesty)

    def open_(secret: bytes, k: object, b: bytes) -> bytes:
        return hybrid.whisper_open(secret, k, spub, b) if whisper else hybrid.p2p_open(secret, k, b)

    assert open_(rs, kem, blob) == m
    bad = bytearray(blob)
    bad[at % len(bad)] ^= 1 << bit
    for args in ((rs, kem, bytes(bad)),
                 (rs, suite.kem_key_from_seed(bytes([d[0] ^ 1]) + d[1:]), blob),  # the X25519 half alone
                 (bytes([rs[0], rs[1] ^ 1]) + rs[2:], kem, blob)):               # the ML-KEM half alone
        try:
            open_(*args)
        except hybrid.HybridError:
            continue
        raise AssertionError("opened without both halves or after a flipped bit")


@seed(SEED)
@SETTINGS
@given(ss_x=_b32, ss_m=_b32, pk_a=_b32, pk_r=_b32, ek=st.binary(min_size=1184, max_size=1184),
       ct=st.binary(min_size=1088, max_size=1088), field=st.integers(0, 5), at=st.integers(min_value=0))
def test_p_kempq_01_the_combiner_binds_every_input(ss_x: bytes, ss_m: bytes, pk_a: bytes, pk_r: bytes, ek: bytes, ct: bytes, field: int, at: int) -> None:
    parts = [ss_x, ss_m, pk_a, pk_r, ek, ct]
    base = hybrid.combine(parts[0], parts[1], hybrid.WHISPER_LABEL, *parts[2:])
    changed = list(parts)
    b = bytearray(changed[field])
    b[at % len(b)] ^= 1
    changed[field] = bytes(b)
    other = hybrid.combine(changed[0], changed[1], hybrid.WHISPER_LABEL, *changed[2:])
    assert base[0] != other[0] and base[1] != other[1]
    assert base != hybrid.combine(parts[0], parts[1], hybrid.P2P_LABEL, *parts[2:])


# ── P-KEMPQ-04 / 05: the no-downgrade rule over time ─────────────────────────────────────────

SENDERS = ["did:noesis:s0", "did:noesis:s1"]
RCPT = "did:noesis:rcpt"


class NoDowngrade(RuleBasedStateMachine):
    """The recipient binds its KEM key at some point; senders keep their own (possibly stale)
    directory snapshots and send; the recipient opens what arrives. The model: once bound, nothing
    classical is ever opened; before, everything opens; a hybrid whisper always opens."""

    def __init__(self) -> None:
        super().__init__()
        self.x = {d: bytes([i + 1]) * 32 for i, d in enumerate(SENDERS + [RCPT])}
        self.kem = suite.kem_key_from_seed(bytes(range(64)))
        self.bound = False
        self.snapshots = {s: KeyDirectory() for s in SENDERS}  # what each sender knows of RCPT
        for s in SENDERS:
            self.snapshots[s].on_bios_birth(RCPT, hybrid.crypto_scalarmult_base(self.x[RCPT]))
        self.inbox: list[dict] = []
        self.opened_classical_after_bind = 0
        self.tick = 0

    def keyring(self) -> Keyring:
        return Keyring(RCPT, self.x[RCPT], kem_key=self.kem, kem_bound=self.bound)

    @precondition(lambda self: not self.bound)
    @rule()
    def bind(self) -> None:
        self.bound = True

    @rule(sender=st.sampled_from(SENDERS))
    def refresh_directory(self, sender: str) -> None:
        """The sender reads the Grid's directory now (the KEM key is there once bound)."""
        self.snapshots[sender].on_bios_birth(RCPT, hybrid.crypto_scalarmult_base(self.x[RCPT]),
                                             suite.kem_public_bytes(self.kem) if self.bound else None)

    @rule(sender=st.sampled_from(SENDERS), text=st.text(max_size=30))
    def send(self, sender: str, text: str) -> None:
        self.tick += 1
        k = Keyring(sender, self.x[sender])
        rpub = self.snapshots[sender].pub_for(RCPT)
        rkem = self.snapshots[sender].kem_for(RCPT)
        data = text.encode("utf-8")
        if rkem is not None:
            ct, version, nonce = k.seal_hybrid(rpub, rkem, data), 2, b""
        else:
            from noesis_brain.whisper.nonce import derive_nonce
            nonce = derive_nonce(k.nonce_key(), rpub, self.tick, 0, data)
            ct, version = k.encrypt_for(rpub, data, nonce), 1
        self.inbox.append({"version": version, "from_did": sender, "text": text,
                           "nonce_b64": base64.b64encode(nonce).decode(), "ciphertext_b64": base64.b64encode(ct).decode(),
                           "ciphertext_hash": hashlib.sha256(ct).hexdigest(), "sent_bound": self.bound})

    @precondition(lambda self: self.inbox)
    @rule()
    def receive(self) -> None:
        env = self.inbox.pop(0)
        senders = KeyDirectory()
        for s in SENDERS:
            senders.on_bios_birth(s, hybrid.crypto_scalarmult_base(self.x[s]))
        try:
            got = decrypt_envelope(env, keyring=self.keyring(), directory=senders)
        except HybridRequired:
            assert self.bound and env["version"] == 1
            return
        assert got == env["text"]
        if env["version"] == 1 and self.bound:
            self.opened_classical_after_bind += 1

    @invariant()
    def no_classical_opened_after_bind(self) -> None:
        assert self.opened_classical_after_bind == 0

    @invariant()
    def a_fresh_sender_never_seals_classical_to_a_bound_recipient(self) -> None:
        for s in SENDERS:
            if self.snapshots[s].kem_for(RCPT) is not None:
                assert self.bound


NoDowngrade.TestCase.settings = settings(max_examples=CASES, stateful_step_count=25, deadline=None,
                                         suppress_health_check=list(HealthCheck))
TestNoDowngrade = seed(SEED)(NoDowngrade.TestCase)

/-
The audit chain verifier knows two hash versions (D-AUDIT-01, 2026-12-06):
P-AUDIT-01, P-AUDIT-02, P-AUDIT-03.

  grid/src/audit/chain.ts  `verify`, `matchesLegacy`

`hc` and `hl` are the canonical and the legacy hash of an entry given the previous hash; they stand
for SHA-256 over two different texts, so the proofs assume what the code relies on and nothing more:
`hc` is injective in (prev, entry), `hl` likewise, and no `hc` value equals an `hl` value. `ok`
is one entry's check, `verify` is the loop of `AuditChain.verify`. Interleavings with attacks are
the TLA+ spec verification/tla/AuditChainVersions.tla; the property tests run the real code.
-/

namespace AuditChainVersions

structure Entry where
  ty : Nat          -- event type (an index into the recorded table)
  t : Nat           -- createdAt
  v : Nat           -- the payload, as one value
  stored : Nat      -- the stored hash
  prev : Nat        -- the previous hash the entry records
deriving DecidableEq

/-- What a hash covers besides the previous hash: type, time and payload (not the stored hash). -/
def Entry.fields (e : Entry) : Nat × Nat × Nat := (e.ty, e.t, e.v)

/-- `matchesLegacy` without the hash: created by the boundary at the latest, and a recorded type. -/
def legacyOk (B : Nat) (tbl : Nat → Bool) (e : Entry) : Prop := e.t ≤ B ∧ tbl e.ty = true

variable (hc hl : Nat → Nat × Nat × Nat → Nat) (B : Nat) (tbl : Nat → Bool)

/-- One entry's hash check: the canonical hash, or the legacy hash where the legacy rule allows it. -/
def hashOk (e : Entry) : Prop :=
  e.stored = hc e.prev e.fields ∨ (legacyOk B tbl e ∧ e.stored = hl e.prev e.fields)

/-- `verify`: each entry records the previous stored hash and its own hash checks. -/
def verify : Nat → List Entry → Prop
  | _, [] => True
  | p, e :: rest => e.prev = p ∧ hashOk hc hl B tbl e ∧ verify e.stored rest

variable {hc hl B tbl}

/-- P-AUDIT-01: an entry hashed canonically is accepted, whatever its type or time. -/
theorem canonical_accepted (e : Entry) (h : e.stored = hc e.prev e.fields) : hashOk hc hl B tbl e :=
  Or.inl h

/-- P-AUDIT-02: an entry created after the boundary is accepted only with the canonical hash. -/
theorem late_canonical_only (e : Entry) (hlate : B < e.t) :
    hashOk hc hl B tbl e ↔ e.stored = hc e.prev e.fields := by
  constructor
  · rintro (h | ⟨⟨hb, _⟩, _⟩)
    · exact h
    · exact absurd hb (Nat.not_le.mpr hlate)
  · exact Or.inl

/-- P-AUDIT-02: an entry of a type the table does not record is accepted only canonically. -/
theorem unlisted_canonical_only (e : Entry) (hty : tbl e.ty = false) :
    hashOk hc hl B tbl e ↔ e.stored = hc e.prev e.fields := by
  constructor
  · rintro (h | ⟨⟨_, hl'⟩, _⟩)
    · exact h
    · rw [hty] at hl'; exact absurd hl' (by decide)
  · exact Or.inl

/-- P-AUDIT-02: where the legacy rule applies, a legacy-hashed entry is accepted (the prod rows). -/
theorem legacy_accepted (e : Entry) (hok : legacyOk B tbl e) (h : e.stored = hl e.prev e.fields) :
    hashOk hc hl B tbl e :=
  Or.inr ⟨hok, h⟩

/-- P-AUDIT-03: the verified chain is linked: every entry records the hash the one before stored. -/
theorem verify_linked (p : Nat) (e : Entry) (rest : List Entry)
    (h : verify hc hl B tbl p (e :: rest)) : e.prev = p := h.1

/-- P-AUDIT-03: an entry whose type, time or payload was changed after its hash was made, with the
    stored hash and the recorded previous hash kept, is refused: by either version, whatever the
    legacy rule says. (Assumes: `hc` injective, and no canonical value equals a legacy one.) -/
theorem changed_refused (hinj : ∀ p q x y, hc p x = hc q y → p = q ∧ x = y)
    (hdis : ∀ p q x y, hc p x ≠ hl q y)
    (e f : Entry) (hs : e.stored = hc e.prev e.fields) (hsame : f.stored = e.stored)
    (hne : f.fields ≠ e.fields) : ¬ hashOk hc hl B tbl f := by
  rintro (h | ⟨_, h⟩)
  · exact hne (hinj _ _ _ _ (h.symm.trans (hsame.trans hs))).2
  · exact hdis _ _ _ _ ((hs.symm.trans hsame.symm).trans h)

/-- P-AUDIT-03: a legacy hash is never mistaken for a canonical one: where an entry's stored hash
    is a legacy value, it is not accepted canonically (so the count of legacy rows is exact). -/
theorem legacy_not_canonical (hdis : ∀ p q x y, hc p x ≠ hl q y) (e : Entry)
    (h : e.stored = hl e.prev e.fields) : ¬ e.stored = hc e.prev e.fields := by
  intro hh; exact hdis _ _ _ _ (hh.symm.trans h)

end AuditChainVersions

#print axioms AuditChainVersions.canonical_accepted
#print axioms AuditChainVersions.late_canonical_only
#print axioms AuditChainVersions.unlisted_canonical_only
#print axioms AuditChainVersions.legacy_accepted
#print axioms AuditChainVersions.verify_linked
#print axioms AuditChainVersions.changed_refused
#print axioms AuditChainVersions.legacy_not_canonical

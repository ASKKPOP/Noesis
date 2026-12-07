import Verification.BrainPqKey

/-!
Recovery for a Brain that lost its ML-DSA-44 token key (D-PQC-08, 2026-12-06): P-PQREBIND-01, -02,
and the one-step part of P-PQREBIND-03 (`allowance_opens_nothing`, `rebind_keeps_no_downgrade`, `recovery`).

  grid/src/api/portal/brain-pq-rebind.ts  `decidePqRebindAllow`
  grid/src/db/stores/brain-token-store.ts  `allowPqRebind`, `bindPqKey`
  grid/src/api/brain-bearer-key.ts  `decidePqBind` (BrainPqKey.decidePqBind)

`decideAllow` is the code's decision for a tier-5 administrator (the ladder before it is the
route's; the audit entry after it is the property tests'): a full key code (`x` and a thumbprint)
of this Brain, a live Brain with a key bound, another key. `allowPq` is the store's
`UPDATE … SET pq_rebind_kid = ? WHERE revoked = 0 AND pq_public_key_jwk IS NOT NULL`. Keys stand
for their thumbprints (a kid names one key). Interleavings, key loss and an adversary who breaks
Ed25519 are verification/tla/BrainPqRebind.tla; the property tests run the real code.
-/

namespace BrainPqRebind

open BrainPqKey

variable {X Key : Type} [DecidableEq X] [DecidableEq Key]

/-- The row as the allowance sees it: the Brain's Ed25519 key `x` next to the token row. -/
structure Row (X Key : Type) where
  x : X
  tok : Rec Key

/-- A key code: `x`, and the ML-DSA thumbprint when the code has one. -/
structure Code (X Key : Type) where
  x : X
  kid : Option Key

inductive Allow (Key : Type) where
  | allow (k : Key)
  | refuse (status : Nat)
deriving DecidableEq

/-- `decidePqRebindAllow`, in its order: a full code, a known Brain, live, a key bound, this
    Brain's code, another key. -/
def decideAllow (row : Option (Row X Key)) (code : Option (Code X Key)) : Allow Key :=
  match code with
  | none => .refuse 400
  | some c =>
    match c.kid with
    | none => .refuse 400
    | some k =>
      match row with
      | none => .refuse 404
      | some w =>
        if w.tok.revoked then .refuse 403
        else match w.tok.pq with
          | none => .refuse 409
          | some b =>
            if w.x ≠ c.x then .refuse 409
            else if b = k then .refuse 409
            else .allow k

/-- The store's `allowPqRebind`: a live row with a key bound takes the allowance. -/
def allowPq (r : Rec Key) (k : Key) : Option (Rec Key) :=
  if r.revoked = false ∧ r.pq.isSome then some { r with rebind := some k } else none

/-- P-PQREBIND-01: an allowance needs a full key code of this very Brain, a live Brain with a key
    bound, and names another key than the bound one. -/
theorem allow_needs_everything (row : Option (Row X Key)) (code : Option (Code X Key)) (k : Key)
    (h : decideAllow row code = .allow k) :
    ∃ w b, row = some w ∧ code = some ⟨w.x, some k⟩ ∧ w.tok.revoked = false ∧ w.tok.pq = some b ∧ b ≠ k := by
  unfold decideAllow at h
  cases code with
  | none => simp at h
  | some c =>
    cases hk : c.kid with
    | none => simp [hk] at h
    | some k' =>
      cases row with
      | none => simp [hk] at h
      | some w =>
        cases hr : w.tok.revoked with
        | true => simp [hk, hr] at h
        | false =>
          cases hb : w.tok.pq with
          | none => simp [hk, hr, hb] at h
          | some b =>
            by_cases hx : w.x = c.x
            · by_cases he : b = k'
              · simp [hk, hr, hb, hx, he] at h
              · simp [hk, hr, hb, hx, he] at h
                subst h
                refine ⟨w, b, rfl, ?_, hr, hb, he⟩
                cases c with
                | mk cx ckid => simp_all
            · simp [hk, hr, hb, hx] at h

omit [DecidableEq Key] in
/-- P-PQREBIND-01, the store: only a live row with a key bound takes an allowance, and taking it
    changes neither the bound key nor revocation. -/
theorem store_allow (r r' : Rec Key) (k : Key) (h : allowPq r k = some r') :
    r.revoked = false ∧ r.pq.isSome ∧ r'.pq = r.pq ∧ r'.revoked = r.revoked ∧ r'.rebind = some k := by
  unfold allowPq at h
  by_cases hc : r.revoked = false ∧ r.pq.isSome
  · rw [if_pos hc, Option.some.injEq] at h
    subst h; exact ⟨hc.1, hc.2, rfl, rfl, rfl⟩
  · simp [hc] at h

/-- P-PQREBIND-03: an allowance (only ever taken by a row with a key bound, `store_allow`) opens
    nothing by itself: every token is answered as before it. -/
theorem allowance_opens_nothing (readable : Key → Bool) (r : Rec Key) (k : Key) (hb : r.pq.isSome)
    (t : Token Key) : accepts readable { r with rebind := some k } t = accepts readable r t := by
  obtain ⟨b, hb'⟩ := Option.isSome_iff_exists.mp hb
  cases t <;> simp [accepts, hb']

/-- P-PQREBIND-02: a bound key is replaced (`bind` on a Brain with another key bound) only by the
    key the allowance names. -/
theorem replaced_only_by_allowed (r : Rec Key) (b : Key) (hb : r.pq = some b) (nowS issuedAt : Int)
    (edOk pqOk : Bool) (pub : Key) (h : decidePqBind (some r) nowS issuedAt edOk pqOk pub = .bind) :
    r.rebind = some pub ∧ b ≠ pub := by
  unfold decidePqBind at h
  by_cases hs : skew < (nowS - issuedAt).natAbs
  · simp [hs] at h
  · by_cases hr : r.revoked = true
    · simp [hs, hr] at h
    · cases edOk <;> cases pqOk <;> simp [hs, hr, hb] at h
      by_cases hp : b = pub
      · simp [hp] at h
      · by_cases ha : r.rebind = some pub
        · exact ⟨ha, hp⟩
        · simp [hp, ha] at h

/-- P-PQREBIND-02, the store: replacing a bound key needs the allowance for that very key, and uses
    it up. -/
theorem store_replaces_only_allowed (r r' : Rec Key) (b k : Key) (hb : r.pq = some b)
    (h : bindPq r k = some r') : r.rebind = some k ∧ r'.pq = some k ∧ r'.rebind = none := by
  have h1 := store_binds_once r k (by simp [h])
  have h2 := store_binds_that_key r r' k h
  refine ⟨?_, h2.1, h2.2.2⟩
  rcases h1.1 with ha | ⟨hn, _⟩
  · exact ha
  · simp [hb] at hn

/-- P-PQREBIND-03 (P-BRAINPQ-01 through a rebind): once replaced, no Ed25519 token opens and the old key is closed. -/
theorem rebind_keeps_no_downgrade (readable : Key → Bool) (r r' : Rec Key) (b k : Key) (hne : b ≠ k)
    (h : bindPq r k = some r') :
    accepts readable r' .ed = false ∧ accepts readable r' (.pq b) = false := by
  have h2 := store_binds_that_key r r' k h
  refine ⟨no_downgrade readable r' k h2.1, ?_⟩
  simp [accepts, h2.1, Ne.symm hne]

/-- The administrator can always unlock a Brain that lost its key: a live Brain with key `b` bound,
    given this Brain's code for another key `k`, is allowed; the Brain's next good bind of `k` is
    then `bind`. -/
theorem recovery (w : Row X Key) (b k : Key) (hb : w.tok.pq = some b) (hl : w.tok.revoked = false)
    (hne : b ≠ k) (nowS : Int) :
    decideAllow (some w) (some ⟨w.x, some k⟩) = .allow k ∧
    decidePqBind (some { w.tok with rebind := some k }) nowS nowS true true k = .bind := by
  constructor
  · simp [decideAllow, hl, hb, hne]
  · simp [decidePqBind, skew, hl, hb, hne]

end BrainPqRebind

#print axioms BrainPqRebind.allow_needs_everything
#print axioms BrainPqRebind.store_allow
#print axioms BrainPqRebind.allowance_opens_nothing
#print axioms BrainPqRebind.replaced_only_by_allowed
#print axioms BrainPqRebind.store_replaces_only_allowed
#print axioms BrainPqRebind.rebind_keeps_no_downgrade
#print axioms BrainPqRebind.recovery

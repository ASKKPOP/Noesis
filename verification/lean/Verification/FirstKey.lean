import Verification.BrainPqKey
import Verification.HybridKem

/-!
The first Brain key of a Nous whose Civic-DID names none (D-SEC-13, 2026-12-06): P-FIRSTKEY-01,
-02, and the one-step part of -03.

  grid/src/api/portal/brain-first-key.ts  `decideFirstKeyAllow`
  grid/src/api/routes/brain-token.ts  `decideFirstRegistration`
  grid/src/db/stores/brain-token-store.ts  `allowFirstKey`, `insertFirstKey`, `bindPqKey`
  grid/src/api/brain-bearer-key.ts  `brainBearerKeyring`, `decidePqBind` (BrainPqKey)
  grid/src/api/brain-kem-key.ts  `decideKemBind`'s pin step (the rest is HybridKem's)

`decideAllow` is the code's decision for a tier-5 administrator (the ladder before it is the
route's; the audit entry after it is the property tests'). `decideRegistration` is the register
route's decision before the signature check (the signature itself is the property tests'). `State`
is the store: the allowance table and the Brain's token row with its Ed25519 key. `insertFirst` is
`INSERT IGNORE INTO brain_tokens … SELECT … FROM brain_first_key_allowances WHERE key_x = ?`, then
the allowance's `DELETE`. Keys stand for their thumbprints (a kid names one key). Interleavings,
an attacker who registers first and the fall of Ed25519 are verification/tla/BrainFirstKey.tla;
the property tests run the real code.
-/

namespace FirstKey

open BrainPqKey

variable {X Key : Type} [DecidableEq X] [DecidableEq Key]

/-- A key code: the Ed25519 key `x`, and the ML-DSA thumbprint when the code has one. -/
structure Code (X Key : Type) where
  x : X
  kid : Option Key

/-- The Nous's Civic-DID as the allowance sees it: active, and the Brain key it names, if any. -/
structure Civic (X : Type) where
  active : Bool
  enrolled : Option X

inductive Allow (X Key : Type) where
  | allow (c : Code X Key)
  | refuse (status : Nat)

/-- `decideFirstKeyAllow`, in its order: a key code (400), not the DID's own computable key (403),
    an active Civic-DID (409) naming no Brain key (409), no Brain token yet (409). -/
def decideAllow (code : Option (Code X Key)) (derived : X) (civic : Option (Civic X)) (rowExists : Bool) :
    Allow X Key :=
  match code with
  | none => .refuse 400
  | some c =>
    if c.x = derived then .refuse 403
    else match civic with
      | none => .refuse 409
      | some v =>
        if v.active = false then .refuse 409
        else if v.enrolled.isSome then .refuse 409
        else if rowExists then .refuse 409
        else .allow c

inductive Reg (Key : Type) where
  | enrolled
  | registered
  | allowed (pin : Option Key)
  | refuse (status : Nat)
deriving DecidableEq

/-- `decideFirstRegistration`: a Civic-DID with a key takes only that key (D-V3-39, as before); a
    Brain with a row is answered as before (D-SEC-05); else only the allowed key, with its pin. -/
def decideRegistration (enrolled : Option X) (rowExists : Bool) (allowance : Option (Code X Key)) (x : X) :
    Reg Key :=
  match enrolled with
  | some e => if x = e then .enrolled else .refuse 403
  | none =>
    if rowExists then .registered
    else match allowance with
      | some a => if a.x = x then .allowed a.kid else .refuse 403
      | none => .refuse 403

/-- The store: the allowance, and the Brain's token row next to its Ed25519 key. -/
structure State (X Key : Type) where
  allowance : Option (Code X Key)
  row : Option (X × Rec Key)

/-- `allowFirstKey`: a newer allowance replaces an unused one. -/
def allowFirst (s : State X Key) (c : Code X Key) : State X Key := { s with allowance := some c }

/-- `insertFirstKey`: a row only if there is none and the allowance names this very key; the row
    starts with no ML-DSA key and the allowance's thumbprint as its pin; the allowance is used up. -/
def insertFirst (s : State X Key) (x : X) : Option (State X Key) :=
  match s.row, s.allowance with
  | none, some a =>
    if a.x = x then some { allowance := none, row := some (x, { revoked := false, pq := none, rebind := a.kid }) }
    else none
  | _, _ => none

omit [DecidableEq Key] in
/-- P-FIRSTKEY-01: an allowance needs a key code whose key is not the DID's computable one, an
    active Civic-DID that names no Brain key, and no Brain token yet; it allows exactly that code. -/
theorem allow_needs_everything (code : Option (Code X Key)) (derived : X) (civic : Option (Civic X))
    (rowExists : Bool) (c : Code X Key) (h : decideAllow code derived civic rowExists = .allow c) :
    code = some c ∧ c.x ≠ derived ∧ civic = some ⟨true, none⟩ ∧ rowExists = false := by
  unfold decideAllow at h
  cases code with
  | none => simp at h
  | some c' =>
    by_cases hd : c'.x = derived
    · simp [hd] at h
    · cases civic with
      | none => simp [hd] at h
      | some v =>
        cases v with
        | mk active enrolled =>
          cases active <;> cases enrolled <;> cases rowExists <;> simp [hd] at h
          subst h; exact ⟨rfl, hd, rfl, rfl⟩

omit [DecidableEq Key] in
/-- P-FIRSTKEY-02: with no key named by the Civic-DID and no row, a registration goes on only with
    the key the allowance names, and carries its pin. -/
theorem registration_takes_only_allowed (allowance : Option (Code X Key)) (x : X) (p : Option Key)
    (h : decideRegistration none false allowance x = .allowed p) :
    ∃ a, allowance = some a ∧ a.x = x ∧ a.kid = p := by
  unfold decideRegistration at h
  cases allowance with
  | none => simp at h
  | some a =>
    by_cases hx : a.x = x
    · simp [hx] at h; exact ⟨a, rfl, hx, h⟩
    · simp [hx] at h

omit [DecidableEq Key] in
/-- P-FIRSTKEY-02: no allowance, no first key — whoever comes first. -/
theorem no_allowance_refused (x : X) : decideRegistration (Key := Key) none false none x = .refuse 403 := by
  simp [decideRegistration]

omit [DecidableEq Key] in
/-- P-FIRSTKEY-02: a Civic-DID with a key is answered exactly as before, whatever any allowance says. -/
theorem enrolled_unchanged (e x : X) (rowExists : Bool) (allowance : Option (Code X Key)) :
    decideRegistration (some e) rowExists allowance x = if x = e then .enrolled else .refuse 403 := by
  simp [decideRegistration]

omit [DecidableEq Key] in
/-- P-FIRSTKEY-02: a Brain that already has a row is answered as before (re-registering changes nothing). -/
theorem registered_unchanged (allowance : Option (Code X Key)) (x : X) :
    decideRegistration none true allowance x = .registered := by
  simp [decideRegistration]

omit [DecidableEq Key] in
/-- P-FIRSTKEY-02, the store: a first row appears only for the allowed key, starts with no ML-DSA key,
    pinned to the allowance's thumbprint, live; and the allowance is used up. -/
theorem insert_first_only_allowed (s s' : State X Key) (x : X) (h : insertFirst s x = some s') :
    ∃ a, s.row = none ∧ s.allowance = some a ∧ a.x = x ∧
      s'.row = some (x, { revoked := false, pq := none, rebind := a.kid }) ∧ s'.allowance = none := by
  unfold insertFirst at h
  cases hr : s.row with
  | some w => simp [hr] at h
  | none =>
    cases ha : s.allowance with
    | none => simp [hr, ha] at h
    | some a =>
      by_cases hx : a.x = x
      · simp [hr, ha, hx] at h
        subst h; exact ⟨a, rfl, rfl, hx, rfl, rfl⟩
      · simp [hr, ha, hx] at h

omit [DecidableEq Key] in
/-- P-FIRSTKEY-02, the store: once a row exists, no allowance is read again — nothing is inserted. -/
theorem insert_first_needs_no_row (s : State X Key) (w : X × Rec Key) (hr : s.row = some w) (x : X) :
    insertFirst s x = none := by
  simp [insertFirst, hr]

/-- P-FIRSTKEY-03: a pinned row with no key bound opens no token — no Ed25519 token, no ML-DSA one. -/
theorem pin_opens_nothing (readable : Key → Bool) (r : Rec Key) (p : Key) (hn : r.pq = none)
    (hp : r.rebind = some p) (t : Token Key) : accepts readable r t = false := by
  cases t <;> simp [accepts, hn, hp]

/-- P-FIRSTKEY-03: a pinned row binds only its pin — the route's verdict, and the store's write. -/
theorem pin_binds_only_pinned (r : Rec Key) (p : Key) (hn : r.pq = none) (hp : r.rebind = some p)
    (nowS issuedAt : Int) (edOk pqOk : Bool) (k : Key) :
    (decidePqBind (some r) nowS issuedAt edOk pqOk k = .bind → k = p) ∧ ((bindPq r k).isSome → k = p) := by
  constructor
  · intro h
    unfold decidePqBind at h
    by_cases hs : skew < (nowS - issuedAt).natAbs
    · simp [hs] at h
    · by_cases hr : r.revoked = true
      · simp [hs, hr] at h
      · by_cases hk : p = k
        · exact hk.symm
        · cases edOk <;> cases pqOk <;> simp [hs, hr, hn, hp, hk] at h
  · intro h
    have h1 := store_binds_once r k h
    rcases h1.1 with ha | ⟨_, hz⟩
    · rw [hp] at ha; exact (Option.some.inj ha).symm
    · rw [hp] at hz; exact absurd hz (by simp)

/-- P-FIRSTKEY-03: once the pinned key binds, only that key's tokens open, never Ed25519. -/
theorem pinned_then_only_pin (readable : Key → Bool) (r r' : Rec Key) (p : Key) (hb : bindPq r p = some r')
    (t : Token Key) (ht : accepts readable r' t = true) : t = .pq p := by
  have h2 := store_binds_that_key r r' p hb
  cases t with
  | ed => simp [no_downgrade readable r' p h2.1] at ht
  | pq k => rw [(Option.some.inj ((pq_only_bound readable r' k ht).1.symm.trans h2.1))]

section Kem

variable {Kem : Type} [DecidableEq Kem]

/-- register-kem's `decideKemBind` with D-SEC-13's step: once the request passes the signature
    checks, a row whose pin still waits for its ML-DSA key binds no ML-KEM key (409
    `pq_key_not_bound`); otherwise P3's verdict (HybridKem). `pin` is the row's `pq_rebind_kid`.
    In the code the step sits after the ML-DSA signature check and before the bound-key check, so
    every refusal before it is P3's and every answer after it becomes 409 — what this states. -/
def decideKemFirst (pin : Option Key) (r : HybridKem.Rec Key Kem) (nowS issuedAt : Int) (edOk pqOk : Bool)
    (pub : Kem) : HybridKem.Verdict :=
  match HybridKem.decideKemBind (some r) nowS issuedAt edOk pqOk pub with
  | .refuse s => .refuse s
  | v => if r.pq.isNone && pin.isSome then .refuse 409 else v

omit [DecidableEq X] [DecidableEq Key] in
/-- P-FIRSTKEY-03: while the pin waits for its ML-DSA key, no ML-KEM key binds (nor is confirmed). -/
theorem pin_blocks_kem (pin : Option Key) (p : Key) (hp : pin = some p) (r : HybridKem.Rec Key Kem)
    (hn : r.pq = none) (nowS issuedAt : Int) (edOk pqOk : Bool) (pub : Kem) :
    ∃ s, decideKemFirst pin r nowS issuedAt edOk pqOk pub = .refuse s := by
  unfold decideKemFirst
  cases h : HybridKem.decideKemBind (some r) nowS issuedAt edOk pqOk pub with
  | refuse s => exact ⟨s, rfl⟩
  | bind => exact ⟨409, by simp [hn, hp]⟩
  | same => exact ⟨409, by simp [hn, hp]⟩

omit [DecidableEq X] [DecidableEq Key] in
/-- P-FIRSTKEY-03: so on a pinned row a KEM key binds only once an ML-DSA key is bound, and only
    with a valid ML-DSA signature (by `pin_binds_only_pinned`, the owner's pinned key). -/
theorem pinned_kem_needs_pq (pin : Option Key) (p : Key) (hp : pin = some p) (r : HybridKem.Rec Key Kem)
    (nowS issuedAt : Int) (edOk pqOk : Bool) (pub : Kem)
    (h : decideKemFirst pin r nowS issuedAt edOk pqOk pub = .bind ∨ decideKemFirst pin r nowS issuedAt edOk pqOk pub = .same) :
    r.pq.isSome = true ∧ pqOk = true ∧ edOk = true := by
  cases hq : r.pq with
  | none =>
    obtain ⟨s, hs⟩ := pin_blocks_kem pin p hp r hq nowS issuedAt edOk pqOk pub
    rw [hs] at h; simp at h
  | some k =>
    have hb : HybridKem.decideKemBind (some r) nowS issuedAt edOk pqOk pub = .bind ∨
        HybridKem.decideKemBind (some r) nowS issuedAt edOk pqOk pub = .same := by
      unfold decideKemFirst at h
      cases hv : HybridKem.decideKemBind (some r) nowS issuedAt edOk pqOk pub with
      | refuse s => rw [hv] at h; simp at h
      | bind => exact Or.inl rfl
      | same => exact Or.inr rfl
    obtain ⟨he, _, r0, hr0, _, hpq⟩ := HybridKem.bind_needs_everything (some r) nowS issuedAt edOk pqOk pub hb
    cases hr0
    exact ⟨by simp [hq], hpq (by simp [hq]), he⟩

omit [DecidableEq X] [DecidableEq Key] in
/-- Every other row is answered exactly as P3 answers it: no pin, or an ML-DSA key bound (which
    includes a D-PQC-08 allowance on a bound key). -/
theorem kem_unpinned_unchanged (pin : Option Key) (r : HybridKem.Rec Key Kem) (h : pin = none ∨ r.pq.isSome = true)
    (nowS issuedAt : Int) (edOk pqOk : Bool) (pub : Kem) :
    decideKemFirst pin r nowS issuedAt edOk pqOk pub = HybridKem.decideKemBind (some r) nowS issuedAt edOk pqOk pub := by
  unfold decideKemFirst
  have hg : (r.pq.isNone && pin.isSome) = false := by
    rcases h with h | h
    · simp [h]
    · cases hq : r.pq <;> simp_all
  cases HybridKem.decideKemBind (some r) nowS issuedAt edOk pqOk pub <;> simp [hg]

end Kem

/-- The owner can always come in: an administrator allows the owner's full key code for an active
    Civic-DID with no Brain key and no row; the Brain's registration with that key is `allowed` and
    inserts the pinned row; its bind of the pinned key is `bind` and opens its tokens. -/
theorem recovery (readable : Key → Bool) (c : Code X Key) (derived : X) (p : Key) (hc : c.kid = some p)
    (hd : c.x ≠ derived) (hread : readable p = true) (nowS : Int) :
    decideAllow (some c) derived (some ⟨true, none⟩) false = .allow c ∧
    decideRegistration none false (some c) c.x = .allowed (some p) ∧
    insertFirst (allowFirst ⟨none, none⟩ c) c.x =
      some ⟨none, some (c.x, { revoked := false, pq := none, rebind := some p })⟩ ∧
    decidePqBind (some { revoked := false, pq := none, rebind := some p }) nowS nowS true true p = .bind ∧
    ∃ r', bindPq { revoked := false, pq := none, rebind := some p } p = some r' ∧ accepts readable r' (.pq p) = true := by
  refine ⟨by simp [decideAllow, hd], by simp [decideRegistration, hc], by simp [insertFirst, allowFirst, hc],
    by simp [decidePqBind, skew], ⟨{ revoked := false, pq := some p, rebind := none }, by simp [bindPq],
    by simp [accepts, hread]⟩⟩

end FirstKey

#print axioms FirstKey.allow_needs_everything
#print axioms FirstKey.registration_takes_only_allowed
#print axioms FirstKey.no_allowance_refused
#print axioms FirstKey.enrolled_unchanged
#print axioms FirstKey.registered_unchanged
#print axioms FirstKey.insert_first_only_allowed
#print axioms FirstKey.insert_first_needs_no_row
#print axioms FirstKey.pin_opens_nothing
#print axioms FirstKey.pin_binds_only_pinned
#print axioms FirstKey.pinned_then_only_pin
#print axioms FirstKey.recovery
#print axioms FirstKey.pin_blocks_kem
#print axioms FirstKey.pinned_kem_needs_pq
#print axioms FirstKey.kem_unpinned_unchanged

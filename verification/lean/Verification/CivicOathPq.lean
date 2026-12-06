import Verification.BrainPqKey
/-
The Brain key code and the hybrid civic oath (D-PQC-07, 2026-12-06): P-OATHPQ-01, -02, -03.

  grid/src/api/civic-oath-pq.ts  `parseBrainKeyCode`, `decideCivicOath`
  grid/src/api/routes/registry.ts  the Civic-DID request; brain-token.ts  /brain/token/register
  brain/src/noesis_brain/wire/enrollment.py, brain-rs/src/enroll.rs  `public_key_code`

`parse` is `parseBrainKeyCode` on the characters of the text (a part is 43 base64url characters).
`decideOath` is `decideCivicOath` (the signature checks arrive as `edOk`, `pqOk`; keys and thumbprints
are compared for equality). `rowAt` is the token row `/brain/token/register` inserts: the ML-DSA key
stored with the Civic-DID, already bound; `BrainPqKey.accepts` and `BrainPqKey.decidePqBind` then
say which tokens open and what register-pq answers. Interleavings and an adversary who breaks
Ed25519 are the TLA+ spec verification/tla/CivicOathPq.tla; the property tests run the real code.
-/

namespace CivicOathPq

/-! ### P-OATHPQ-01: the key code -/

/-- A base64url character. -/
def b64 (c : Char) : Bool := c.isAlphanum || c = '-' || c = '_'

/-- One part: 43 base64url characters (32 bytes, no padding). -/
def part (s : List Char) : Bool := s.length = 43 && s.all b64

/-- `parseBrainKeyCode`: `x` alone, or `x` + '.' + the thumbprint; nothing else. -/
def parse (s : List Char) : Option (List Char × Option (List Char)) :=
  if part s then some (s, none)
  else if s.length = 87 && (s.drop 43).head? = some '.' && part (s.take 43) && part (s.drop 44)
    then some (s.take 43, some (s.drop 44))
  else none

/-- What the Brain prints is what the Grid reads back. -/
theorem parse_key_code (x k : List Char) (hx : part x = true) (hk : part k = true) :
    parse (x ++ '.' :: k) = some (x, some k) := by
  have hxl : x.length = 43 := by simp [part] at hx; exact hx.1
  have hkl : k.length = 43 := by simp [part] at hk; exact hk.1
  have hnot : part (x ++ '.' :: k) = false := by simp [part, hxl, hkl]
  have ht : (x ++ '.' :: k).take 43 = x := List.take_left' hxl
  have h43 : (x ++ '.' :: k).drop 43 = '.' :: k := List.drop_left' hxl
  have hd : (x ++ '.' :: k).drop 44 = k := by
    have e : x ++ '.' :: k = (x ++ ['.']) ++ k := by simp
    rw [e]; exact List.drop_left' (by simp [hxl])
  simp [parse, hnot, h43, ht, hd, hx, hk, hxl, hkl]

/-- An older Brain's Ed25519 key alone still files, with no thumbprint. -/
theorem parse_key_only (x : List Char) (hx : part x = true) : parse x = some (x, none) := by
  simp [parse, hx]

/-- Whatever files is one of the two shapes, and the parts are well formed. -/
theorem parse_sound (s x : List Char) (k : Option (List Char)) (h : parse s = some (x, k)) :
    part x = true ∧ (k = none ∧ s = x ∨ ∃ kk, k = some kk ∧ part kk = true ∧ s = x ++ '.' :: kk) := by
  unfold parse at h
  by_cases hp : part s = true
  · simp [hp] at h; obtain ⟨rfl, rfl⟩ := h; exact ⟨hp, Or.inl ⟨rfl, rfl⟩⟩
  · simp [hp] at h
    obtain ⟨⟨⟨⟨hl, hdot⟩, ht⟩, hd⟩, rfl, rfl⟩ := h
    refine ⟨ht, Or.inr ⟨_, rfl, hd, ?_⟩⟩
    have hlt : 43 < s.length := by omega
    have hc : s[43] = '.' := by
      have e : (s.drop 43).head? = some s[43] := by rw [List.drop_eq_getElem_cons hlt]; rfl
      simp only [List.head?_drop] at e hdot
      rw [e] at hdot; exact Option.some.inj hdot
    have h2 : s.drop 43 = '.' :: s.drop 44 := by rw [List.drop_eq_getElem_cons hlt, hc]
    calc s = s.take 43 ++ s.drop 43 := (List.take_append_drop 43 s).symm
      _ = s.take 43 ++ '.' :: s.drop 44 := by rw [h2]

/-! ### P-OATHPQ-02: issuance -/

variable {X K : Type} [DecidableEq X] [DecidableEq K]

/-- The approved registration: the filed Ed25519 key (none for an unbound approval) and thumbprint. -/
structure Approval (X K : Type) where
  x : Option X
  kid : Option K

/-- The hybrid oath, checked: its ML-DSA key's thumbprint and the two signature checks. -/
structure Hybrid (K : Type) where
  kid : K
  edOk : Bool
  pqOk : Bool

inductive Verdict where
  | issue (pq : Bool)
  | refuse (status : Nat)
deriving DecidableEq

/-- The gate of a Portal-gated Grid: no approval 403; a filed Ed25519 key another key 403. -/
def gate (gated : Bool) (approval : Option (Approval X K)) (x : Option X) : Option Verdict :=
  if gated then
    match approval with
    | none => some (.refuse 403)
    | some a => match a.x with
      | some ax => if x = some ax then none else some (.refuse 403)
      | none => none
  else none

/-- The thumbprint the approval was filed with (a Grid without the gate files none). -/
def filed (gated : Bool) (approval : Option (Approval X K)) : Option K :=
  if gated then approval.bind (·.kid) else none

/-- `decideCivicOath`, in its order: the gate, the hybrid signatures, then the filed thumbprint. -/
def decideOath (gated : Bool) (approval : Option (Approval X K)) (x : Option X) (hybrid : Option (Hybrid K)) : Verdict :=
  match gate gated approval x with
  | some v => v
  | none =>
    match hybrid with
    | some h =>
      if !h.edOk then .refuse 401
      else if !h.pqOk then .refuse 401
      else match filed gated approval with
        | some k => if h.kid = k then .issue true else .refuse 403
        | none => .issue true
    | none =>
      match filed gated approval with
      | some _ => .refuse 403
      | none => .issue false

/-- P-OATHPQ-02: an approval filed with a thumbprint issues only on the hybrid oath of that very
    ML-DSA key, with both signatures valid. -/
theorem no_downgrade (approval : Approval X K) (k : K) (hk : approval.kid = some k) (x : Option X)
    (hybrid : Option (Hybrid K)) (pq : Bool) (h : decideOath true (some approval) x hybrid = .issue pq) :
    ∃ hh, hybrid = some hh ∧ hh.kid = k ∧ hh.edOk = true ∧ hh.pqOk = true ∧ pq = true := by
  have hf : filed true (some approval) = some k := by simp [filed, hk]
  unfold decideOath at h
  cases hg : gate true (some approval) x with
  | some v => simp [hg] at h; simp [gate] at hg; split at hg <;> (try split at hg) <;> simp_all
  | none =>
    rw [hg] at h
    cases hybrid with
    | none => simp [hf] at h
    | some hh =>
      obtain ⟨kid, edOk, pqOk⟩ := hh
      cases edOk <;> cases pqOk <;> simp [hf] at h
      by_cases e : kid = k <;> simp_all

/-- P-OATHPQ-02: the Ed25519 oath alone is refused for such an approval. -/
theorem ed_only_refused (approval : Approval X K) (k : K) (hk : approval.kid = some k) (x : Option X) :
    ∀ pq, decideOath true (some approval) x none ≠ .issue pq := by
  intro pq h; obtain ⟨_, hh, _⟩ := no_downgrade approval k hk x none pq h; simp at hh

/-- P-OATHPQ-02: hybrid parts that are sent must verify, whatever was filed. -/
theorem sent_parts_verify (gated : Bool) (approval : Option (Approval X K)) (x : Option X) (hh : Hybrid K)
    (pq : Bool) (h : decideOath gated approval x (some hh) = .issue pq) : hh.edOk = true ∧ hh.pqOk = true := by
  unfold decideOath at h
  cases hg : gate gated approval x with
  | some v =>
    rw [hg] at h; subst h; simp [gate] at hg
    split at hg <;> (try split at hg) <;> (try split at hg) <;> simp_all
  | none =>
    rw [hg] at h
    obtain ⟨kid, edOk, pqOk⟩ := hh
    cases edOk <;> cases pqOk <;> simp at h ⊢

/-- The filed Ed25519 key is the one that swore the oath. -/
theorem enrolled_key (approval : Approval X K) (ax : X) (hx : approval.x = some ax) (x : Option X)
    (hybrid : Option (Hybrid K)) (pq : Bool) (h : decideOath true (some approval) x hybrid = .issue pq) : x = some ax := by
  by_cases hne : x = some ax
  · exact hne
  have hg : gate true (some approval) x = some (.refuse 403) := by simp [gate, hx, hne]
  simp [decideOath, hg] at h

/-- P-OATHPQ-01 (the Brain's side): the Brain's own request — its filed Ed25519 key and the hybrid
    oath of its filed ML-DSA key, both signed — is issued, with the key stored. -/
theorem brain_request_issues (bx : X) (bk : K) :
    decideOath true (some ⟨some bx, some bk⟩) (some bx) (some ⟨bk, true, true⟩) = .issue true := by
  simp [decideOath, gate, filed]

/-- An Ed25519-only filing takes the Ed25519 oath as before D-PQC-07, with no ML-DSA key. -/
theorem legacy_unchanged (bx : X) :
    decideOath true (some (⟨some bx, none⟩ : Approval X K)) (some bx) none = .issue false := by
  simp [decideOath, gate, filed]

/-! ### P-OATHPQ-03: the token row starts bound -/

/-- `/brain/token/register`: the row inserted for a Civic-DID issued with ML-DSA key `stored`. -/
def rowAt (stored : Option K) : BrainPqKey.Rec K := { revoked := false, pq := stored }

/-- A Civic-DID issued on the hybrid oath: no Ed25519 bearer token opens, from the first. -/
theorem no_ed_from_first (readable : K → Bool) (k : K) :
    BrainPqKey.accepts readable (rowAt (some k)) .ed = false :=
  BrainPqKey.no_downgrade readable _ k rfl

/-- … its ML-DSA tokens open (a key the Grid can read), and no other key's. -/
theorem pq_from_first (readable : K → Bool) (k k' : K) (hr : readable k = true) :
    BrainPqKey.accepts readable (rowAt (some k)) (.pq k') = true ↔ k' = k := by
  constructor
  · intro h; exact (Option.some.inj (BrainPqKey.pq_only_bound readable _ k' h).1).symm
  · intro h; subst h; simp [BrainPqKey.accepts, rowAt, hr]

/-- … and register-pq answers `same` for that key and 409 for any other (every check passed). -/
theorem register_pq_after (k k' : K) (nowS : Int) :
    BrainPqKey.decidePqBind (some (rowAt (some k))) nowS nowS true true k' = (if k = k' then .same else .refuse 409) := by
  simp [BrainPqKey.decidePqBind, BrainPqKey.skew, rowAt]

end CivicOathPq

#print axioms CivicOathPq.parse_key_code
#print axioms CivicOathPq.parse_sound
#print axioms CivicOathPq.no_downgrade
#print axioms CivicOathPq.ed_only_refused
#print axioms CivicOathPq.sent_parts_verify
#print axioms CivicOathPq.enrolled_key
#print axioms CivicOathPq.brain_request_issues
#print axioms CivicOathPq.legacy_unchanged
#print axioms CivicOathPq.no_ed_from_first
#print axioms CivicOathPq.pq_from_first
#print axioms CivicOathPq.register_pq_after

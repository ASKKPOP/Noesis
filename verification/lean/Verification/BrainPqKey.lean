/-
A Brain's ML-DSA-44 bearer-token key (D-PQC-06, 2026-12-05): P-BRAINPQ-01, -02, -03.

  grid/src/api/brain-bearer-key.ts  `decidePqBind`, `brainBearerKeyring`
  grid/src/db/stores/brain-token-store.ts  `bindPqKey`
  grid/src/api/preHandlers/tryDid.ts  the Brain-token branch
  brain/src/noesis_brain/wire/enrollment.py, brain-rs/src/enroll.rs  `classify_pq_bind`

`decidePqBind` is the code's (the signature checks arrive as `edOk`, `pqOk`; keys are compared by
their `pub`). `accepts` is how `tryDid` takes a Brain's bearer token: the keyring is the bound
ML-DSA key if any (and only if the Grid can read it), else the Ed25519 key; a revoked Brain opens
nothing. `bindPq` is the store's `UPDATE … WHERE revoked = 0 AND (pq_rebind_kid = ? OR
(pq_public_key_jwk IS NULL AND pq_rebind_kid IS NULL))`. D-PQC-08 added `rebind`, the one key a tier-5
administrator allowed to replace the bound one (keys stand for their thumbprints: a kid names one
key); with no allowance pending the rules are D-PQC-06's exactly (`bind_once`, `store_binds_once`).
The allowance itself is BrainPqRebind.lean. D-SEC-13: on a row with no key yet, `rebind` is the pin
of a first key allowed with a key code — no Ed25519 token opens and only that key binds
(FirstKey.lean).
Interleavings and an adversary who breaks Ed25519 are the TLA+ spec verification/tla/BrainPqKey.tla;
the property tests run the real code.
-/

namespace BrainPqKey

variable {Key : Type} [DecidableEq Key]

structure Rec (Key : Type) where
  revoked : Bool
  pq : Option Key
  /-- D-PQC-08: the key an administrator allowed to replace `pq` (`pq_rebind_kid`); with no `pq`
      yet, D-SEC-13's pin: the one key that may bind first. -/
  rebind : Option Key := none

inductive Verdict where
  | bind
  | same
  | refuse (status : Nat)
deriving DecidableEq

/-- `PQ_BIND_SKEW_S`. -/
def skew : Nat := 300

/-- `decidePqBind`, in its order: fresh, known, live, Ed25519 signature, ML-DSA signature, then
    bind once (the same key again is `same`; another key only if the allowance names it, else 409);
    with no key bound, a pin admits only its key (D-SEC-13, else 409). -/
def decidePqBind (rec : Option (Rec Key)) (nowS issuedAt : Int) (edOk pqOk : Bool) (pub : Key) : Verdict :=
  if skew < (nowS - issuedAt).natAbs then .refuse 401
  else match rec with
    | none => .refuse 403
    | some r =>
      if r.revoked then .refuse 403
      else if !edOk then .refuse 401
      else if !pqOk then .refuse 401
      else match r.pq with
        | some b => if b = pub then .same else if r.rebind = some pub then .bind else .refuse 409
        | none => if r.rebind = none ∨ r.rebind = some pub then .bind else .refuse 409

/-- The store's `bindPqKey`: only a live row whose allowance (or pin) names `k`, or with no key and
    no pin yet, takes it; the allowance is used up. -/
def bindPq (r : Rec Key) (k : Key) : Option (Rec Key) :=
  if r.revoked = false ∧ (r.rebind = some k ∨ (r.pq = none ∧ r.rebind = none)) then some { r with pq := some k, rebind := none } else none

/-- A bearer token: Ed25519 (a valid signature by the Brain's Ed25519 key) or ML-DSA by key `k`. -/
inductive Token (Key : Type) where
  | ed
  | pq (k : Key)

/-- `brainBearerKeyring` + `tryDid`: the bound ML-DSA key if any (readable), else none while a pin
    waits (D-SEC-13), else Ed25519. -/
def accepts (readable : Key → Bool) (r : Rec Key) : Token Key → Bool
  | .ed => !r.revoked && r.pq.isNone && r.rebind.isNone
  | .pq k => !r.revoked && decide (r.pq = some k) && readable k

/-- P-BRAINPQ-01: once a key is bound, no Ed25519 token is accepted. -/
theorem no_downgrade (readable : Key → Bool) (r : Rec Key) (b : Key) (hb : r.pq = some b) :
    accepts readable r .ed = false := by
  simp [accepts, hb]

/-- P-BRAINPQ-01: an accepted ML-DSA token is signed by the bound key, and the Brain is live. -/
theorem pq_only_bound (readable : Key → Bool) (r : Rec Key) (k : Key)
    (h : accepts readable r (.pq k) = true) : r.pq = some k ∧ r.revoked = false ∧ readable k = true := by
  simp [accepts] at h
  exact ⟨h.1.2, h.1.1, h.2⟩

/-- P-BRAINPQ-01: a bound key the Grid cannot read refuses every token — no fallback to Ed25519. -/
theorem unreadable_refuses_all (readable : Key → Bool) (r : Rec Key) (b : Key) (hb : r.pq = some b)
    (hu : readable b = false) (t : Token Key) : accepts readable r t = false := by
  cases t with
  | ed => exact no_downgrade readable r b hb
  | pq k =>
    by_cases hk : k = b
    · subst hk; simp [accepts, hu]
    · simp [accepts, hb, Ne.symm hk]

/-- Before binding, the Brain's Ed25519 tokens work (a Grid of D-PQC-06 breaks no Brain), unless
    its first key was allowed with a key code (D-SEC-13: then none until that key binds). -/
theorem ed_until_bound (readable : Key → Bool) (r : Rec Key) (hn : r.pq = none) (hp : r.rebind = none)
    (hl : r.revoked = false) : accepts readable r .ed = true := by
  simp [accepts, hn, hp, hl]

/-- A revoked Brain opens nothing and binds nothing. -/
theorem revoked_refused (readable : Key → Bool) (r : Rec Key) (hr : r.revoked = true) (t : Token Key)
    (nowS issuedAt : Int) (edOk pqOk : Bool) (pub : Key) :
    accepts readable r t = false ∧ ∃ s, decidePqBind (some r) nowS issuedAt edOk pqOk pub = .refuse s := by
  refine ⟨by cases t <;> simp [accepts, hr], ?_⟩
  unfold decidePqBind
  by_cases hs : skew < (nowS - issuedAt).natAbs
  · exact ⟨401, by simp [hs]⟩
  · exact ⟨403, by simp [hs, hr]⟩

/-- P-BRAINPQ-02: binding (or confirming) needs both signatures, a fresh request and a known,
    live Brain. -/
theorem bind_needs_everything (rec : Option (Rec Key)) (nowS issuedAt : Int) (edOk pqOk : Bool) (pub : Key)
    (h : decidePqBind rec nowS issuedAt edOk pqOk pub = .bind ∨ decidePqBind rec nowS issuedAt edOk pqOk pub = .same) :
    edOk = true ∧ pqOk = true ∧ (nowS - issuedAt).natAbs ≤ skew ∧ ∃ r, rec = some r ∧ r.revoked = false := by
  unfold decidePqBind at h
  by_cases hs : skew < (nowS - issuedAt).natAbs
  · simp [hs] at h
  · cases rec with
    | none => simp [hs] at h
    | some r =>
      by_cases hr : r.revoked = true
      · simp [hs, hr] at h
      · cases edOk <;> cases pqOk <;> simp [hs, hr] at h
        exact ⟨rfl, rfl, Nat.le_of_not_lt hs, r, rfl, by simpa using hr⟩

/-- P-BRAINPQ-02: with no administrator's allowance pending, a bound key is never replaced — the
    verdict on a Brain with a key is never `bind`, and `same` only for that very key. -/
theorem bind_once (r : Rec Key) (b : Key) (hb : r.pq = some b) (hn : r.rebind = none) (nowS issuedAt : Int) (edOk pqOk : Bool) (pub : Key) :
    decidePqBind (some r) nowS issuedAt edOk pqOk pub ≠ .bind ∧
    (decidePqBind (some r) nowS issuedAt edOk pqOk pub = .same → pub = b) := by
  unfold decidePqBind
  by_cases hs : skew < (nowS - issuedAt).natAbs
  · simp [hs]
  · by_cases hr : r.revoked = true
    · simp [hs, hr]
    · cases edOk <;> cases pqOk <;> simp [hs, hr, hb, hn]
      by_cases hp : b = pub
      · simp [hp]
      · simp [hp]

/-- P-BRAINPQ-02, the store: a revoked row takes no key, and a row with a key takes one only when
    the allowance names it (D-PQC-08); with no allowance pending, a row with a key takes none; a
    pinned row takes only its pin (D-SEC-13). -/
theorem store_binds_once (r : Rec Key) (k : Key) (h : (bindPq r k).isSome) :
    (r.rebind = some k ∨ (r.pq = none ∧ r.rebind = none)) ∧ r.revoked = false := by
  unfold bindPq at h
  by_cases hc : r.revoked = false ∧ (r.rebind = some k ∨ (r.pq = none ∧ r.rebind = none))
  · exact ⟨hc.2, hc.1⟩
  · simp [hc] at h

/-- P-BRAINPQ-02, the store: what it binds is the key asked for, the allowance is used up, and
    nothing else changes. -/
theorem store_binds_that_key (r r' : Rec Key) (k : Key) (h : bindPq r k = some r') :
    r'.pq = some k ∧ r'.revoked = r.revoked ∧ r'.rebind = none := by
  unfold bindPq at h
  by_cases hc : r.revoked = false ∧ (r.rebind = some k ∨ (r.pq = none ∧ r.rebind = none))
  · rw [if_pos hc, Option.some.injEq] at h
    subst h; exact ⟨rfl, rfl, rfl⟩
  · simp [hc] at h

/-- What a Brain makes of a Grid answer to register-pq (`classify_pq_bind`, Python and Rust). -/
inductive Answer where
  | bound
  | legacy
  | wait
  | refused
deriving DecidableEq

/-- `d` is "the Grid's answer names `did_required`" (the body's `error` is exactly that string). -/
def classifyPqBind (status : Nat) (d : Bool) : Answer :=
  if status = 200 then .bound
  else if status = 404 ∨ (status = 401 ∧ d = true) then .legacy
  else if status = 429 ∨ (500 ≤ status ∧ status ≤ 599) then .wait
  else .refused

/-- P-BRAINPQ-03: only a 200 makes the Brain sign with ML-DSA ... -/
theorem bound_iff (s : Nat) (d : Bool) : classifyPqBind s d = .bound ↔ s = 200 := by
  unfold classifyPqBind; split <;> (try split) <;> (try split) <;> simp_all <;> omega

/-- ... only a 404, or a 401 that says `did_required` (an old Grid's DID gate answering a route it
    does not have; a Grid with the route never says it, the route being public), keeps it on
    Ed25519 ... -/
theorem legacy_iff (s : Nat) (d : Bool) :
    classifyPqBind s d = .legacy ↔ s = 404 ∨ (s = 401 ∧ d = true) := by
  unfold classifyPqBind
  by_cases h2 : s = 200
  · subst h2; simp
  · by_cases h : s = 404 ∨ (s = 401 ∧ d = true)
    · simp only [h2, h, if_false, if_true]
    · simp only [h2, h, if_false]; split <;> simp_all

/-- ... a 401 with any other answer is still refused ... -/
theorem other_401_refused (d : Bool) (hd : d = false) : classifyPqBind 401 d = .refused := by
  subst hd; simp [classifyPqBind]

/-- ... it asks again exactly on 429 and 5xx (what time can fix) ... -/
theorem wait_iff (s : Nat) (d : Bool) :
    classifyPqBind s d = .wait ↔ s = 429 ∨ (500 ≤ s ∧ s ≤ 599) := by
  unfold classifyPqBind
  by_cases h2 : s = 200
  · subst h2; simp
  · by_cases h : s = 404 ∨ (s = 401 ∧ d = true)
    · simp only [h2, h, if_false, if_true]
      rcases h with h | ⟨h, hd⟩
      · simp [h]
      · simp [h, hd]
    · simp only [h2, h, if_false]; split <;> simp_all

/-- ... and every other answer stops it. -/
theorem refused_iff (s : Nat) (d : Bool) :
    classifyPqBind s d = .refused ↔
      ¬ (s = 200 ∨ s = 404 ∨ (s = 401 ∧ d = true) ∨ s = 429 ∨ (500 ≤ s ∧ s ≤ 599)) := by
  unfold classifyPqBind
  by_cases h2 : s = 200
  · subst h2; simp
  · by_cases h : s = 404 ∨ (s = 401 ∧ d = true)
    · simp only [h2, h, if_false, if_true]
      rcases h with h | ⟨h, hd⟩
      · simp [h]
      · simp [h, hd]
    · simp only [h2, h, if_false]; split <;> simp_all

end BrainPqKey

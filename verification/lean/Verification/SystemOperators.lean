/-!
System users of system.noesiis.com (2026-12-06): P-SYSOPS-01, -02, -03, -05, and the one-step part
of -04.

  grid: `mergeOperatorGrants(env, rows)` (the allowlist built at boot), the add / remove / list
  routes of the system-users page, and the `system_operators` store.

`Grant` is an allowlist entry; `lookup` is the allowlist's `get(did)` (the allowlist is a map, so a
well-formed one has each DID once — `WF`). Env grants come from GRID_OPERATOR_DIDS in .env, db
grants from the `system_operators` rows. `decideAdd` / `decideRemove` / `decideList` are the routes'
decisions in the code's order; a refusal carries no state, so a refused call writes nothing (no
row, no allowlist change, no audit entry). Interleavings, restarts and the audit count over a run
are verification/tla/SystemOperators.tla; the property tests run the real code. Nothing is bounded.
-/

namespace SystemOperators

variable {D : Type} [DecidableEq D]

inductive Source where
  | env
  | db
deriving DecidableEq

/-- An allowlist entry: DID, operator id, tier (H1..H5), and where it came from. -/
structure Grant (D : Type) where
  did : D
  operatorId : Nat
  tier : Nat
  source : Source
deriving DecidableEq

/-- An entry of GRID_OPERATOR_DIDS, or a row of `system_operators`. -/
structure Row (D : Type) where
  did : D
  operatorId : Nat
  tier : Nat
deriving DecidableEq

def toEnv (r : Row D) : Grant D := ⟨r.did, r.operatorId, r.tier, .env⟩
def toDb (r : Row D) : Grant D := ⟨r.did, r.operatorId, r.tier, .db⟩

/-- The allowlist's `get(did)`. -/
def lookup (m : List (Grant D)) (d : D) : Option (Grant D) := m.find? (fun g => g.did = d)

def isEnvDid (env : List (Row D)) (d : D) : Bool := env.any (fun e => e.did = d)

/-- P-SYSOPS-05: `mergeOperatorGrants(env, rows)` — every env grant, then a db grant per row whose
    DID is not an env DID. -/
def mergeGrants (env rows : List (Row D)) : List (Grant D) :=
  env.map toEnv ++ (rows.filter (fun r => !isEnvDid env r.did)).map toDb

/-- The rows a merged allowlist stores (its db grants), what a restart reads back. -/
def dbRows (m : List (Grant D)) : List (Row D) :=
  m.filterMap (fun g => if g.source = .db then some ⟨g.did, g.operatorId, g.tier⟩ else none)

inductive Event where
  | added    -- operator.system_operator_added
  | removed  -- operator.system_operator_removed
deriving DecidableEq

inductive Refusal where
  | superUserRequired  -- 403 super_user_required
  | superUser          -- 409 super_user
  | alreadyOperator    -- 409 already_operator
  | notFound           -- 404 not_found
  | superUserFixed     -- 403 super_user_fixed
deriving DecidableEq

structure State (D : Type) where
  allow : List (Grant D)
  table : List (Row D)
  audit : List Event
  nextId : Nat

inductive Verdict (D : Type) where
  | refuse (r : Refusal)
  | ok (s : State D)

/-- The allowlist is a map: each DID once. -/
def WF (s : State D) : Prop := (s.allow.map (·.did)).Nodup

/-- The caller is a super user: its grant came from .env. -/
def isSuper (s : State D) (c : D) : Bool :=
  match lookup s.allow c with
  | some g => g.source = .env
  | none => false

/-- What a successful add writes: the row, the allowlist entry, one audit event, the next id. -/
def addState (s : State D) (d : D) (t : Nat) : State D :=
  { allow := toDb ⟨d, s.nextId, t⟩ :: s.allow, table := ⟨d, s.nextId, t⟩ :: s.table,
    audit := s.audit ++ [Event.added], nextId := s.nextId + 1 }

/-- What a successful remove writes: the DID's row and entry gone, one audit event. -/
def removeState (s : State D) (d : D) : State D :=
  { allow := s.allow.filter (fun x => x.did ≠ d), table := s.table.filter (fun r => r.did ≠ d),
    audit := s.audit ++ [Event.removed], nextId := s.nextId }

/-- The add route: caller `c` names DID `d` (the email's DID) and tier `t`. -/
def decideAdd (s : State D) (c d : D) (t : Nat) : Verdict D :=
  if isSuper s c = false then .refuse .superUserRequired
  else match lookup s.allow d with
    | some g => if g.source = .env then .refuse .superUser else .refuse .alreadyOperator
    | none => .ok (addState s d t)

/-- The remove route: caller `c` names operator id `o`; the grant's row and entry are deleted. -/
def decideRemove (s : State D) (c : D) (o : Nat) : Verdict D :=
  if isSuper s c = false then .refuse .superUserRequired
  else match s.allow.find? (fun g => g.operatorId = o) with
    | none => .refuse .notFound
    | some g =>
      if g.source = .env then .refuse .superUserFixed
      else .ok (removeState s g.did)

/-- The list route: read-only. -/
def decideList (s : State D) (c : D) : Option (List (Grant D)) :=
  if isSuper s c then some s.allow else none

/-! ### Lemmas -/

theorem lookup_filter_ne (l : List (Grant D)) (d0 x : D) (hx : x ≠ d0) :
    lookup (l.filter (fun g => g.did ≠ d0)) x = lookup l x := by
  induction l with
  | nil => rfl
  | cons g l ih =>
    unfold lookup at ih ⊢
    by_cases hg : g.did = d0
    · have hgx : g.did ≠ x := by rw [hg]; exact fun h => hx h.symm
      rw [List.filter_cons_of_neg (by simp [hg]), List.find?_cons_of_neg _ (by simp [hgx])]
      exact ih
    · rw [List.filter_cons_of_pos (by simp [hg])]
      by_cases hgx : g.did = x
      · rw [List.find?_cons_of_pos _ (by simp [hgx]), List.find?_cons_of_pos _ (by simp [hgx])]
      · rw [List.find?_cons_of_neg _ (by simp [hgx]), List.find?_cons_of_neg _ (by simp [hgx])]
        exact ih

theorem lookup_filter_eq (l : List (Grant D)) (d0 : D) :
    lookup (l.filter (fun g => g.did ≠ d0)) d0 = none := by
  induction l with
  | nil => rfl
  | cons g l ih =>
    unfold lookup at ih ⊢
    by_cases hg : g.did = d0
    · rw [List.filter_cons_of_neg (by simp [hg])]; exact ih
    · rw [List.filter_cons_of_pos (by simp [hg]), List.find?_cons_of_neg _ (by simp [hg])]; exact ih

theorem lookup_mem {l : List (Grant D)} {d : D} {g : Grant D} (h : lookup l d = some g) :
    g ∈ l ∧ g.did = d := by
  unfold lookup at h
  exact ⟨List.mem_of_find?_eq_some h, by simpa using List.find?_some h⟩

theorem nodup_map_inj {α β : Type} (f : α → β) {l : List α} (h : (l.map f).Nodup) {a b : α}
    (ha : a ∈ l) (hb : b ∈ l) (he : f a = f b) : a = b := by
  induction l with
  | nil => simp at ha
  | cons x l ih =>
    rw [List.map_cons, List.nodup_cons] at h
    rcases List.mem_cons.mp ha with rfl | ha'
    · rcases List.mem_cons.mp hb with rfl | hb'
      · rfl
      · exact absurd (he ▸ List.mem_map_of_mem f hb') h.1
    · rcases List.mem_cons.mp hb with rfl | hb'
      · exact absurd (he.symm ▸ List.mem_map_of_mem f ha') h.1
      · exact ih h.2 ha' hb'

theorem lookup_some_of_mem {l : List (Grant D)} {g : Grant D} (h : g ∈ l) : (lookup l g.did).isSome := by
  unfold lookup
  rw [List.find?_isSome]
  exact ⟨g, h, by simp⟩

/-! ### P-SYSOPS-05 — the boot merge -/

/-- P-SYSOPS-05: every env DID resolves in the merged allowlist exactly as in .env: env wins. -/
theorem merge_preserves_env (env rows : List (Row D)) (d : D) (h : isEnvDid env d = true) :
    lookup (mergeGrants env rows) d = lookup (env.map toEnv) d := by
  unfold mergeGrants lookup
  rw [List.find?_append]
  have hs : ((env.map toEnv).find? (fun g => g.did = d)).isSome := by
    rw [List.find?_isSome]
    simp [isEnvDid] at h
    obtain ⟨e, he, hd⟩ := h
    exact ⟨toEnv e, List.mem_map_of_mem toEnv he, by simp [toEnv, hd]⟩
  cases hf : (env.map toEnv).find? (fun g => g.did = d) with
  | none => rw [hf] at hs; simp at hs
  | some g => rfl

/-- P-SYSOPS-05: every env grant is in the merged allowlist, unchanged. -/
theorem merge_env_mem (env rows : List (Row D)) (e : Row D) (h : e ∈ env) :
    toEnv e ∈ mergeGrants env rows := by
  simp only [mergeGrants, List.mem_append]
  exact Or.inl (List.mem_map_of_mem toEnv h)

/-- P-SYSOPS-05: every stored row whose DID is not an env DID is in it as a db grant. -/
theorem merge_row_mem (env rows : List (Row D)) (r : Row D) (h : r ∈ rows) (hn : isEnvDid env r.did = false) :
    toDb r ∈ mergeGrants env rows := by
  simp only [mergeGrants, List.mem_append]
  exact Or.inr (List.mem_map_of_mem toDb (List.mem_filter.mpr ⟨h, by simp [hn]⟩))

/-- P-SYSOPS-05: and nothing else — a merged grant is an env grant, or a row's db grant whose DID
    is not an env DID. -/
theorem merge_mem (env rows : List (Row D)) (g : Grant D) (h : g ∈ mergeGrants env rows) :
    (∃ e ∈ env, g = toEnv e) ∨ (∃ r ∈ rows, isEnvDid env r.did = false ∧ g = toDb r) := by
  simp only [mergeGrants, List.mem_append, List.mem_map, List.mem_filter] at h
  rcases h with ⟨e, he, rfl⟩ | ⟨r, ⟨hr, hn⟩, rfl⟩
  · exact Or.inl ⟨e, he, rfl⟩
  · exact Or.inr ⟨r, hr, by simpa using hn, rfl⟩

/-- P-SYSOPS-05: a db grant never carries an env DID. -/
theorem merge_db_disjoint_env (env rows : List (Row D)) (g : Grant D) (h : g ∈ mergeGrants env rows)
    (hdb : g.source = .db) : isEnvDid env g.did = false := by
  rcases merge_mem env rows g h with ⟨e, _, rfl⟩ | ⟨r, _, hn, rfl⟩
  · simp [toEnv] at hdb
  · exact hn

/-- P-SYSOPS-05: idempotent — a restart that stores the merged db grants and merges again gives
    the same allowlist. -/
theorem merge_idempotent (env rows : List (Row D)) :
    mergeGrants env (dbRows (mergeGrants env rows)) = mergeGrants env rows := by
  have h1 : dbRows (env.map toEnv) = [] := by
    simp [dbRows, List.filterMap_map, toEnv]
  have h2 : ∀ l : List (Row D), dbRows (l.map toDb) = l := by
    intro l; induction l with
    | nil => rfl
    | cons r l ih => simp [dbRows, toDb] at ih ⊢; exact ih
  unfold mergeGrants
  rw [dbRows, List.filterMap_append, ← dbRows, ← dbRows, h1, h2, List.nil_append, List.filter_filter]
  simp

/-- P-SYSOPS-05: a row stored twice resolves as once. -/
theorem merge_duplicate_rows (env rows : List (Row D)) (d : D) :
    lookup (mergeGrants env (rows ++ rows)) d = lookup (mergeGrants env rows) d := by
  unfold mergeGrants lookup
  simp only [List.filter_append, List.map_append, List.find?_append]
  cases (env.map toEnv).find? (fun g => g.did = d) <;>
    cases ((rows.filter (fun r => !isEnvDid env r.did)).map toDb).find? (fun g => g.did = d) <;> rfl

/-! ### P-SYSOPS-01 — only a super user -/

/-- P-SYSOPS-01: a caller that is not a super user is refused by add (and so writes nothing). -/
theorem add_refused_nonsuper (s : State D) (c d : D) (t : Nat) (h : isSuper s c = false) :
    decideAdd s c d t = .refuse .superUserRequired := by
  simp [decideAdd, h]

/-- P-SYSOPS-01: … by remove. -/
theorem remove_refused_nonsuper (s : State D) (c : D) (o : Nat) (h : isSuper s c = false) :
    decideRemove s c o = .refuse .superUserRequired := by
  simp [decideRemove, h]

/-- P-SYSOPS-01: … and by list. -/
theorem list_refused_nonsuper (s : State D) (c : D) (h : isSuper s c = false) : decideList s c = none := by
  simp [decideList, h]

/-- P-SYSOPS-01: a super user is exactly a caller whose grant came from .env. -/
theorem isSuper_iff (s : State D) (c : D) :
    isSuper s c = true ↔ ∃ g, lookup s.allow c = some g ∧ g.source = .env := by
  unfold isSuper
  cases lookup s.allow c <;> simp

/-- P-SYSOPS-01: every write needs a super user. -/
theorem add_ok_needs_super (s s' : State D) (c d : D) (t : Nat) (h : decideAdd s c d t = .ok s') :
    isSuper s c = true := by
  cases hs : isSuper s c
  · rw [add_refused_nonsuper s c d t hs] at h; cases h
  · rfl

theorem remove_ok_needs_super (s s' : State D) (c : D) (o : Nat) (h : decideRemove s c o = .ok s') :
    isSuper s c = true := by
  cases hs : isSuper s c
  · rw [remove_refused_nonsuper s c o hs] at h; cases h
  · rfl

/-! ### P-SYSOPS-02 — add -/

/-- P-SYSOPS-02: after a successful add, the DID resolves to exactly the given tier with source db;
    every other DID resolves as before; the table gains that one row. -/
theorem add_sets_tier_db (s s' : State D) (c d : D) (t : Nat) (h : decideAdd s c d t = .ok s') :
    lookup s.allow d = none ∧
    lookup s'.allow d = some ⟨d, s.nextId, t, .db⟩ ∧
    (∀ x, x ≠ d → lookup s'.allow x = lookup s.allow x) ∧
    s'.table = ⟨d, s.nextId, t⟩ :: s.table := by
  have hsup := add_ok_needs_super s s' c d t h
  unfold decideAdd at h
  rw [hsup] at h
  cases hl : lookup s.allow d with
  | some g =>
    rw [hl] at h
    by_cases he : g.source = .env <;> simp [he] at h
  | none =>
    rw [hl] at h
    cases h
    refine ⟨rfl, by simp [addState, lookup, toDb], ?_, rfl⟩
    intro x hx
    have : d ≠ x := fun e => hx e.symm
    simp [addState, lookup, toDb, this]

/-- P-SYSOPS-02: an env DID is never added over: add refuses it, whoever calls. -/
theorem add_never_overwrites_env (s : State D) (c d : D) (t : Nat) (g : Grant D)
    (hl : lookup s.allow d = some g) (he : g.source = .env) :
    decideAdd s c d t = .refuse .superUserRequired ∨ decideAdd s c d t = .refuse .superUser := by
  unfold decideAdd
  cases hs : isSuper s c <;> simp [hl, he]

/-- P-SYSOPS-02: a DID that is already a system user is refused too (409 already_operator). -/
theorem add_existing_refused (s : State D) (c d : D) (t : Nat) (g : Grant D)
    (hl : lookup s.allow d = some g) (hdb : g.source = .db) (hs : isSuper s c = true) :
    decideAdd s c d t = .refuse .alreadyOperator := by
  simp [decideAdd, hs, hl, hdb]

/-- P-SYSOPS-02: an add never changes any env grant. -/
theorem add_env_unchanged (s s' : State D) (c d : D) (t : Nat) (h : decideAdd s c d t = .ok s')
    (x : D) (g : Grant D) (hl : lookup s.allow x = some g) (_he : g.source = .env) :
    lookup s'.allow x = some g := by
  obtain ⟨hnone, _, hframe, _⟩ := add_sets_tier_db s s' c d t h
  have hx : x ≠ d := by rintro rfl; rw [hl] at hnone; cases hnone
  rw [hframe x hx, hl]

/-! ### P-SYSOPS-03 — remove -/

/-- P-SYSOPS-03: removing an operator id no grant has changes nothing. -/
theorem remove_unknown_unchanged (s : State D) (c : D) (o : Nat)
    (h : s.allow.find? (fun g => g.operatorId = o) = none) :
    decideRemove s c o = .refuse .superUserRequired ∨ decideRemove s c o = .refuse .notFound := by
  unfold decideRemove
  cases isSuper s c <;> simp [h]

/-- P-SYSOPS-03: a successful remove deletes exactly the db grant with that operator id, from the
    allowlist and the table; every other DID resolves as before; the id counter is untouched. -/
theorem remove_deletes_exactly (s s' : State D) (c : D) (o : Nat) (h : decideRemove s c o = .ok s') :
    ∃ g ∈ s.allow, g.operatorId = o ∧ g.source = .db ∧
      lookup s'.allow g.did = none ∧
      (∀ x, x ≠ g.did → lookup s'.allow x = lookup s.allow x) ∧
      s'.table = s.table.filter (fun r => r.did ≠ g.did) ∧ s'.nextId = s.nextId := by
  have hsup := remove_ok_needs_super s s' c o h
  unfold decideRemove at h
  rw [hsup] at h
  cases hf : s.allow.find? (fun g => g.operatorId = o) with
  | none => rw [hf] at h; simp at h
  | some g =>
    rw [hf] at h
    by_cases he : g.source = .env
    · simp [he] at h
    · simp only [Bool.true_eq_false, ↓reduceIte, he] at h
      cases h
      have hdb : g.source = .db := by cases hg : g.source <;> simp_all
      refine ⟨g, List.mem_of_find?_eq_some hf, by simpa using List.find?_some hf, hdb,
        lookup_filter_eq s.allow g.did, fun x hx => lookup_filter_ne s.allow g.did x hx, rfl, rfl⟩

/-- P-SYSOPS-03: an env grant is never removed: remove refuses it (403 super_user_fixed), and a
    successful remove keeps every env grant. -/
theorem remove_never_env (s s' : State D) (hwf : WF s) (c : D) (o : Nat) (h : decideRemove s c o = .ok s')
    (x : D) (g : Grant D) (hl : lookup s.allow x = some g) (he : g.source = .env) :
    lookup s'.allow x = some g := by
  obtain ⟨g0, hm0, _, hdb, _, hframe, _, _⟩ := remove_deletes_exactly s s' c o h
  by_cases hx : x = g0.did
  · obtain ⟨hm, hd⟩ := lookup_mem hl
    have : g = g0 := nodup_map_inj (fun g : Grant D => g.did) (l := s.allow) hwf hm hm0 (hd.trans hx)
    rw [this, hdb] at he; cases he
  · rw [hframe x hx, hl]

/-- P-SYSOPS-03: the env grant a caller names by its operator id is refused, never removed. -/
theorem remove_env_refused (s : State D) (c : D) (o : Nat) (g : Grant D)
    (hf : s.allow.find? (fun g => g.operatorId = o) = some g) (he : g.source = .env) :
    decideRemove s c o = .refuse .superUserRequired ∨ decideRemove s c o = .refuse .superUserFixed := by
  unfold decideRemove
  cases isSuper s c <;> simp [hf, he]

/-! ### P-SYSOPS-04 — one audit event per change -/

/-- P-SYSOPS-04: a successful add appends exactly one `operator.system_operator_added`. -/
theorem add_appends_one (s s' : State D) (c d : D) (t : Nat) (h : decideAdd s c d t = .ok s') :
    s'.audit = s.audit ++ [.added] := by
  have hsup := add_ok_needs_super s s' c d t h
  unfold decideAdd at h
  rw [hsup] at h
  cases hl : lookup s.allow d with
  | some g => rw [hl] at h; by_cases he : g.source = .env <;> simp [he] at h
  | none => rw [hl] at h; cases h; rfl

/-- P-SYSOPS-04: a successful remove appends exactly one `operator.system_operator_removed`. -/
theorem remove_appends_one (s s' : State D) (c : D) (o : Nat) (h : decideRemove s c o = .ok s') :
    s'.audit = s.audit ++ [.removed] := by
  have hsup := remove_ok_needs_super s s' c o h
  unfold decideRemove at h
  rw [hsup] at h
  cases hf : s.allow.find? (fun g => g.operatorId = o) with
  | none => rw [hf] at h; simp at h
  | some g =>
    rw [hf] at h
    by_cases he : g.source = .env
    · simp [he] at h
    · simp only [Bool.true_eq_false, ↓reduceIte, he] at h; cases h; rfl

/-- A super user can always add a new system user and then remove it again. -/
theorem add_then_remove (s : State D) (c d : D) (t : Nat) (hs : isSuper s c = true)
    (hn : lookup s.allow d = none) (hcd : c ≠ d) :
    ∃ s1 s2, decideAdd s c d t = .ok s1 ∧ decideRemove s1 c s.nextId = .ok s2 ∧ lookup s2.allow d = none := by
  have hs1 : isSuper (addState s d t) c = true := by
    have : d ≠ c := fun e => hcd e.symm
    simpa [isSuper, addState, lookup, toDb, this] using hs
  have hf : (addState s d t).allow.find? (fun g => g.operatorId = s.nextId) = some (toDb ⟨d, s.nextId, t⟩) := by
    simp [addState, toDb]
  refine ⟨addState s d t, removeState (addState s d t) d, by simp [decideAdd, hs, hn], ?_, ?_⟩
  · unfold decideRemove; rw [hs1, hf]; simp [toDb]
  · exact lookup_filter_eq _ d

end SystemOperators

#print axioms SystemOperators.merge_preserves_env
#print axioms SystemOperators.merge_env_mem
#print axioms SystemOperators.merge_row_mem
#print axioms SystemOperators.merge_mem
#print axioms SystemOperators.merge_db_disjoint_env
#print axioms SystemOperators.merge_idempotent
#print axioms SystemOperators.merge_duplicate_rows
#print axioms SystemOperators.add_refused_nonsuper
#print axioms SystemOperators.remove_refused_nonsuper
#print axioms SystemOperators.list_refused_nonsuper
#print axioms SystemOperators.isSuper_iff
#print axioms SystemOperators.add_ok_needs_super
#print axioms SystemOperators.remove_ok_needs_super
#print axioms SystemOperators.add_sets_tier_db
#print axioms SystemOperators.add_never_overwrites_env
#print axioms SystemOperators.add_existing_refused
#print axioms SystemOperators.add_env_unchanged
#print axioms SystemOperators.remove_unknown_unchanged
#print axioms SystemOperators.remove_deletes_exactly
#print axioms SystemOperators.remove_never_env
#print axioms SystemOperators.remove_env_refused
#print axioms SystemOperators.add_appends_one
#print axioms SystemOperators.remove_appends_one
#print axioms SystemOperators.add_then_remove

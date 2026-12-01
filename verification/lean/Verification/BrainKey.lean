/-
Model of `decideBrainRegistration` and the registration step in
`grid/src/api/routes/brain-token.ts` (POST /api/v1/brain/token/register).

DIDs and keys are `Nat`. A registration names a Brain DID, presents a Civic-DID whose record names
an existence DID (`civicOwner`), and submits a key. Three places may already bind a key to the
Brain DID: the Civic-DID record (`enrolled`), the approved registration (`approved`), and the token
already registered (`registered`). Nothing is bounded.

P-BRAINKEY-01: a key is registered only under the Nous's own Civic-DID.
P-BRAINKEY-02: the key registered is the one already bound, from the first place that has one;
               with nothing bound, nothing is registered.
P-BRAINKEY-03: a registered key is never replaced, and a refused request changes nothing.
-/

namespace BrainKey

/-- The first place that binds a key: the Civic-DID, then the approval, then the token. -/
def bound (enrolled approved registered : Option Nat) : Option Nat :=
  match enrolled with
  | some e => some e
  | none =>
    match approved with
    | some a => some a
    | none => registered

/-- `decideBrainRegistration`: true when the registration may go on. -/
def allow (brain civicOwner key : Nat) (enrolled approved registered : Option Nat) : Bool :=
  decide (civicOwner = brain) &&
    (match bound enrolled approved registered with
     | some b => decide (key = b)
     | none => false)

/-- P-BRAINKEY-01: an allowed registration is under the Nous's own Civic-DID. -/
theorem allow_own_civic (brain civicOwner key : Nat) (e a r : Option Nat)
    (h : allow brain civicOwner key e a r = true) : civicOwner = brain := by
  unfold allow at h
  simp only [Bool.and_eq_true, decide_eq_true_eq] at h
  exact h.1

/-- P-BRAINKEY-02: an allowed registration submits exactly the bound key. -/
theorem allow_bound_key (brain civicOwner key : Nat) (e a r : Option Nat)
    (h : allow brain civicOwner key e a r = true) : bound e a r = some key := by
  unfold allow at h
  simp only [Bool.and_eq_true, decide_eq_true_eq] at h
  obtain ⟨_, h2⟩ := h
  cases hb : bound e a r with
  | none => simp [hb] at h2
  | some b => simp [hb] at h2; rw [h2]

/-- P-BRAINKEY-02: with nothing bound anywhere, no key is allowed. -/
theorem nothing_bound_refused (brain civicOwner key : Nat) :
    allow brain civicOwner key none none none = false := by
  simp [allow, bound]

/-- P-BRAINKEY-01: another holder's Civic-DID is refused, whatever the key. -/
theorem other_civic_refused (brain civicOwner key : Nat) (e a r : Option Nat) (h : civicOwner ≠ brain) :
    allow brain civicOwner key e a r = false := by
  simp [allow, h]

/-- P-BRAINKEY-02: the Civic-DID's enrolled key wins over the other two places. -/
theorem enrolled_wins (brain civicOwner key en : Nat) (a r : Option Nat)
    (h : allow brain civicOwner key (some en) a r = true) : key = en := by
  have := allow_bound_key brain civicOwner key (some en) a r h
  simp [bound] at this
  exact this.symm

/-- P-BRAINKEY-02: with no enrolled key, the approved registration's key wins over the token. -/
theorem approved_wins (brain civicOwner key ap : Nat) (r : Option Nat)
    (h : allow brain civicOwner key none (some ap) r = true) : key = ap := by
  have := allow_bound_key brain civicOwner key none (some ap) r h
  simp [bound] at this
  exact this.symm

/-- The bound key itself, under the Nous's own Civic-DID, is allowed. -/
theorem bound_key_allowed (brain key : Nat) (e a r : Option Nat) (h : bound e a r = some key) :
    allow brain brain key e a r = true := by
  simp [allow, h]

/-! ## Tokens over a sequence of registration requests -/

/-- What the Grid holds: per Brain DID, the enrolled key, the approved key and the token. -/
structure S where
  enrolled : Nat → Option Nat
  approved : Nat → Option Nat
  token : Nat → Option Nat

/-- The registration route: INSERT IGNORE of `key` for `brain` when allowed. -/
def register (s : S) (brain civicOwner key : Nat) : S :=
  if allow brain civicOwner key (s.enrolled brain) (s.approved brain) (s.token brain) = true
  then { s with token := fun d => if d = brain then (match s.token brain with | some t => some t | none => some key) else s.token d }
  else s

/-- `own d` is the key the Nous `d` really holds. Every bound key and every token is the owner's. -/
def Inv (own : Nat → Nat) (s : S) : Prop :=
  (∀ d k, s.enrolled d = some k → k = own d) ∧
  (∀ d k, s.approved d = some k → k = own d) ∧
  (∀ d k, s.token d = some k → k = own d)

/-- P-BRAINKEY-03: a registered key is never replaced. -/
theorem register_keeps_token (s : S) (brain civicOwner key d t : Nat) (h : s.token d = some t) :
    (register s brain civicOwner key).token d = some t := by
  unfold register
  split
  · simp only
    by_cases hd : d = brain
    · subst hd; simp [h]
    · simp [hd, h]
  · exact h

/-- P-BRAINKEY-02: no request, by anyone with any key under any Civic-DID, makes a token that is not
the owner's — as long as the keys bound beforehand are the owner's. -/
theorem register_inv (own : Nat → Nat) (s : S) (brain civicOwner key : Nat) (hi : Inv own s) :
    Inv own (register s brain civicOwner key) := by
  obtain ⟨he, ha, ht⟩ := hi
  unfold register
  split
  · rename_i hal
    refine ⟨he, ha, ?_⟩
    intro d k hk
    simp only at hk
    by_cases hd : d = brain
    · subst hd
      simp only [if_true] at hk
      cases htok : s.token d with
      | some t => simp [htok] at hk; subst hk; exact ht d t htok
      | none =>
        simp [htok] at hk
        subst hk
        have hb := allow_bound_key d civicOwner key _ _ _ hal
        unfold bound at hb
        cases hen : s.enrolled d with
        | some e => simp [hen] at hb; subst hb; exact he d e hen
        | none =>
          cases hap : s.approved d with
          | some a => simp [hen, hap] at hb; subst hb; exact ha d a hap
          | none => simp [hen, hap, htok] at hb
    · simp [hd] at hk; exact ht d k hk
  · exact ⟨he, ha, ht⟩

/-- P-BRAINKEY-01 / P-BRAINKEY-03: a request under another holder's Civic-DID changes nothing. -/
theorem other_civic_changes_nothing (s : S) (brain civicOwner key : Nat) (h : civicOwner ≠ brain) :
    register s brain civicOwner key = s := by
  unfold register
  simp [other_civic_refused brain civicOwner key _ _ _ h]

/-- P-BRAINKEY-03: a request touches only the Brain DID it names. -/
theorem register_other_did (s : S) (brain civicOwner key d : Nat) (h : d ≠ brain) :
    (register s brain civicOwner key).token d = s.token d := by
  unfold register
  split
  · simp [h]
  · rfl

end BrainKey

#print axioms BrainKey.allow_own_civic
#print axioms BrainKey.allow_bound_key
#print axioms BrainKey.nothing_bound_refused
#print axioms BrainKey.other_civic_refused
#print axioms BrainKey.enrolled_wins
#print axioms BrainKey.approved_wins
#print axioms BrainKey.bound_key_allowed
#print axioms BrainKey.register_keeps_token
#print axioms BrainKey.register_inv
#print axioms BrainKey.other_civic_changes_nothing
#print axioms BrainKey.register_other_did

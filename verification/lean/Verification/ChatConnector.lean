import Verification.Connectors
/-
P-CHATCONN-01..03: connectors added or removed from chat (my_connector_add, my_connector_remove), 2026-12-06.
Models brain/src/noesis_brain/rpc/handler.py `local_chat`, brain-rs/server/src/brain.rs `chat_turn_with`,
the tools' validation in brain/src/noesis_brain/tools/own.py and brain-rs/server/src/own_tools.rs, and
apps/nous-mac `ChatConnector.apply` on the mcp.json model of `Connectors` (a list of (server, secret names)).
-/
namespace ChatConnector

/-- A secret is named by a variable (`GITHUB_TOKEN`), never by its value. -/
abbrev SecretName := List Char

/-- What a chat may ask about: the one pending slot holds a setting or a connector change. -/
inductive Change where
  | setting (key value : String)
  | add (name : List Char) (secrets : List SecretName)
  | remove (name : List Char)
  deriving DecidableEq

structure Turn where
  streamed : Bool
  yes : Bool
  asks : Option Change

/-- One chat turn: what is pending after it, and the change it shows (the `setting` or `connector` event). -/
def turn (pending : Option Change) (t : Turn) : Option Change × Option Change :=
  match pending with
  | some p =>
    if t.streamed && t.yes then (none, some p)
    else (if t.streamed then t.asks else none, none)
  | none => (if t.streamed then t.asks else none, none)

/-- P-CHATCONN-01: a change is shown only for the confirming words on a stream, and it is the one asked. -/
theorem shown_only_on_yes (pending t c) (h : (turn pending t).2 = some c) :
    t.streamed = true ∧ t.yes = true ∧ pending = some c := by
  unfold turn at h
  cases pending with
  | none => simp at h
  | some p =>
    simp only at h
    split at h
    · rename_i hc
      simp only [Bool.and_eq_true] at hc
      exact ⟨hc.1, hc.2, by simpa using h⟩
    · simp at h

/-- P-CHATCONN-01: showing a change leaves nothing pending, so a second "yes" shows nothing. -/
theorem once_per_question (pending t c t') (h : (turn pending t).2 = some c) :
    (turn (turn pending t).1 t').2 = none := by
  have : (turn pending t).1 = none := by
    unfold turn at h ⊢
    cases pending with
    | none => simp at h
    | some p =>
      simp only at h ⊢
      split at h
      · rename_i hc; simp [hc]
      · simp at h
  rw [this]
  simp [turn]

/-- P-CHATCONN-01: without a screen nothing is asked and nothing is shown. -/
theorem unstreamed_does_nothing (pending t) (h : t.streamed = false) : turn pending t = (none, none) := by
  unfold turn
  cases pending <;> simp [h]

/-- P-CHATCONN-01: one slot. A streamed turn that shows nothing leaves pending exactly what it asked,
so a connector ask replaces a pending setting and a setting ask a pending connector change. -/
theorem ask_replaces_pending (pending t) (hs : t.streamed = true) (hn : (turn pending t).2 = none) :
    (turn pending t).1 = t.asks := by
  unfold turn at hn ⊢
  cases pending with
  | none => simp [hs]
  | some p =>
    simp only at hn ⊢
    split at hn
    · simp at hn
    · rename_i hc
      simp only [hs, Bool.true_and] at hc
      simp [hs, hc]

/-- P-CHATCONN-02: SECRET_VARIABLE = `[A-Z_][A-Z0-9_]{0,63}`. -/
def headChar (c : Char) : Bool := ('A' ≤ c && c ≤ 'Z') || c = '_'
def tailChar (c : Char) : Bool := headChar c || ('0' ≤ c && c ≤ '9')
def validSecret : SecretName → Bool
  | [] => false
  | c :: cs => headChar c && cs.all tailChar && cs.length ≤ 63

theorem headChar_tail (c : Char) (h : headChar c = true) : tailChar c = true := by
  simp [tailChar, h]

/-- A secret name holding a character outside `[A-Z0-9_]` is refused. -/
theorem validSecret_refuses (s : SecretName) (c : Char) (hc : c ∈ s) (h : tailChar c = false) :
    validSecret s = false := by
  cases s with
  | nil => rfl
  | cons d ds =>
    simp only [validSecret, Bool.and_eq_false_iff]
    cases List.mem_cons.mp hc with
    | inl he =>
      subst he
      left; left
      cases hh : headChar c
      · rfl
      · rw [headChar_tail c hh] at h; exact absurd h (by decide)
    | inr hm =>
      left; right
      simp only [List.all_eq_false]
      exact ⟨c, hm, by simp [h]⟩

theorem tailChar_lowercase (c : Char) (h1 : 'a' ≤ c) (h2 : c ≤ 'z') : tailChar c = false := by
  have ha : 97 ≤ c.val.toNat := h1
  have hz : c.val.toNat ≤ 122 := h2
  have hne : c ≠ '_' := fun he => by subst he; exact absurd ha (by decide)
  simp only [tailChar, headChar, Bool.or_eq_false_iff, Bool.and_eq_false_iff, decide_eq_false_iff_not]
  refine ⟨⟨Or.inr (fun h => ?_), hne⟩, Or.inr (fun h => ?_)⟩
  · have : c.val.toNat ≤ 90 := h; omega
  · have : c.val.toNat ≤ 57 := h; omega

/-- P-CHATCONN-02: a lowercase letter anywhere is refused (`github_token`, `Token`). -/
theorem validSecret_no_lowercase (s : SecretName) (c : Char) (hc : c ∈ s) (h1 : 'a' ≤ c) (h2 : c ≤ 'z') :
    validSecret s = false :=
  validSecret_refuses s c hc (tailChar_lowercase c h1 h2)

/-- P-CHATCONN-02: a space is refused (`MY TOKEN`, `Bearer abc`). -/
theorem validSecret_no_space (s : SecretName) (hc : ' ' ∈ s) : validSecret s = false :=
  validSecret_refuses s ' ' hc (by decide)

/-- P-CHATCONN-02: `=` is refused, so `TOKEN=value` can never be passed as a name. -/
theorem validSecret_no_equals (s : SecretName) (hc : '=' ∈ s) : validSecret s = false :=
  validSecret_refuses s '=' hc (by decide)

/-- P-CHATCONN-02: empty and longer than 64 are refused. -/
theorem validSecret_no_empty : validSecret [] = false := rfl
theorem validSecret_at_most_64 (s : SecretName) (h : 64 < s.length) : validSecret s = false := by
  cases s with
  | nil => rfl
  | cons c cs =>
    simp only [List.length_cons] at h
    simp only [validSecret, Bool.and_eq_false_iff, decide_eq_false_iff_not]
    right; omega

/-- The rule is not empty: a real variable name passes. -/
theorem validSecret_github_token : validSecret "GITHUB_TOKEN".toList = true := by decide

/-- Each secret name once. -/
def noRepeat : List SecretName → Bool
  | [] => true
  | s :: ss => !ss.contains s && noRepeat ss

/-- Rules 1, 2 and 6 of `my_connector_add` (the package / command / args / allow rules do not touch
secrets and are left to the property tests); the first failure is the refusal. -/
def validateAdd (listed : List (List Char)) (name : List Char) (secrets : List SecretName) :
    Except String Change :=
  if !Connectors.validName name then .error "name"
  else if listed.contains name then .error "already"
  else if !(secrets.length ≤ 10 && secrets.all validSecret && noRepeat secrets) then .error "secrets"
  else .ok (.add name secrets)

/-- P-CHATCONN-02: an accepted add asks (and its event later carries) exactly the secret names given,
each a valid variable name; anything else was refused. -/
theorem event_secrets_are_validated (listed name secrets c) (h : validateAdd listed name secrets = .ok c) :
    c = .add name secrets ∧ ∀ s ∈ secrets, validSecret s = true := by
  unfold validateAdd at h
  split at h
  · simp at h
  split at h
  · simp at h
  split at h
  · simp at h
  · rename_i hs
    simp only [Bool.not_eq_true', Bool.and_eq_false_iff, Bool.not_eq_false, not_or] at hs
    refine ⟨by simpa using h.symm, fun s hm => ?_⟩
    have hall : secrets.all validSecret = true := by
      cases hv : secrets.all validSecret
      · simp_all
      · rfl
    exact (List.all_eq_true.mp hall) s hm

/-- P-CHATCONN-02: a secret name the rule refuses is never asked about. -/
theorem invalid_secret_refused (listed name secrets s) (hm : s ∈ secrets) (hs : validSecret s = false) :
    ∀ c, validateAdd listed name secrets ≠ .ok c := by
  intro c h
  have := (event_secrets_are_validated listed name secrets c h).2 s hm
  rw [hs] at this; exact absurd this (by decide)

open Connectors in
/-- P-CHATCONN-03: ChatConnector.apply for an add, then, with secrets, the app's sheet. `typed` is
whether the owner has typed every value and clicked Add. Returns the new mcp.json and the secrets to delete. -/
def applyAdd (name : Nat) (refs : List Nat) (typed : Bool) (d : Doc) : Doc × List Nat :=
  if name ∈ d.map (·.1) then (d, [])
  else if refs.isEmpty || typed then (adding name refs d, [])
  else (d, [])

open Connectors in
/-- P-CHATCONN-03: ChatConnector.apply for a removal: `removing` and `secretsToDelete`, for a listed name. -/
def applyRemove (name : Nat) (d : Doc) : Doc × List Nat :=
  if name ∈ d.map (·.1) then (removing name d, toDelete name d) else (d, [])

/-- P-CHATCONN-03: adding a name the file lists already changes nothing. -/
theorem add_listed_refused (name refs typed d) (h : name ∈ d.map (·.1)) :
    applyAdd name refs typed d = (d, []) := by
  simp [applyAdd, h]

/-- P-CHATCONN-03: an add with secrets changes nothing until the owner has typed the values. -/
theorem add_with_secrets_waits (name refs d) (h : refs ≠ []) : applyAdd name refs false d = (d, []) := by
  unfold applyAdd
  split
  · rfl
  · have : refs.isEmpty = false := by cases refs <;> simp_all
    simp [this]

/-- P-CHATCONN-03: a written add keeps every other server exactly, adds its own, and deletes no secret. -/
theorem add_written_keeps_others (name refs typed d) (hn : name ∉ d.map (·.1)) (ht : refs = [] ∨ typed = true)
    (e : Nat × List Nat) (he : e ∈ d) (hne : e.1 ≠ name) :
    e ∈ (applyAdd name refs typed d).1 ∧ (name, refs) ∈ (applyAdd name refs typed d).1
      ∧ (applyAdd name refs typed d).2 = [] := by
  have hw : (refs.isEmpty || typed) = true := by
    rcases ht with h | h <;> simp [h]
  have heq : applyAdd name refs typed d = (Connectors.adding name refs d, []) := by
    simp [applyAdd, hn, hw]
  rw [heq]
  exact ⟨(Connectors.connapp_01_add_keeps_others name refs d e he hne).1,
    (Connectors.connapp_01_add_keeps_others name refs d e he hne).2, rfl⟩

/-- P-CHATCONN-03: removing a name the file does not list changes nothing. -/
theorem remove_unlisted_refused (name d) (h : name ∉ d.map (·.1)) : applyRemove name d = (d, []) := by
  simp [applyRemove, h]

/-- P-CHATCONN-03 (P-CONNAPP-04): a removal never deletes a secret a remaining server references. -/
theorem remove_keeps_shared (name n d) (h : n ∈ Connectors.referenced (applyRemove name d).1) :
    n ∉ (applyRemove name d).2 := by
  unfold applyRemove at h ⊢
  split
  · rename_i hl
    simp only [hl, if_true] at h
    exact Connectors.connapp_04_keeps_shared name n d h
  · simp

/-- P-CHATCONN-03: a removal deletes only secrets its own server referenced. -/
theorem remove_deletes_only_own (name n d) (h : n ∈ (applyRemove name d).2) :
    n ∈ Connectors.referenced (d.filter (fun e => e.1 = name)) := by
  unfold applyRemove at h
  split at h
  · simp only [Connectors.toDelete, List.mem_filter] at h
    exact h.1
  · simp at h

#print axioms shown_only_on_yes
#print axioms once_per_question
#print axioms unstreamed_does_nothing
#print axioms ask_replaces_pending
#print axioms validSecret_no_lowercase
#print axioms validSecret_no_space
#print axioms validSecret_no_equals
#print axioms validSecret_at_most_64
#print axioms validSecret_github_token
#print axioms event_secrets_are_validated
#print axioms invalid_secret_refused
#print axioms add_listed_refused
#print axioms add_with_secrets_waits
#print axioms add_written_keeps_others
#print axioms remove_unlisted_refused
#print axioms remove_keeps_shared
#print axioms remove_deletes_only_own

end ChatConnector

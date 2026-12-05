/-
P-CHATSET-01..02: a setting changed from chat (D-MIND-16).
Models brain/src/noesis_brain/rpc/handler.py `local_chat`, brain-rs/server/src/brain.rs and
apps/nous-mac `ChatSetting.apply`. `asks` is what the model's turn asks about, if anything.
-/
namespace ChatSetting

abbrev Change := String × String

structure Turn where
  streamed : Bool
  yes : Bool
  asks : Option Change

/-- One chat turn: what is pending after it, and the change it shows. -/
def turn (pending : Option Change) (t : Turn) : Option Change × Option Change :=
  match pending with
  | some p =>
    if t.streamed && t.yes then (none, some p)
    else (if t.streamed then t.asks else none, none)
  | none => (if t.streamed then t.asks else none, none)

/-- P-CHATSET-01: a change is shown only for the confirming words on a stream, and it is the one asked. -/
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

/-- P-CHATSET-01: showing a change leaves nothing pending, so a second "yes" shows nothing. -/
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

/-- P-CHATSET-01: without a screen nothing is asked and nothing is shown. -/
theorem unstreamed_does_nothing (pending t) (h : t.streamed = false) : turn pending t = (none, none) := by
  unfold turn
  cases pending <;> simp [h]

/-- P-CHATSET-02: the app applies a shown change only when it can run it; otherwise nothing changes. -/
def apply {S} (runs : Change → Bool) (set : S → Change → S) (s : S) (c : Change) : S :=
  if runs c then set s c else s

theorem refused_changes_nothing {S} (runs : Change → Bool) (set : S → Change → S) (s c) (h : runs c = false) :
    apply runs set s c = s := by
  simp [apply, h]

#print axioms shown_only_on_yes
#print axioms once_per_question
#print axioms unstreamed_does_nothing
#print axioms refused_changes_nothing

end ChatSetting

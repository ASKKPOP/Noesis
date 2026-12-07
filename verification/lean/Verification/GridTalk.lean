/-
The conversation cycle of a Rust Brain on a Grid (port piece P4 PR 4, 2026-12-05).
P-CONV-01 … 03.

  brain-rs/server/src/conversation.rs      `waiting`, `converse`
  grid/src/economy/conversation-store.ts   `awaitingNous`: listed while the last word is the human's

A message is `true` when the person wrote it, `false` when the Nous did; a thread is kept newest
first. The property tests run the real Rust code and brain/parity/fixtures/ticks_grid_talk.json
pins it to Python; these are statements about this model. Cycles overlapping a slow model is
verification/tla/GridTalk.tla.
-/

namespace GridTalk

/-- A thread, newest message first. -/
abbrev Thread := List Bool

/-- The Grid lists a thread, and `waiting` answers it, while its last word is the person's. -/
def listed : Thread → Bool
  | true :: _ => true
  | _ => false

/-- P-CONV-01: an answered thread's newest message is the person's. -/
theorem listed_means_the_person_spoke_last (t : Thread) (h : listed t = true) : t.head? = some true := by
  cases t with
  | nil => simp [listed] at h
  | cons m rest => cases m <;> simp [listed] at h ⊢

/-- The threads one cycle replies to: those waiting among the first two listed. -/
def answered (inbox : List Thread) : List Thread :=
  (inbox.take 2).filter listed

/-- P-CONV-02: at most two replies a cycle. -/
theorem at_most_two (inbox : List Thread) : (answered inbox).length ≤ 2 :=
  Nat.le_trans (List.length_filter_le _ _) (List.length_take_le _ _)

/-- P-CONV-01: every answered thread was among the first two listed and was waiting. -/
theorem answered_were_waiting (inbox : List Thread) (t : Thread) (h : t ∈ answered inbox) :
    t ∈ inbox.take 2 ∧ listed t = true := by
  simpa [answered, List.mem_filter] using h

/-- What is remembered of a cycle's replies: those the Grid took. -/
def remembered (replies : List (Nat × Bool)) : List Nat :=
  (replies.filter (·.2)).map (·.1)

/-- P-CONV-02: an exchange is remembered exactly when the Grid took its reply. -/
theorem remembered_iff_taken (replies : List (Nat × Bool)) (r : Nat) :
    r ∈ remembered replies ↔ (r, true) ∈ replies := by
  simp [remembered, List.mem_map, List.mem_filter]

/-- Two replies in a row. -/
def doubled : Thread → Bool
  | false :: false :: _ => true
  | _ :: rest => doubled rest
  | [] => false

/-- What happens to one thread when cycles do not overlap: the person writes; or a cycle that
read it waiting replies, with `late` messages of the person's written while the model worked. -/
inductive Step : Thread → Thread → Prop where
  | says (t : Thread) : Step t (true :: t)
  | replies (t : Thread) (late : Nat) (h : listed t = true) :
      Step t (false :: (List.replicate late true ++ t))

inductive Reach : Thread → Prop where
  | start : Reach []
  | step {t u} : Reach t → Step t u → Reach u

theorem doubled_cons_true (t : Thread) : doubled (true :: t) = doubled t := by
  simp [doubled]

theorem doubled_replicate (late : Nat) (t : Thread) : doubled (List.replicate late true ++ t) = doubled t := by
  induction late with
  | zero => simp
  | succ n ih => rw [List.replicate_succ, List.cons_append, doubled_cons_true, ih]

/-- P-CONV-03: with one cycle at a time no thread ever holds two replies in a row. -/
theorem never_doubled (t : Thread) (h : Reach t) : doubled t = false := by
  induction h with
  | start => rfl
  | @step t u _ s ih =>
    cases s with
    | says => simpa [doubled_cons_true] using ih
    | replies late hl =>
      cases t with
      | nil => simp [listed] at hl
      | cons m rest =>
        cases m with
        | false => simp [listed] at hl
        | true =>
          cases late with
          | zero => simpa [doubled] using ih
          | succ n =>
            have h2 : ∀ Y : Thread, doubled (false :: true :: Y) = doubled Y := fun Y => by simp [doubled]
            rw [List.replicate_succ, List.cons_append, h2, doubled_replicate]
            exact ih

/-- P-CONV-03: once replied to, a thread is not listed again until the person writes. -/
theorem not_listed_after_reply (t : Thread) : listed (false :: t) = false := rfl

/-- The limit of P-CONV-03, stated: a message written while the model worked is behind the reply,
so the thread is not listed for it. -/
theorem a_late_message_is_not_listed (late : Nat) (t : Thread) :
    listed (false :: (List.replicate (late + 1) true ++ t)) = false := rfl

end GridTalk

#print axioms GridTalk.listed_means_the_person_spoke_last
#print axioms GridTalk.at_most_two
#print axioms GridTalk.answered_were_waiting
#print axioms GridTalk.remembered_iff_taken
#print axioms GridTalk.never_doubled
#print axioms GridTalk.not_listed_after_reply
#print axioms GridTalk.a_late_message_is_not_listed

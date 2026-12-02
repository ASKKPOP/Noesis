/-
What the Chat panel counts (2026-12-02). P-CHATCTX-01..04.

  apps/nous-mac/Sources/NousMac/ChatContext.swift  `history`, `parts`, `tokens`, `withMood`, `asLocalChat`

Texts are modelled as lists of characters (Python counts Unicode scalars). The property tests
run the real Swift code on generated inputs; these are statements about this model.
-/

namespace ChatContext

/-- A message: who said it (`some true` = you, `some false` = the Nous, `none` = a problem
the app showed, which is not part of the conversation) and its text. -/
abbrev Msg := Option Bool × List Char

def historyMax := 20
def textMax := 4000

/-- `history`: the conversation's messages, the newest `historyMax`, each cut to `textMax`. -/
def history (ms : List Msg) : List (Bool × List Char) :=
  let conv := ms.filterMap fun m => m.1.map fun h => (h, m.2)
  (conv.drop (conv.length - historyMax)).map fun p => (p.1, p.2.take textMax)

/-- P-CHATCTX-01: never more than 20 messages. -/
theorem history_at_most (ms : List Msg) : (history ms).length ≤ historyMax := by
  simp [history, historyMax]; omega

/-- P-CHATCTX-01: no message longer than 4,000 characters. -/
theorem history_cut (ms : List Msg) : ∀ p ∈ history ms, p.2.length ≤ textMax := by
  intro p hp
  simp only [history, List.mem_map] at hp
  obtain ⟨q, _, rfl⟩ := hp
  simp [List.length_take]; omega

/-- P-CHATCTX-01: problems never count. -/
theorem history_skips_problems (ms : List Msg) (t : List Char) :
    history (ms ++ [(none, t)]) = history ms := by
  simp [history, List.filterMap_append]

/-- `tokens`: about 4 characters each, rounded up. -/
def tokens (c : Nat) : Nat := (c + 3) / 4

/-- P-CHATCTX-02: an estimate never rounds below the characters it stands for … -/
theorem tokens_cover (c : Nat) : c ≤ 4 * tokens c := by unfold tokens; omega
/-- … and is never a whole token over. -/
theorem tokens_tight (c : Nat) : 4 * tokens c < c + 4 := by unfold tokens; omega

/-- `parts`: the system prompt is split into mood, goals and the rest (character); the request
into instructions, conversation and your message. -/
def parts (prompt mood goals instr conv msg : Nat) : List Nat :=
  [prompt - mood - goals, mood, goals, instr, conv, msg]

/-- P-CHATCTX-02: when mood and goals are parts of the prompt, the parts add up to exactly
what the model is sent. -/
theorem parts_add_up (prompt mood goals instr conv msg : Nat) (h : mood + goals ≤ prompt) :
    (parts prompt mood goals instr conv msg).sum = prompt + (instr + conv + msg) := by
  simp [parts]; omega

/-- `withMood`: the prompt before the mood text, the new mood, and the rest. -/
def withMood (before old after new : List Char) : List Char × List Char :=
  (before ++ old ++ after, before ++ new ++ after)

/-- P-CHATCTX-03: putting in the running Brain's mood keeps everything before it … -/
theorem mood_keeps_before (b o a n : List Char) :
    (withMood b o a n).2.take b.length = b := by
  simp [withMood]
/-- … everything after it … -/
theorem mood_keeps_after (b o a n : List Char) :
    (withMood b o a n).2.drop (b.length + n.length) = a := by
  simp [withMood, List.drop_append]
/-- … and changes the length by exactly the difference in mood. -/
theorem mood_length (b o a n : List Char) :
    (withMood b o a n).2.length + o.length = (withMood b o a n).1.length + n.length := by
  simp [withMood]; omega

/-- `asLocalChat`: a prompt as sections, each marked as the body (or a time line) or not; Chat
keeps only those that are not. -/
def asLocalChat (sections : List (Bool × List Char)) : List (Bool × List Char) :=
  sections.filter (fun s => !s.1)

/-- P-CHATCTX-04: nothing about the body is left … -/
theorem local_chat_no_body (ss : List (Bool × List Char)) : ∀ s ∈ asLocalChat ss, s.1 = false := by
  intro s hs
  simp [asLocalChat, List.mem_filter] at hs
  exact hs.2
/-- … a prompt without one is left exactly as it is … -/
theorem local_chat_keeps_plain (ss : List (Bool × List Char)) (h : ∀ s ∈ ss, s.1 = false) :
    asLocalChat ss = ss := by
  simp only [asLocalChat]
  exact List.filter_eq_self.mpr (fun s hs => by simp [h s hs])
/-- … and taking it out twice is taking it out once. -/
theorem local_chat_idempotent (ss : List (Bool × List Char)) :
    asLocalChat (asLocalChat ss) = asLocalChat ss := by
  simp [asLocalChat, List.filter_filter]

end ChatContext

#print axioms ChatContext.history_at_most
#print axioms ChatContext.history_cut
#print axioms ChatContext.history_skips_problems
#print axioms ChatContext.tokens_cover
#print axioms ChatContext.tokens_tight
#print axioms ChatContext.parts_add_up
#print axioms ChatContext.mood_keeps_before
#print axioms ChatContext.mood_keeps_after
#print axioms ChatContext.mood_length
#print axioms ChatContext.local_chat_no_body
#print axioms ChatContext.local_chat_keeps_plain
#print axioms ChatContext.local_chat_idempotent

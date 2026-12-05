/-
P-CHATMIRROR-01: the Grid's audit log gets the digests of the Grid calls a chat turn sent (D-MIND-16).
Models brain/src/noesis_brain/rpc/handler.py `local_chat` / `_mirror_tool_use` and
brain-rs/server/src/brain.rs `chat_turn_with`.
-/
namespace ChatMirror

/-- A call of a turn: its name, its output, and whether it sent a request to a Grid tool. -/
structure Call where
  name : String
  output : String
  isError : Bool
  sent : Bool

/-- What is posted for one call: the name, the digest of the output, whether it failed. -/
structure Entry where
  name : String
  sha : String
  isError : Bool

def entry (digest : String → String) (c : Call) : Entry := ⟨c.name, digest c.output, c.isError⟩

/-- The one batch posted after a turn. -/
def batch (digest : String → String) (turn : List Call) : List Entry :=
  (turn.filter Call.sent).map (entry digest)

/-- How many posts a turn makes. -/
def posts (digest : String → String) (turn : List Call) : Nat :=
  if (batch digest turn).isEmpty then 0 else 1

/-- One entry per call that was sent, with its name, in order. -/
theorem names_are_the_sent_calls (d turn) :
    (batch d turn).map Entry.name = (turn.filter Call.sent).map Call.name := by
  simp [batch, entry, List.map_map, Function.comp_def]

/-- A turn that sent nothing to the Grid posts nothing. -/
theorem nothing_sent_no_post (d turn) (h : ∀ c ∈ turn, c.sent = false) : posts d turn = 0 := by
  have : turn.filter Call.sent = [] := by
    rw [List.filter_eq_nil_iff]
    intro c hc
    simp [h c hc]
  simp [posts, batch, this]

/-- Only digests leave: two turns whose calls differ only in output with equal digests post the same. -/
theorem only_digests_leave (d : String → String) (turn : List Call) (f : String → String)
    (h : ∀ s, d (f s) = d s) : batch d (turn.map fun c => { c with output := f c.output }) = batch d turn := by
  induction turn with
  | nil => rfl
  | cons c rest ih =>
    cases hc : c.sent <;> simp_all [batch, entry, List.filter_cons]

/-- The calls made before a model failure are in the batch exactly as they are in the whole turn. -/
theorem sent_before_a_failure_are_posted (d before after) :
    batch d (before ++ after) = batch d before ++ batch d after := by
  simp [batch]

#print axioms names_are_the_sent_calls
#print axioms nothing_sent_no_post
#print axioms only_digests_leave
#print axioms sent_before_a_failure_are_posted

end ChatMirror

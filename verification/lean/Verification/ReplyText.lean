/-
How a Claude reply's text is read (2026-12-03). P-CHATCTL-05.

  brain/src/noesis_brain/llm/claude.py   `_reply_text`
  brain-rs/server/src/llm.rs             `read_claude_message`, `is_thinking`

A reply's content is a list of blocks. Leading thinking blocks are skipped; the first other
block gives the text. Before 2026-12-03 the first block was read whatever it was, so a model
that thinks first failed every chat with 500. The property tests run the real code on
generated block lists; these are statements about this model.
-/

namespace ReplyText

inductive Block where
  | thinking
  | redacted
  | text (s : String)
  | other   -- tool_use and the rest: no `text`, reading it fails (unchanged)
  deriving DecidableEq

def isThinking : Block → Bool
  | .thinking => true
  | .redacted => true
  | _ => false

inductive Outcome where
  | ok (s : String)
  | crash
  deriving DecidableEq

/-- `_reply_text`: skip leading thinking, read the first other block. -/
def replyText : List Block → Outcome
  | [] => .ok ""
  | b :: rest => if isThinking b then replyText rest else
      match b with
      | .text s => .ok s
      | _ => .crash

/-- P-CHATCTL-05: any thinking before an answer gives the answer's text. -/
theorem thinking_then_text (ts : List Block) (h : ∀ t ∈ ts, isThinking t = true)
    (s : String) (rest : List Block) : replyText (ts ++ .text s :: rest) = .ok s := by
  induction ts with
  | nil => simp [replyText, isThinking]
  | cons t ts ih =>
    have ht : isThinking t = true := h t (by simp)
    have hr : ∀ u ∈ ts, isThinking u = true := fun u hu => h u (by simp [hu])
    simp [replyText, ht, ih hr]

/-- P-CHATCTL-05: only thinking gives an empty reply, not a crash. -/
theorem only_thinking (ts : List Block) (h : ∀ t ∈ ts, isThinking t = true) :
    replyText ts = .ok "" := by
  induction ts with
  | nil => rfl
  | cons t ts ih =>
    have ht : isThinking t = true := h t (by simp)
    have hr : ∀ u ∈ ts, isThinking u = true := fun u hu => h u (by simp [hu])
    simp [replyText, ht, ih hr]

/-- The 500 seen on 2026-12-03, as a case. -/
example : replyText [.thinking, .text "Hello."] = .ok "Hello." := by decide

end ReplyText

/-
The text of a Claude reply (2026-12-03). P-CLAUDETEXT-01.

  brain/src/noesis_brain/llm/claude.py      `ClaudeAdapter.generate`
  brain-rs/server/src/llm.rs                `claude_text`, `read_claude_message`

A reply's content is a list of blocks: a text block carries its text; every other block (thinking,
redacted thinking, tool use, an unknown type, a non-block) is `other`. The text is every text
block's text, joined in order. The property tests run the real Python and Rust on generated bodies.
-/

namespace ClaudeText

inductive Block where
  | text (s : String)
  | other

def textOf : List Block → String
  | [] => ""
  | .text s :: bs => s ++ textOf bs
  | .other :: bs => textOf bs

/-- Only the text blocks, in order. -/
def texts : List Block → List String
  | [] => []
  | .text s :: bs => s :: texts bs
  | .other :: bs => texts bs

/-- Strings joined in order (`"".join`). -/
def joinAll : List String → String
  | [] => ""
  | s :: ss => s ++ joinAll ss

/-- P-CLAUDETEXT-01: the text is the text blocks' texts joined in order. -/
theorem textOf_eq_join (bs : List Block) : textOf bs = joinAll (texts bs) := by
  induction bs with
  | nil => rfl
  | cons b bs ih => cases b <;> simp [textOf, texts, joinAll, ih]

/-- P-CLAUDETEXT-01: a block that is not text, first (a model that thinks first), adds nothing. -/
theorem other_first (bs : List Block) : textOf (.other :: bs) = textOf bs := rfl

/-- P-CLAUDETEXT-01: the text of two runs of blocks is the first run's text, then the second's. -/
theorem textOf_append (as bs : List Block) : textOf (as ++ bs) = textOf as ++ textOf bs := by
  induction as with
  | nil => simp [textOf]
  | cons a as ih => cases a <;> simp [textOf, ih, String.append_assoc]

/-- P-CLAUDETEXT-01: a block that is not text, put anywhere, adds nothing. -/
theorem other_anywhere (as bs : List Block) : textOf (as ++ .other :: bs) = textOf (as ++ bs) := by
  rw [textOf_append, textOf_append, other_first]

/-- A reply with text after a thinking block keeps that text (the bug this fixes read only block 0). -/
example : textOf [.other, .text "x"] = "x" := by decide

end ClaudeText

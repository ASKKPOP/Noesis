/-
The chat tool-call journal (chat-journal.jsonl).
Models brain/src/noesis_brain/tools/journal.py `chat_journal` and brain-rs/server/src/journal.rs,
called by the tool loop after each call. A call carries the raw output only here, in the model of the
loop; `line` takes its digest.
-/
namespace ChatJournal

structure Call where
  tick : Nat
  tool : String
  input : String
  output : String
  isError : Bool
  writeOk : Bool

structure Line where
  tick : Nat
  tool : String
  input : String
  outputSha : String
  isError : Bool
deriving DecidableEq

/-- The line a call adds; `sha` is the digest function. -/
def line (sha : String → String) (c : Call) : Line :=
  { tick := c.tick, tool := c.tool, input := c.input, outputSha := sha c.output, isError := c.isError }

/-- What a turn's calls add to the file, in order. -/
def journal (sha : String → String) : List Call → List Line
  | [] => []
  | c :: cs => if c.writeOk then line sha c :: journal sha cs else journal sha cs

/-- What the model is given back and the turn reports: nothing of the journal. -/
def results (calls : List Call) : List (String × String × Bool) :=
  calls.map fun c => (c.tool, c.output, c.isError)

/-- P-CHATJRNL-01: when every write succeeds there is exactly one line per call, in order. -/
theorem one_line_per_call (sha) (calls : List Call) (h : ∀ c ∈ calls, c.writeOk = true) :
    journal sha calls = calls.map (line sha) := by
  induction calls with
  | nil => rfl
  | cons c cs ih =>
    have hc : c.writeOk = true := h c (by simp)
    have hcs : ∀ d ∈ cs, d.writeOk = true := fun d hd => h d (by simp [hd])
    simp [journal, hc, ih hcs]

/-- P-CHATJRNL-01: the file after calls `a` then `b` is the file of `a` followed by the lines of `b`:
a line is there before any later call is made. -/
theorem journal_append (sha) (a b : List Call) : journal sha (a ++ b) = journal sha a ++ journal sha b := by
  induction a with
  | nil => rfl
  | cons c cs ih => cases hc : c.writeOk <;> simp [journal, hc, ih]

/-- P-CHATJRNL-02: no call, no line. -/
theorem no_call_no_line (sha) : journal sha [] = [] := rfl

/-- P-CHATJRNL-02: a line depends on the output only through its digest. -/
theorem line_holds_only_digest (sha) (c : Call) (other : String) (h : sha other = sha c.output) :
    line sha { c with output := other } = line sha c := by
  simp [line, h]

/-- P-CHATJRNL-03: which writes fail changes nothing the turn does. -/
theorem writes_do_not_change_results (calls : List Call) (ok : Call → Bool) :
    results (calls.map fun c => { c with writeOk := ok c }) = results calls := by
  simp [results, List.map_map, Function.comp_def]

/-- P-CHATJRNL-03: the file is exactly the lines of the calls whose write succeeded, so one failure
drops that line alone. -/
theorem journal_is_the_written_calls (sha) (calls : List Call) :
    journal sha calls = (calls.filter (·.writeOk)).map (line sha) := by
  induction calls with
  | nil => rfl
  | cons c cs ih => cases hc : c.writeOk <;> simp [journal, hc, ih]

#print axioms one_line_per_call
#print axioms journal_append
#print axioms no_call_no_line
#print axioms line_holds_only_digest
#print axioms writes_do_not_change_results
#print axioms journal_is_the_written_calls

end ChatJournal

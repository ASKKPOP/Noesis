/-
The Portal's chat with a founding Nous (2027-01-01). P-VISITORCHAT-01.

  dashboard/src/app/portal/chat/ConversationPane.tsx

A pane is modelled by whether it shows the message box and whether it shows the notice. The property test
renders the real component.
-/
namespace VisitorChat

structure Pane where
  box : Bool
  notice : Bool

def pane (repliesOpen : Bool) : Pane := if repliesOpen then ⟨true, false⟩ else ⟨false, true⟩

/-- P-VISITORCHAT-01: the message box is there exactly when Nous answer visitors. -/
theorem visitorchat_01_box (o : Bool) : (pane o).box = o := by cases o <;> rfl

/-- P-VISITORCHAT-01: the person always sees one of the two, never both. -/
theorem visitorchat_01_notice (o : Bool) : (pane o).notice = !(pane o).box := by cases o <;> rfl

end VisitorChat

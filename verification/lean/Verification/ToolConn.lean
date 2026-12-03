/-
The built-in tools' connector (port piece P4L step 5c, D-MIND-13). P-TOOLCONN-01, P-TOOLCONN-02.

  brain/src/noesis_brain/connectors/tools_server.py  `handle`
  brain-rs/server/src/builtin_tools.rs                `server_from_env`

What the connector answers to each kind of message, and when the launch names a connector, as pure
functions (one message, one launch: no state between calls, so no TLA+ model — V-9.2).
-/

namespace ToolConn

inductive Msg where
  | initialize | toolsList | callKnown (fails : Bool) | callUnknown | notification | otherRequest

inductive Answer where
  | init | list | result (isError : Bool) | error (code : Int) | none
  deriving DecidableEq

/-- `handle`: one answer per request, none for a notification. -/
def handle : Msg → Answer
  | .initialize => .init
  | .toolsList => .list
  | .callKnown fails => .result fails
  | .callUnknown => .error (-32602)
  | .notification => .none
  | .otherRequest => .error (-32601)

/-- P-TOOLCONN-01: a tool that fails is a result marked as an error, never a protocol error, so the
tool loop reads it as `tool error: …`. -/
theorem failure_is_a_result (f : Bool) : handle (.callKnown f) = .result f := rfl

/-- P-TOOLCONN-01: only a notification goes unanswered. -/
theorem answered_unless_notification (m : Msg) (h : handle m = .none) : m = .notification := by
  cases m <;> simp [handle] at h ⊢

/-! ### P-TOOLCONN-02 — the launch -/

inductive Arg where
  | text | other

/-- `server_from_env`: a connector only with a non-empty command and every argument text. -/
def names (commandText : Option Bool) (args : Option (List Arg)) : Bool :=
  match commandText, args with
  | some true, none => true
  | some true, some as => as.all (fun a => match a with | .text => true | .other => false)
  | _, _ => false

theorem no_command_no_connector (a : Option (List Arg)) : names none a = false := by
  cases a <;> rfl

theorem bad_argument_no_connector (as : List Arg) (h : Arg.other ∈ as) : names (some true) (some as) = false := by
  simp [names, List.all_eq_true]
  exact ⟨.other, h, rfl⟩

#print axioms failure_is_a_result
#print axioms answered_unless_notification
#print axioms no_command_no_connector
#print axioms bad_argument_no_connector

end ToolConn

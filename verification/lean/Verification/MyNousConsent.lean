namespace MyNousConsent

inductive Action where
  | start | stop | restart

inductive Input where
  | request (action : Action)
  | cancel
  | confirm

-- The pair holds the next pending request and the emitted command.
def step (pending : Option Action) : Input → Option Action × Option Action
  | .request action => (pending.orElse (fun _ => some action), none)
  | .cancel => (none, none)
  | .confirm => (none, pending)

-- P-MYNCTRL-01
theorem pending_rule (pending : Option Action) (input : Input) (action : Action) :
    (step pending input).1 = some action ↔
      ∃ requested, input = .request requested ∧
        (pending = some action ∨ (pending = none ∧ requested = action)) := by
  cases input <;> cases pending <;> simp [step, Option.orElse]

-- P-MYNCTRL-01
theorem emit_iff_confirmed (pending : Option Action) (input : Input) (action : Action) :
    (step pending input).2 = some action ↔ input = .confirm ∧ pending = some action := by
  cases input <;> simp [step]

#print axioms pending_rule
#print axioms emit_iff_confirmed
end MyNousConsent

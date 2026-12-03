/-
A Nous's hooks wired into the Rust Brain's tick (port piece P4L step 4, D-MIND-11).
P-HOOKWIRE-01, P-HOOKWIRE-02, P-HOOKWIRE-03.

  brain-rs/server/src/tick.rs         the body queues its hook calls; `start_hook_calls` after it
  brain-rs/server/src/brain_hooks.rs  `HookCall`, `start_hook_calls`
  brain-rs/src/hooks.rs               `due` (the Tick schedule)

One tick's hooks as pure functions. Hooks running across later ticks are verification/tla/HookWire.tla.
-/

namespace HookWire

/-! ### P-HOOKWIRE-01 — the Tick schedule -/

/-- `due`: on its first tick, then once `every` ticks have passed. -/
def tickDue : Option Int → Int → Int → Bool
  | none, _, _ => true
  | some last, t, every => decide (t - last ≥ every)

theorem first_tick_due (t every : Int) : tickDue none t every = true := rfl

theorem tick_spaced (last t every : Int) (h : tickDue (some last) t every = true) : t ≥ last + every := by
  simp [tickDue] at h; omega

/-! ### P-HOOKWIRE-02 — a ReminderFired hook in one tick -/

/-- The reminders that fired in this tick, in order, through a hook that runs once at a time: only
the first one its matcher takes starts it, and only when it is free. -/
def remStarts (free : Bool) (taken : List Nat) : List Nat :=
  match free, taken with
  | true, n :: _ => [n]
  | _, _ => []

theorem rem_at_most_one (free : Bool) (taken : List Nat) : (remStarts free taken).length ≤ 1 := by
  unfold remStarts; split <;> simp

theorem rem_is_the_first (n : Nat) (ns : List Nat) : remStarts true (n :: ns) = [n] := rfl

theorem rem_only_fired (free : Bool) (taken : List Nat) (m : Nat) (h : m ∈ remStarts free taken) : m ∈ taken := by
  unfold remStarts at h; split at h <;> simp_all

theorem busy_starts_none (taken : List Nat) : remStarts false taken = [] := by
  unfold remStarts; split <;> simp_all

/-! ### P-HOOKWIRE-03 — hooks come after the body -/

/-- What a tick leaves in the memory stream: the body's memories (reminders, task results), then
whatever the hooks it fired write once they end. -/
def tickWrites (body hooks : List String) : List String := body ++ hooks

/-- The body's writes are a prefix: nothing a hook writes comes before them. -/
theorem body_first (body hooks : List String) : body <+: tickWrites body hooks := List.prefix_append _ _

/-- What the body read (its synopsis) is the same whatever the hooks later write. -/
theorem body_sees_no_hook (body hooks : List String) :
    (tickWrites body hooks).take body.length = body := by
  simp [tickWrites]

#print axioms first_tick_due
#print axioms tick_spaced
#print axioms rem_at_most_one
#print axioms rem_is_the_first
#print axioms rem_only_fired
#print axioms busy_starts_none
#print axioms body_first
#print axioms body_sees_no_hook

end HookWire

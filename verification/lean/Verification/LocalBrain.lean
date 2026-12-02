/-
The Brain on the owner's computer (2026-12-02). P-BRAINHOST-01, P-CLAUDETEMP-01.

  brain/src/noesis_brain/http/server.py  `http_host_from_env`
  brain/src/noesis_brain/llm/claude.py   `rejects_temperature`, `ClaudeAdapter._create`

The adapter's state over time is the TLA+ spec verification/tla/ClaudeTemperature.tla; the
property tests run the real code (and real sockets).
-/

namespace LocalBrain

/-- `http_host_from_env` on an already-trimmed value: blank means this machine only. -/
def hostFromEnv : Option String → String
  | none => "127.0.0.1"
  | some v => if v.isEmpty then "127.0.0.1" else v

/-- P-BRAINHOST-01: unset or blank never widens the address. -/
theorem unset_is_local : hostFromEnv none = "127.0.0.1" := rfl
theorem blank_is_local : hostFromEnv (some "") = "127.0.0.1" := rfl
/-- Only an explicit value changes it, and then to exactly that value. -/
theorem explicit_is_kept (v : String) (h : v.isEmpty = false) : hostFromEnv (some v) = v := by
  simp [hostFromEnv, h]

/-- `rejects_temperature`: an API error is a refusal of `temperature` exactly when it is a 400
that names it. -/
def rejectsTemperature (status : Nat) (namesTemperature : Bool) : Bool :=
  status == 400 && namesTemperature

/-- Which calls one generate() makes: the first (with temperature unless learned), and a retry
without it only after a refusal of temperature. Returns (calls, learned afterwards). -/
def callsFor (learned : Bool) (status : Option (Nat × Bool)) : List Bool × Bool :=
  match status with
  | none => ([!learned], learned)                                   -- answered
  | some (s, t) =>
      if !learned && rejectsTemperature s t then ([true, false], true)   -- retried once, learned
      else ([!learned], learned)                                    -- reported, not retried

/-- P-CLAUDETEMP-01: once learned, temperature is never sent again and nothing is retried. -/
theorem learned_never_sends (status : Option (Nat × Bool)) :
    callsFor true status = ([false], true) := by
  cases status with
  | none => rfl
  | some p => simp [callsFor]

/-- A failure that is not a 400 about temperature is never retried. -/
theorem other_failures_not_retried (learned : Bool) (s : Nat) (t : Bool) (h : rejectsTemperature s t = false) :
    (callsFor learned (some (s, t))).1.length = 1 := by
  simp [callsFor, h]

/-- A model that answers gets temperature on its one call unless it was learned. -/
theorem answered_one_call (learned : Bool) : callsFor learned none = ([!learned], learned) := rfl

end LocalBrain

#print axioms LocalBrain.unset_is_local
#print axioms LocalBrain.blank_is_local
#print axioms LocalBrain.explicit_is_kept
#print axioms LocalBrain.learned_never_sends
#print axioms LocalBrain.other_failures_not_retried
#print axioms LocalBrain.answered_one_call

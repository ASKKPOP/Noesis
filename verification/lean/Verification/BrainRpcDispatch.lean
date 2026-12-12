/-
Brain RPC sync/async dispatch, Hermes soul prompt synthesis, and
ObservationalLearner adapter/stub dispatch.
P-BRAINRPC-01, P-HERMESSOUL-01, P-OBSLEARN-01.

  brain/src/noesis_brain/rpc/server.py
  brain/src/noesis_brain/hermes/handler.py
  brain/src/noesis_brain/learning/observational.py
-/

namespace BrainRpcDispatch

/-! ## P-BRAINRPC-01: Sync and async JSON-RPC method dispatch -/

inductive HandlerReturn (α : Type) where
  | immediate (value : α)
  | awaited (value : α)
  | raised
  deriving DecidableEq, Repr

inductive RpcReply (α : Type) where
  | noReply
  | ok (result : α)
  | internalError
  deriving DecidableEq, Repr

/-- `RPCServer._dispatch` unwraps both immediate values and awaitables. -/
def resolveReturn {α : Type} (ret : HandlerReturn α) : Option α :=
  match ret with
  | .immediate v => some v
  | .awaited v => some v
  | .raised => none

/-- `RPCServer._process_line` for a valid JSON-RPC envelope (`reqId = none` for notification). -/
def processRequest {α : Type}
    (lookup : Nat → Option (HandlerReturn α))
    (methodId : Nat)
    (reqId : Option Nat) : RpcReply α :=
  match reqId with
  | none =>
      match lookup methodId >>= resolveReturn with
      | some _ => .noReply
      | none => .internalError
  | some _ =>
      match lookup methodId >>= resolveReturn with
      | some v => .ok v
      | none => .internalError

theorem dispatch_sync_handler {α : Type} (v : α) :
    resolveReturn (HandlerReturn.immediate v) = some v := rfl

theorem dispatch_async_handler {α : Type} (v : α) :
    resolveReturn (HandlerReturn.awaited v) = some v := rfl

theorem process_registered_ok_returns_result {α : Type}
    (lookup : Nat → Option (HandlerReturn α))
    (methodId idVal : Nat)
    (v : α)
    (hReg : lookup methodId = some (.immediate v) ∨ lookup methodId = some (.awaited v)) :
    processRequest lookup methodId (some idVal) = .ok v := by
  rcases hReg with hSync | hAsync
  · simp [processRequest, hSync, resolveReturn]
  · simp [processRequest, hAsync, resolveReturn]

theorem process_unknown_returns_internal_error {α : Type}
    (lookup : Nat → Option (HandlerReturn α))
    (methodId idVal : Nat)
    (hMissing : lookup methodId = none) :
    processRequest lookup methodId (some idVal) = .internalError := by
  simp [processRequest, hMissing]

theorem process_notification_ok_returns_none {α : Type}
    (lookup : Nat → Option (HandlerReturn α))
    (methodId : Nat)
    (v : α)
    (hReg : lookup methodId = some (.immediate v) ∨ lookup methodId = some (.awaited v)) :
    processRequest lookup methodId none = .noReply := by
  rcases hReg with hSync | hAsync
  · simp [processRequest, hSync, resolveReturn]
  · simp [processRequest, hAsync, resolveReturn]

/-! ## P-HERMESSOUL-01: Hermes soul identity & six-dimension personality profile -/

inductive Level where
  | low
  | medium
  | high
  deriving DecidableEq, Repr

structure Profile6 where
  openness : Level
  conscientiousness : Level
  extraversion : Level
  agreeableness : Level
  resilience : Level
  ambition : Level
  deriving DecidableEq, Repr

def levelScoreTenths : Level → Nat
  | .low => 2
  | .medium => 5
  | .high => 8

def traitScores (p : Profile6) : List (String × Nat) :=
  [ ("openness", levelScoreTenths p.openness),
    ("conscientiousness", levelScoreTenths p.conscientiousness),
    ("extraversion", levelScoreTenths p.extraversion),
    ("agreeableness", levelScoreTenths p.agreeableness),
    ("resilience", levelScoreTenths p.resilience),
    ("ambition", levelScoreTenths p.ambition) ]

def buildSoulIdentity (name archetype : String) : String :=
  if archetype.isEmpty then
    "A Nous named " ++ name ++ "."
  else
    archetype ++ " — a Nous named " ++ name ++ "."

theorem traitScores_length_six (p : Profile6) :
    (traitScores p).length = 6 := rfl

theorem buildSoulIdentity_empty_archetype (name : String) :
    buildSoulIdentity name "" = "A Nous named " ++ name ++ "." := rfl

theorem buildSoulIdentity_nonempty_archetype (name archetype : String)
    (h : archetype.isEmpty = false) :
    buildSoulIdentity name archetype = archetype ++ " — a Nous named " ++ name ++ "." := by
  simp [buildSoulIdentity, h]

/-! ## P-OBSLEARN-01: ObservationalLearner adapter/stub dispatch & length bounds -/

inductive CallerOutput where
  | viaAdapter (generated : List Char)
  | viaCompleteStub (completed : List Char)
  deriving DecidableEq, Repr

def rawCallerChars : CallerOutput → List Char
  | .viaAdapter cs => cs
  | .viaCompleteStub cs => cs

def normalizeSkillChars (caller : CallerOutput) : Option (List Char) :=
  let cs := rawCallerChars caller
  if cs.length < 20 then
    none
  else
    some (cs.take 800)

theorem extractSkill_uses_adapter_when_adapter (cs : List Char) (hLen : 20 ≤ cs.length) :
    normalizeSkillChars (.viaAdapter cs) = some (cs.take 800) := by
  unfold normalizeSkillChars rawCallerChars
  have hNotLt : ¬ cs.length < 20 := Nat.not_lt.mpr hLen
  simp [hNotLt]

theorem extractSkill_uses_legacy_when_stub (cs : List Char) (hLen : 20 ≤ cs.length) :
    normalizeSkillChars (.viaCompleteStub cs) = some (cs.take 800) := by
  unfold normalizeSkillChars rawCallerChars
  have hNotLt : ¬ cs.length < 20 := Nat.not_lt.mpr hLen
  simp [hNotLt]

theorem extractSkill_rejects_under_20 (caller : CallerOutput)
    (hShort : (rawCallerChars caller).length < 20) :
    normalizeSkillChars caller = none := by
  unfold normalizeSkillChars
  simp [hShort]

theorem extractSkill_caps_at_800 (caller : CallerOutput) (out : List Char)
    (hSome : normalizeSkillChars caller = some out) :
    20 ≤ out.length ∧ out.length ≤ 800 := by
  unfold normalizeSkillChars at hSome
  by_cases hLt : (rawCallerChars caller).length < 20
  · simp [hLt] at hSome
  · simp [hLt] at hSome
    subst hSome
    have hGe : 20 ≤ (rawCallerChars caller).length := Nat.le_of_not_lt hLt
    simp only [List.length_take]
    omega

#print axioms process_registered_ok_returns_result
#print axioms process_unknown_returns_internal_error
#print axioms process_notification_ok_returns_none
#print axioms traitScores_length_six
#print axioms buildSoulIdentity_nonempty_archetype
#print axioms extractSkill_uses_adapter_when_adapter
#print axioms extractSkill_uses_legacy_when_stub
#print axioms extractSkill_rejects_under_20
#print axioms extractSkill_caps_at_800

end BrainRpcDispatch

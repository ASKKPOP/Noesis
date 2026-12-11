namespace Verification.NousCloud

inductive Provider where
  | local | claude | openai
  deriving DecidableEq

inductive Key where
  | anthropic | openai
  deriving DecidableEq

def Provider.key : Provider → Option Key
  | .local => none
  | .claude => some .anthropic
  | .openai => some .openai

def Provider.model : Provider → String
  | .local => "local"
  | .claude => "claude"
  | .openai => "gpt-5.4-mini"

def Provider.origin : Provider → Option String
  | .openai => some "api.openai.com"
  | _ => none

structure Request where
  origin : String
  model : String
  bearer : Key

def request (p : Provider) : Option Request := do
  let origin ← p.origin
  let bearer ← p.key
  return ⟨origin, p.model, bearer⟩

-- P-NOUSCLOUD-01
theorem request_matches_selected (p : Provider) (r : Request) (h : request p = some r) :
    some r.origin = p.origin ∧ r.model = p.model ∧ some r.bearer = p.key := by
  cases p <;> simp [request, Provider.origin, Provider.model, Provider.key] at h
  all_goals
    subst r
    simp [Provider.origin, Provider.model, Provider.key]

structure Launch where
  provider : Provider
  model : String
  credentials : List Key
  external : Bool

def Provider.external : Provider → Bool
  | .local | .claude => true
  | .openai => false

def launch (p : Provider) (stored : List Key) : Option Launch :=
  match p.key with
  | none => some ⟨p, p.model, [], p.external⟩
  | some chosen =>
      if chosen ∈ stored then some ⟨p, p.model, [chosen], p.external⟩ else none

-- P-NOUSCLOUD-02
theorem launch_exports_selected (p : Provider) (stored : List Key) (r : Launch)
    (h : launch p stored = some r) :
    r.credentials = p.key.toList ∧ (∀ k ∈ r.credentials, k ∈ stored) := by
  cases e : p.key with
  | none =>
    simp [launch, e] at h
    subst r
    simp
  | some key =>
    by_cases present : key ∈ stored
    · simp [launch, e, present] at h
      subst r
      simp [present]
    · simp [launch, e, present] at h

def attach (l : Launch) (suggested : String) : Launch :=
  if l.provider.external then { l with model := suggested } else l

-- P-NOUSCLOUD-03
theorem attach_keeps_cloud_boundary (p : Provider) (stored : List Key) (l : Launch)
    (suggested : String) (h : launch p stored = some l) (cloud : p.external = false) :
    (attach l suggested).provider = p ∧ (attach l suggested).model = p.model ∧
    (attach l suggested).external = false := by
  cases p <;> simp [Provider.external] at cloud
  all_goals
    simp [launch, Provider.key, Provider.model, Provider.external] at h
    obtain ⟨_, h⟩ := h
    subst l
    simp [attach, Provider.external, Provider.model]

def displayed (running selected : Option Provider) : Option Provider :=
  running.or selected

-- P-NOUSCLOUD-04
theorem display_keeps_running_provider (running : Provider) (pending : Option Provider) :
    displayed (some running) pending = some running := rfl

#print axioms request_matches_selected
#print axioms launch_exports_selected
#print axioms attach_keeps_cloud_boundary
#print axioms display_keeps_running_provider

inductive OpenAiModel where
  | mini | standard | flagship

def OpenAiModel.id : OpenAiModel → String
  | .mini => "gpt-5.4-mini"
  | .standard => "gpt-5.4"
  | .flagship => "gpt-5.5"

def selectOpenAiModel (running : Launch) (pending : OpenAiModel) : Launch × OpenAiModel :=
  (running, pending)

def launchOpenAiModel (pending : OpenAiModel) : Launch :=
  ⟨.openai, pending.id, [.openai], false⟩

-- P-NOUSCLOUD-05
theorem openai_model_changes_only_on_launch (previous pending : OpenAiModel) (grid : String) :
    let choice := selectOpenAiModel (launchOpenAiModel previous) pending
    choice.1.model = previous.id ∧ (attach choice.1 grid).model = previous.id ∧
      (launchOpenAiModel choice.2).model = pending.id := by
  simp [selectOpenAiModel, launchOpenAiModel, attach, Provider.external]

#print axioms openai_model_changes_only_on_launch

def openAiToolCount (catalogSize : Nat) : Nat :=
  min catalogSize 128

def openAiToolAllowed (catalogSize index : Nat) : Prop :=
  index < openAiToolCount catalogSize

-- P-NOUSCLOUD-06
theorem openai_request_and_reply_use_prefix (catalogSize index : Nat) :
    openAiToolCount catalogSize ≤ 128 ∧ openAiToolCount catalogSize ≤ catalogSize ∧
    (openAiToolAllowed catalogSize index ↔ index < catalogSize ∧ index < 128) := by
  exact ⟨Nat.min_le_right _ _, Nat.min_le_left _ _, Nat.lt_min⟩

#print axioms openai_request_and_reply_use_prefix

end Verification.NousCloud

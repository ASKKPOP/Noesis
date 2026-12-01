/-
Model of apps/nous-mac/Sources/NousMac/BrainChoice.swift (BrainEnv.llm) and of the Brain's
models_for_provider (brain/src/noesis_brain/__main__.py), 2026-12-01: the owner chooses in the Nous app
on their own computer what the Nous thinks with.
P-BRAINSET-01: Claude without a key never starts; with a key the Brain gets that key and only a Claude
model the app knows; an Ollama Brain never gets the key.
P-BRAINSET-02: a Claude Brain never takes the Grid's local (Ollama) model names. Nothing is bounded.
-/
namespace BrainChoice

inductive Provider where | ollama | claude
  deriving DecidableEq

structure Env where
  provider : Provider
  key : Option String
  model : Option String

/-- BrainEnv.llm: `known m` = the app lists m as a Claude model. -/
def llm (p : Provider) (key : Option String) (model : String) (known : String → Bool) : Option Env :=
  match p with
  | .ollama => some ⟨.ollama, none, if model = "" then none else some model⟩
  | .claude =>
    match key with
    | none => none
    | some k => if k = "" then none else some ⟨.claude, some k, if model ≠ "" ∧ known model then some model else none⟩

theorem claude_needs_key (model : String) (known : String → Bool) : llm .claude none model known = none := rfl

theorem ollama_never_key (key : Option String) (model : String) (known : String → Bool) (e : Env)
    (h : llm .ollama key model known = some e) : e.key = none := by
  simp [llm] at h; rw [← h]

theorem claude_model_known (k model : String) (known : String → Bool) (e : Env) (m : String) (hk : k ≠ "")
    (h : llm .claude (some k) model known = some e) (hm : e.model = some m) : known m = true := by
  simp only [llm, hk, if_false, Option.some.injEq] at h
  subst h
  by_cases c : model ≠ "" ∧ known model = true
  · rw [if_pos c] at hm; simp only [Option.some.injEq] at hm; rw [← hm]; exact c.2
  · rw [if_neg c] at hm; simp at hm

theorem claude_empty_key (model : String) (known : String → Bool) : llm .claude (some "") model known = none := by
  simp [llm]

/-- models_for_provider for a Claude Brain: the Grid's names are never used. -/
def claudeModels (_grid : String) (envModel : Option String) (isClaude : String → Bool) : String :=
  match envModel with
  | some m => if isClaude m then m else "unset"
  | none => "unset"

theorem claude_ignores_grid (g₁ g₂ : String) (e : Option String) (isClaude : String → Bool) :
    claudeModels g₁ e isClaude = claudeModels g₂ e isClaude := rfl

end BrainChoice

#print axioms BrainChoice.claude_needs_key
#print axioms BrainChoice.ollama_never_key
#print axioms BrainChoice.claude_model_known
#print axioms BrainChoice.claude_ignores_grid
#print axioms BrainChoice.claude_empty_key

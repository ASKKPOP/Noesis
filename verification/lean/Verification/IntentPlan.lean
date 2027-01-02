namespace IntentPlan

-- Synonyms have the same canonical action. Qualifiers retain the subject,
-- count and negation associated with it.
structure Proposal where
  action : String
  qualifiers : List String
  wording : String
  deriving DecidableEq

def key (p : Proposal) := (p.action, p.qualifiers)
def fresh (seen : List Proposal) : List Proposal → List Proposal
  | [] => []
  | p :: ps => if key p ∈ seen.map key then fresh seen ps else p :: fresh (p :: seen) ps

def plan (pending : Bool) (history batch : List Proposal) :=
  if pending then [] else fresh (history.take 32) batch

-- P-REPEAT-22
theorem sameIntent (a b : Proposal) :
    key a = key b ↔ a.action = b.action ∧ a.qualifiers = b.qualifiers := by
  simp [key]

theorem firstWording (history : List Proposal) (p : Proposal) (rest : List Proposal)
    (unseen : key p ∉ (history.take 32).map key) :
    plan false history (p :: rest) = p :: fresh (p :: history.take 32) rest := by
  simp only [plan, fresh, unseen, Bool.false_eq_true, ↓reduceIte]

theorem eligible (k : String × List String) (seen batch : List Proposal) :
    k ∈ (fresh seen batch).map key ↔ k ∈ batch.map key ∧ k ∉ seen.map key := by
  induction batch generalizing seen with
  | nil => simp [fresh]
  | cons a rest ih =>
    simp only [fresh]
    split <;> simp only [List.map_cons, List.mem_cons, ih] <;>
      by_cases eq : k = key a <;> simp_all

theorem uniqueIntent (seen batch : List Proposal) : ((fresh seen batch).map key).Nodup := by
  induction batch generalizing seen with
  | nil => simp [fresh]
  | cons a rest ih =>
    simp only [fresh]
    split
    · exact ih seen
    · exact List.nodup_cons.mpr ⟨fun h => (eligible _ _ _ |>.mp h).2 (by simp), ih _⟩

theorem admittedIntent (k : String × List String) (pending : Bool) (history batch : List Proposal) :
    k ∈ (plan pending history batch).map key ↔
      pending = false ∧ k ∈ batch.map key ∧ k ∉ (history.take 32).map key := by
  cases pending <;> simp only [plan, Bool.false_eq_true, ↓reduceIte, eligible,
    List.map_nil, List.not_mem_nil, Bool.true_eq_false, false_and, true_and]

#print axioms sameIntent
#print axioms firstWording
#print axioms uniqueIntent
#print axioms admittedIntent
end IntentPlan

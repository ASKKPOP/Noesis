namespace GoalContinuity

-- One goal, normalized keys, newest terminal task first.
def fresh (seen : List String) : List String → List String
  | [] => []
  | k :: ks => if k ∈ seen then fresh seen ks else k :: fresh (k :: seen) ks

def plan (pending : Bool) (history batch : List String) :=
  if pending then [] else fresh (history.take 32) batch

-- P-GOALCONT-01
theorem pendingBlocks (history batch : List String) : plan true history batch = [] := by
  rfl

theorem freshIff (k : String) (seen batch : List String) :
    k ∈ fresh seen batch ↔ k ∈ batch ∧ k ∉ seen := by
  induction batch generalizing seen with
  | nil => simp [fresh]
  | cons a rest ih =>
    simp only [fresh]
    split <;> simp only [ih, List.mem_cons] <;> by_cases eq : k = a <;> simp_all

theorem unique (seen batch : List String) : (fresh seen batch).Nodup := by
  induction batch generalizing seen with
  | nil => simp [fresh]
  | cons a rest ih =>
    simp only [fresh]
    split
    · exact ih seen
    · exact List.nodup_cons.mpr ⟨fun h => (freshIff _ _ _ |>.mp h).2 (by simp), ih _⟩

theorem admittedIff (k : String) (pending : Bool) (history batch : List String)
    (clear : pending = false) :
    k ∈ plan pending history batch ↔ k ∈ batch ∧ k ∉ history.take 32 := by
  simp [plan, clear, freshIff]

#print axioms pendingBlocks
#print axioms freshIff
#print axioms unique
#print axioms admittedIff
end GoalContinuity

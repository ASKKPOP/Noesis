namespace Discussion

structure Response where
  infer : Bool
  tools : List String
  chat : List String

def discuss (auth valid : Bool) (chat : List String) : Response :=
  ⟨auth && valid, [], chat⟩

-- P-DISCUSS-01
theorem adviceOnly (a v : Bool) (c : List String) :
    (discuss a v c).infer = true ↔ a = true ∧ v = true ∧
    (discuss a v c).tools = [] ∧ (discuss a v c).chat = c := by
  simp [discuss]

def draft (pending : Option Nat) (id : Nat) (valid use : Bool) (pair : String × String) :=
  if pending = some id ∧ valid = true ∧ use = true then some pair else none

-- P-DISCUSS-02
theorem currentDraft (p : Option Nat) (i : Nat) (v u : Bool) (x : String × String) :
    draft p i v u x = some x ↔ p = some i ∧ v = true ∧ u = true := by
  simp [draft]

def context (screen : String) (_private : String) (_selected : String) (work : String) (share : Bool) :=
  if share then [screen, work] else [screen]

-- P-DISCUSS-03
theorem publicContext (s a b sel next w : String) (share : Bool) :
    context s a sel w share = context s b next w share ∧ context s a sel w false = [s] ∧
    context s b next w true = [s, w] := by
  exact ⟨rfl, rfl, rfl⟩

#print axioms adviceOnly
#print axioms currentDraft
#print axioms publicContext
end Discussion

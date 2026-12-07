/-! What a passed bill puts into the law engine (P-LAWSHAPE-01..03).

Mirrors `grid/src/logos/law-shape.ts` and `LogosEngine.evaluateCondition`
(`grid/src/logos/engine.ts`): `eval` is `none` exactly where the code would throw
(a missing or non-object condition, `and`/`or` without a list). The model reads every
member of a list, which is stricter than the code's early stop. -/
namespace LawShape

mutual
/-- A parsed condition, as a bill may write it. -/
inductive Cond where
  | junk                              -- missing, null, or not an object
  | unknown                           -- an object of no known type
  | leaf (value : Bool)               -- has_role, in_region, …, true
  | compare (named : Bool) (value : Bool)  -- named: field and op are strings
  | all (members : Option Conds)      -- and
  | any (members : Option Conds)      -- or
  | neg (inner : Cond)                -- not
inductive Conds where
  | nil
  | cons (head : Cond) (tail : Conds)
end

mutual
def isCondition : Cond → Bool
  | .junk => false
  | .unknown => false
  | .leaf _ => true
  | .compare named _ => named
  | .all none => false
  | .all (some cs) => allConditions cs
  | .any none => false
  | .any (some cs) => allConditions cs
  | .neg c => isCondition c
def allConditions : Conds → Bool
  | .nil => true
  | .cons c cs => isCondition c && allConditions cs
end

mutual
def eval : Cond → Option Bool
  | .junk => none
  | .unknown => some false
  | .leaf b => some b
  | .compare _ b => some b
  | .all none => none
  | .all (some cs) => evalAll cs
  | .any none => none
  | .any (some cs) => evalAny cs
  | .neg c => (eval c).map (!·)
def evalAll : Conds → Option Bool
  | .nil => some true
  | .cons c cs => match eval c, evalAll cs with
    | some a, some b => some (a && b)
    | _, _ => none
def evalAny : Conds → Option Bool
  | .nil => some false
  | .cons c cs => match eval c, evalAny cs with
    | some a, some b => some (a || b)
    | _, _ => none
end

mutual
/-- P-LAWSHAPE-01: whatever the check accepts, evaluation answers. -/
theorem accepted_evaluates : ∀ c, isCondition c = true → (eval c).isSome = true
  | .junk, h => by simp [isCondition] at h
  | .unknown, h => by simp [isCondition] at h
  | .leaf _, _ => by simp [eval]
  | .compare _ _, _ => by simp [eval]
  | .all none, h => by simp [isCondition] at h
  | .all (some cs), h => by
      simp only [isCondition] at h
      simpa [eval] using (accepted_list cs h).1
  | .any none, h => by simp [isCondition] at h
  | .any (some cs), h => by
      simp only [isCondition] at h
      simpa [eval] using (accepted_list cs h).2
  | .neg c, h => by
      simp only [isCondition] at h
      have := accepted_evaluates c h
      simpa [eval] using this
theorem accepted_list : ∀ cs, allConditions cs = true →
    (evalAll cs).isSome = true ∧ (evalAny cs).isSome = true
  | .nil, _ => by simp [evalAll, evalAny]
  | .cons c cs, h => by
      simp only [allConditions, Bool.and_eq_true] at h
      have hc := accepted_evaluates c h.1
      have hs := accepted_list cs h.2
      obtain ⟨a, ha⟩ := Option.isSome_iff_exists.mp hc
      obtain ⟨b, hb⟩ := Option.isSome_iff_exists.mp hs.1
      obtain ⟨d, hd⟩ := Option.isSome_iff_exists.mp hs.2
      simp [evalAll, evalAny, ha, hb, hd]
end

/-- A bill: an id and a condition. `fields` stands for the string members the check asks for. -/
structure Bill where
  id : Nat
  fields : Bool
  condition : Cond

def isLaw (b : Bill) : Bool := b.fields && isCondition b.condition

structure State where
  engine : List Bill
  records : Nat

/-- One enactment: only a law goes in (replacing its id); every bill is recorded. -/
def enact (s : State) (b : Bill) : State :=
  { engine := if isLaw b then b :: s.engine.filter (fun x => x.id != b.id) else s.engine
    records := s.records + 1 }

def AllLaws (s : State) : Prop := ∀ x ∈ s.engine, isLaw x = true

/-- P-LAWSHAPE-01: the engine only ever holds laws, whatever is passed. -/
theorem only_laws (bills : List Bill) : ∀ s, AllLaws s → AllLaws (bills.foldl enact s) := by
  induction bills with
  | nil => intro s h; simpa using h
  | cons b bs ih =>
      intro s h
      apply ih
      intro x hx
      unfold enact at hx
      by_cases hb : isLaw b = true
      · simp only [hb, if_true, List.mem_cons, List.mem_filter] at hx
        rcases hx with rfl | ⟨hx, _⟩
        · exact hb
        · exact h x hx
      · simp only [hb] at hx
        exact h x hx

/-- P-LAWSHAPE-02: a law passed is in the engine as passed. -/
theorem law_kept (s : State) (b : Bill) (h : isLaw b = true) : b ∈ (enact s b).engine := by
  simp [enact, h]

/-- P-LAWSHAPE-02/03: a bill that is no law leaves the engine as it was. -/
theorem not_law_unchanged (s : State) (b : Bill) (h : isLaw b = false) :
    (enact s b).engine = s.engine := by
  simp [enact, h]

/-- P-LAWSHAPE-03: every enactment, law or not, is recorded once. -/
theorem recorded_once (bills : List Bill) : ∀ s, (bills.foldl enact s).records = s.records + bills.length := by
  induction bills with
  | nil => simp
  | cons b bs ih =>
      intro s
      simp [List.foldl_cons, ih, enact]
      omega

/-- The name a record is stored under: the bill's own id, else the proposal's. -/
def recordName (own : Option String) (proposal : String) : String :=
  match own with
  | some id => if id = "" then proposal else id
  | none => proposal

/-- P-LAWSHAPE-03: every record is named, whatever the bill says of itself. -/
theorem record_named (own : Option String) (proposal : String) (h : proposal ≠ "") :
    recordName own proposal ≠ "" := by
  unfold recordName
  split
  · split <;> assumption
  · exact h

end LawShape

#print axioms LawShape.accepted_evaluates
#print axioms LawShape.only_laws
#print axioms LawShape.law_kept
#print axioms LawShape.not_law_unchanged
#print axioms LawShape.recorded_once
#print axioms LawShape.record_named

namespace GoalStage0Prerequisites

inductive Disposition where
  | allowed | blocked | outside | internal | unclassified
  deriving DecidableEq, Repr

-- Route, wire and schema are distinct abstract identities. This does not model hash collisions.
structure Identity where
  name : Nat
  route : Nat
  wire : Nat
  schema : Nat
  action : Bool
  deriving DecidableEq, Repr

structure Reviewed where
  identity : Identity
  disposition : Disposition
  deriving DecidableEq, Repr

def matching (rows : List Reviewed) (entry : Identity) : List Reviewed :=
  rows.filter (fun row => decide (row.identity = entry))

def classify (rows : List Reviewed) (entry : Identity) : Disposition :=
  if entry.action then
    match matching rows entry with
    | [row] => row.disposition
    | _ => .unclassified
  else .unclassified

def names (entries : List Identity) : List Nat := entries.map Identity.name

def coverage (catalog : List Identity) (rows : List Reviewed) : Bool :=
  let actions := catalog.filter Identity.action
  let reviewed := rows.map Reviewed.identity
  (decide (List.Nodup (names catalog))) &&
  (decide (List.Nodup (names reviewed))) &&
  actions.all (fun entry => decide (entry ∈ reviewed)) &&
  reviewed.all (fun entry => decide (entry ∈ actions))

-- P-GOALCAT-01, P-GOALRUST-01
theorem accepted_exact (catalog : List Identity) (rows : List Reviewed)
    (h : coverage catalog rows = true) :
    (names catalog).Nodup ∧ (names (rows.map Reviewed.identity)).Nodup ∧
      ∀ entry, entry ∈ catalog.filter Identity.action ↔
        entry ∈ rows.map Reviewed.identity := by
  simp only [coverage, Bool.and_eq_true, decide_eq_true_eq, List.all_eq_true] at h
  exact ⟨h.1.1.1, h.1.1.2, fun entry => ⟨h.1.2 entry, h.2 entry⟩⟩

theorem unknown_or_changed (rows : List Reviewed) (entry : Identity)
    (h : ¬ ∃ row ∈ rows, row.identity = entry) :
    classify rows entry = .unclassified := by
  have hm : matching rows entry = [] := by
    apply List.eq_nil_iff_forall_not_mem.mpr
    intro row hr
    simp only [matching, List.mem_filter, decide_eq_true_eq] at hr
    exact h ⟨row, hr.1, hr.2⟩
  simp [classify, hm]

-- P-GOALCAT-02, P-GOALRUST-02
theorem only_reviewed_allowed (rows : List Reviewed) (entry : Identity)
    (h : classify rows entry = .allowed) :
    entry.action = true ∧ ∃ row ∈ rows, row.identity = entry ∧ row.disposition = .allowed := by
  cases ha : entry.action
  · simp [classify, ha] at h
  · constructor
    · rfl
    · cases hm : matching rows entry with
      | nil => simp [classify, ha, hm] at h
      | cons row rest =>
        cases rest with
        | nil =>
          have hr : row ∈ matching rows entry := by simp [hm]
          simp only [matching, List.mem_filter, decide_eq_true_eq] at hr
          exact ⟨row, hr.1, hr.2, by simpa [classify, ha, hm] using h⟩
        | cons tail rest => simp [classify, ha, hm] at h

inductive WireRule where
  | catalog (name route wire : Nat)
  | independent (name : Nat)
  | blocked | internal
  deriving DecidableEq, Repr

def named (catalog : List Identity) (name : Nat) : List Identity :=
  catalog.filter (fun entry => decide (entry.name = name))

def wireClassify (rule : Option WireRule) (catalog : List Identity)
    (rows : List Reviewed) : Disposition :=
  match rule with
  | none => .unclassified
  | some .blocked => .blocked
  | some .internal => .internal
  | some (.catalog name route wire) =>
    match named catalog name with
    | [entry] =>
      if entry.route = route ∧ entry.wire = wire then classify rows entry
      else .unclassified
    | _ => .unclassified
  | some (.independent name) =>
    match named catalog name with
    | [entry] =>
      if classify rows entry = .outside then .outside else .unclassified
    | _ => .unclassified

-- P-GOALWIRE-01: an unknown verb is unclassified; a linked alias must be unique.
theorem wire_unknown (catalog : List Identity) (rows : List Reviewed) :
    wireClassify none catalog rows = .unclassified := rfl

theorem wire_linked_missing_or_duplicate (catalog : List Identity) (rows : List Reviewed)
    (name route wire : Nat) (h : (named catalog name).length ≠ 1) :
    wireClassify (some (.catalog name route wire)) catalog rows = .unclassified := by
  cases hn : named catalog name with
  | nil => simp [wireClassify, hn]
  | cons entry rest =>
    cases rest with
    | nil => simp [hn] at h
    | cons other tail => simp [wireClassify, hn]

-- P-GOALWIRE-02: no independent or internal action supplies a planner candidate.
theorem wire_allowed_requires_catalog (rule : Option WireRule) (catalog : List Identity)
    (rows : List Reviewed) (h : wireClassify rule catalog rows = .allowed) :
    ∃ name route wire entry, rule = some (.catalog name route wire) ∧
      named catalog name = [entry] ∧ entry.route = route ∧ entry.wire = wire ∧
      classify rows entry = .allowed := by
  cases rule with
  | none => simp [wireClassify] at h
  | some rule =>
    cases rule with
    | blocked | internal => simp [wireClassify] at h
    | independent name =>
      cases hn : named catalog name with
      | nil => simp [wireClassify, hn] at h
      | cons entry rest =>
        cases rest with
        | nil =>
          by_cases allowed : classify rows entry = .outside <;>
            simp [wireClassify, hn, allowed] at h
        | cons other tail => simp [wireClassify, hn] at h
    | catalog name route wire =>
      cases hn : named catalog name with
      | nil => simp [wireClassify, hn] at h
      | cons entry rest =>
        cases rest with
        | nil =>
          by_cases valid : entry.route = route ∧ entry.wire = wire
          · exact ⟨name, route, wire, entry, rfl, hn, valid.1, valid.2,
                     by simpa [wireClassify, hn, valid] using h⟩
          · simp [wireClassify, hn, valid] at h
        | cons other tail => simp [wireClassify, hn] at h

inductive Edge where
  | shared | branch | prefix | tail
  deriving DecidableEq, Repr

inductive Schema where
  | text | dynamic | scalar | unsupported
  | under (edge : Edge) (child : Schema)
  | together (left right : Schema)
  deriving DecidableEq, Repr

abbrev Path := List Edge

def supported : Schema → Bool
  | .unsupported => false
  | .under _ child => supported child
  | .together left right => supported left && supported right
  | _ => true

-- Independent structural occurrence: a target's path is prepended at each edge.
def occurrences : Schema → List Path
  | .text | .dynamic => [[]]
  | .scalar | .unsupported => []
  | .under e child => (occurrences child).map (List.cons e)
  | .together left right => occurrences left ++ occurrences right

-- A recursive inventory never publishes partial output when either subtree fails.
def generate : Schema → Option (List Path)
  | .text | .dynamic => some [[]]
  | .scalar => some []
  | .unsupported => none
  | .under e child => (generate child).map (List.map (List.cons e))
  | .together left right => do
    let l ← generate left
    let r ← generate right
    pure (l ++ r)

theorem inventory_exact (schema : Schema) :
    generate schema = if supported schema then some (occurrences schema) else none := by
  induction schema with
  | text | dynamic | scalar | unsupported => rfl
  | under edge child ih =>
    rw [generate, ih]
    cases h : supported child <;> simp [supported, occurrences, h]
  | together left right ihl ihr =>
    rw [generate, ihl, ihr]
    cases hleft : supported left <;> cases hright : supported right <;>
      simp [supported, occurrences, hleft, hright]

-- P-GOALPRIV-01
theorem field_preserved (schema : Schema) (path : Path)
    (valid : supported schema = true) (occurs : path ∈ occurrences schema) :
    ∃ result, generate schema = some result ∧ path ∈ result := by
  exact ⟨occurrences schema, by simp [inventory_exact, valid], occurs⟩

-- P-GOALPRIV-02
theorem unsupported_no_result (schema : Schema) (invalid : supported schema = false) :
    generate schema = none := by simp [inventory_exact, invalid]

#print axioms accepted_exact
#print axioms unknown_or_changed
#print axioms only_reviewed_allowed
#print axioms wire_unknown
#print axioms wire_linked_missing_or_duplicate
#print axioms wire_allowed_requires_catalog
#print axioms field_preserved
#print axioms unsupported_no_result
end GoalStage0Prerequisites

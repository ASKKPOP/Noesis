namespace StationAccess

inductive Phase where
  | checking | closed | openRoutes
  deriving DecidableEq

structure State where
  version : Nat
  phase : Phase

inductive Event where
  | check | leave | answer (version status : Nat)

def access (s : State) : Event → State
  | .check => ⟨s.version + 1, .checking⟩
  | .leave => ⟨s.version + 1, .closed⟩
  | .answer v code =>
    if s.phase = .checking ∧ v = s.version then
      ⟨s.version, if code = 204 then .openRoutes else .closed⟩
    else s

-- P-STATION-04 Every transition granting access consumes the current check.
theorem opensIff (s : State) (e : Event) (locked : s.phase ≠ .openRoutes) :
    (access s e).phase = .openRoutes ↔
      s.phase = .checking ∧ e = .answer s.version 204 := by
  cases e with
  | check | leave => simp [access]
  | answer v code =>
    by_cases matchesVersion : v = s.version <;>
      by_cases pending : s.phase = .checking <;>
      simp [access, matchesVersion, pending, locked]

-- P-STATION-04 Once answered, a second reply cannot reverse that outcome.
theorem consumed (v code other : Nat) :
    let next := access ⟨v, .checking⟩ (.answer v code)
    (code ≠ 204 → next.phase = .closed) ∧ access next (.answer v other) = next := by
  by_cases ok : code = 204 <;> simp [access, ok]

-- P-STATION-04 Any number of later events preserve the invalidation.
theorem staleAfter (s : State) (events : List Event) (ticket code : Nat)
    (older : ticket < s.version) :
    let next := events.foldl access s
    access next (.answer ticket code) = next := by
  induction events generalizing s with
  | nil => simp [access, Nat.ne_of_lt older]
  | cons e es ih =>
    apply ih
    cases e with
    | check | leave => exact Nat.lt_succ_of_lt older
    | answer v status =>
      simp only [access]
      split <;> exact older

-- P-STATION-04 Hiding, leaving and rechecking revoke any grant, and the
-- previous response stays invalid even if a newer request is in flight.
theorem invalidates (s : State) (events : List Event) (code : Nat) (e : Event)
    (reset : e = .leave ∨ e = .check) :
    (access s e).phase ≠ .openRoutes ∧
      let later := events.foldl access (access s e)
      access later (.answer s.version code) = later := by
  rcases reset with rfl | rfl <;>
    exact ⟨by simp [access], staleAfter _ _ _ _ (Nat.lt_succ_self _)⟩

#print axioms opensIff
#print axioms consumed
#print axioms staleAfter
#print axioms invalidates

-- P-STATION-05 Metadata is checked by the parser. A count other than one
-- represents missing, malformed or ambiguous interiors in the chosen file.
structure Plan where
  selected : Bool
  published : Bool
  home : Bool
  closed : Bool
  immigration : Bool
  count : Nat
  grid : String
  commit : String

inductive Source where
  | openFile | insideFile

def stationRoom (s : State) (v : Nat) (p : Plan) (grid commit : String) : Option Source :=
  if s.phase ≠ .openRoutes ∨ s.version ≠ v ∨ !p.selected ∨ !p.published ∨
      p.home ∨ p.closed ∨ p.count ≠ 1 then none
  else if p.immigration then some .openFile
  else if p.grid = grid ∧ p.commit = commit then some .insideFile else none

def eligible (s : State) (v : Nat) (p : Plan) : Prop :=
  s.phase = .openRoutes ∧ s.version = v ∧ p.selected ∧ p.published ∧
    p.home = false ∧ p.closed = false ∧ p.count = 1

-- P-STATION-05
theorem planSource (s : State) (v : Nat) (p : Plan) (grid commit : String) :
    (stationRoom s v p grid commit = some .openFile ↔ eligible s v p ∧ p.immigration) ∧
    (stationRoom s v p grid commit = some .insideFile ↔
      eligible s v p ∧ p.immigration = false ∧ p.grid = grid ∧ p.commit = commit) := by
  simp [stationRoom, eligible]
  cases p.immigration <;> simp

-- P-STATION-05 Even a fresh successful check cannot authorize an old fetch.
theorem stalePlan (s : State) (events : List Event) (v : Nat) (p : Plan)
    (grid commit : String) (older : v < s.version) :
    stationRoom (events.foldl access s) v p grid commit = none := by
  induction events generalizing s with
  | nil => simp [stationRoom, Nat.ne_of_gt older]
  | cons e es ih =>
    apply ih
    cases e with
    | check | leave => exact Nat.lt_succ_of_lt older
    | answer v status =>
      simp only [access]
      split <;> exact older

inductive Display where
  | hidden | footprint | interior
  deriving DecidableEq

def display (current footprint restricted refused : Bool) (validPlan : Option Source) : Display :=
  if current && footprint then
    if restricted then .footprint
    else if refused then .hidden
    else if validPlan.isSome then .interior else .footprint
  else .hidden

-- P-STATION-07
theorem restrictedDisplay (current footprint refused : Bool) (plan : Option Source) :
    display current footprint true refused plan =
      (if current && footprint then .footprint else .hidden) := by
  simp [display]

theorem interiorNeedsCurrentPlan (current footprint restricted refused : Bool) (plan : Option Source) :
    display current footprint restricted refused plan = .interior ↔
      current = true ∧ footprint = true ∧ restricted = false ∧ refused = false ∧ plan.isSome = true := by
  cases current <;> cases footprint <;> cases restricted <;> cases refused <;>
    cases plan <;> simp [display]

#print axioms planSource
#print axioms stalePlan
end StationAccess

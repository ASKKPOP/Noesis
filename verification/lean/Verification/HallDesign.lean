/-
Model of a Nous designing the hall it builds; the crew lands it or returns it (D-MONEY-14).

  grid/src/economy/procurement-store.ts   `setDesign`, `markBuilt`, `inspect` (verdict 'return',
                                          and the unchanged pass / fail)
  grid/src/api/routes/procurement.ts      the design route; the inspect route refuses a return
                                          with an empty note (`invalidNote`)

One contract: its holder (`winner`), whether its notice names a parcel (`buildJob`), its status,
the sha of its stored design, the crew's note, how often it was returned, the wei in its escrow,
the wei paid out of it, and whether its holder was fired. A refused call returns its refusal and
the database keeps the old row (`step`). The design text itself (canonical form, bounds) is the
property test's job; here a design is its hash. Nothing here is bounded.
-/

namespace HallDesign

inductive Status where
  | active | built | settled | fired
  deriving DecidableEq, Repr

inductive Signer where
  | crew | portal
  deriving DecidableEq, Repr

structure Contract where
  winner : Nat
  buildJob : Bool
  status : Status
  design : Option Nat
  note : Option String
  returned : Nat
  escrow : Nat
  paid : Nat
  fired : Bool
  deriving DecidableEq, Repr

inductive Refusal where
  | notWinner | notABuildJob | notActive | noDesign | notBuilt | returnCrewOnly | invalidNote
  deriving DecidableEq, Repr

/-- `setDesign`: only the holder, only a build job, only while active. -/
def setDesign (c : Contract) (caller d : Nat) : Except Refusal Contract :=
  if c.winner ≠ caller then .error .notWinner
  else if c.buildJob = false then .error .notABuildJob
  else if c.status ≠ .active then .error .notActive
  else .ok { c with design := some d }

/-- `markBuilt`: the holder, from active; a build job needs its design. -/
def markBuilt (c : Contract) (caller : Nat) : Except Refusal Contract :=
  if c.winner ≠ caller then .error .notWinner
  else if c.status ≠ .active then .error .notActive
  else if c.buildJob = true ∧ c.design = none then .error .noDesign
  else .ok { c with status := .built }

/-- `inspect` with verdict 'return': the crew, a built build job, a note; back to active. -/
def returnVerdict (c : Contract) (s : Signer) (t : String) : Except Refusal Contract :=
  if t = "" then .error .invalidNote
  else if c.status ≠ .built then .error .notBuilt
  else if s ≠ .crew then .error .returnCrewOnly
  else if c.buildJob = false then .error .notABuildJob
  else .ok { c with status := .active, note := some t, returned := c.returned + 1 }

/-- `inspect` pass / fail (unchanged): the escrow is paid out; a fail fires the holder. -/
def judge (c : Contract) (pass : Bool) : Except Refusal Contract :=
  if c.status ≠ .built then .error .notBuilt
  else .ok { c with status := if pass then .settled else .fired, paid := c.paid + c.escrow, escrow := 0,
                    fired := c.fired || !pass }

inductive Op where
  | design (caller d : Nat)
  | built (caller : Nat)
  | ret (s : Signer) (t : String)
  | judge (pass : Bool)

def apply (c : Contract) : Op → Except Refusal Contract
  | .design caller d => setDesign c caller d
  | .built caller => markBuilt c caller
  | .ret s t => returnVerdict c s t
  | .judge pass => judge c pass

/-- One call: the new row, or the old row when refused. -/
def step (c : Contract) (o : Op) : Contract :=
  match apply c o with
  | .ok c' => c'
  | .error _ => c

def run (c : Contract) (os : List Op) : Contract := os.foldl step c

/-! ### P-DESIGN-01 -/

/-- P-DESIGN-01: a design is stored only for the holder of an active build job, and only it changes. -/
theorem setDesign_ok (c c' : Contract) (caller d : Nat) (h : setDesign c caller d = .ok c') :
    c.winner = caller ∧ c.buildJob = true ∧ c.status = .active ∧ c' = { c with design := some d } := by
  unfold setDesign at h
  by_cases h1 : c.winner = caller <;> by_cases h2 : c.buildJob = false <;> by_cases h3 : c.status = .active <;>
    simp_all

/-- P-DESIGN-01: any other send is refused and the row is unchanged. -/
theorem setDesign_refused_unchanged (c : Contract) (caller d : Nat)
    (h : ¬ (c.winner = caller ∧ c.buildJob = true ∧ c.status = .active)) :
    step c (.design caller d) = c := by
  simp only [step, apply, setDesign]
  by_cases h1 : c.winner = caller <;> by_cases h2 : c.buildJob = false <;> by_cases h3 : c.status = .active <;>
    simp_all

/-- P-DESIGN-01: whatever call is made, a contract's design changes only when its holder sends one
on it while it is an active build job. -/
theorem design_changes_only_by_holder (c : Contract) (o : Op) (h : (step c o).design ≠ c.design) :
    ∃ d, o = .design c.winner d ∧ c.buildJob = true ∧ c.status = .active := by
  cases o with
  | design caller d =>
    by_cases hok : c.winner = caller ∧ c.buildJob = true ∧ c.status = .active
    · exact ⟨d, by rw [hok.1], hok.2.1, hok.2.2⟩
    · rw [setDesign_refused_unchanged c caller d hok] at h; exact absurd rfl h
  | built caller =>
    exfalso; apply h
    by_cases h1 : c.winner = caller <;> by_cases h2 : c.status = .active <;>
      by_cases h3 : c.buildJob = true <;> by_cases h4 : c.design = none <;> simp_all [step, apply, markBuilt]
  | ret s t =>
    exfalso; apply h
    by_cases h0 : t = "" <;> by_cases h1 : c.status = .built <;> by_cases h2 : s = .crew <;>
      by_cases h3 : c.buildJob = false <;> simp_all [step, apply, returnVerdict]
  | judge pass =>
    exfalso; apply h
    by_cases h1 : c.status = .built <;> simp_all [step, apply, judge]

/-! ### P-DESIGN-02 -/

/-- The invariant: a build job past active has a design. -/
def Inv (c : Contract) : Prop := c.buildJob = true → c.status ≠ .active → c.design ≠ none

/-- P-DESIGN-02: no call breaks the invariant. -/
theorem step_inv (c : Contract) (o : Op) (h : Inv c) : Inv (step c o) := by
  unfold Inv at *
  cases o with
  | design caller d =>
    by_cases h1 : c.winner = caller <;> by_cases h2 : c.buildJob = false <;> by_cases h3 : c.status = .active <;>
      simp_all [step, apply, setDesign]
  | built caller =>
    by_cases h1 : c.winner = caller <;> by_cases h2 : c.status = .active <;>
      by_cases h3 : c.buildJob = true <;> by_cases h4 : c.design = none <;> simp_all [step, apply, markBuilt]
  | ret s t =>
    by_cases h0 : t = "" <;> by_cases h1 : c.status = .built <;> by_cases h2 : s = .crew <;>
      by_cases h3 : c.buildJob = false <;> simp_all [step, apply, returnVerdict]
  | judge pass =>
    by_cases h1 : c.status = .built <;> cases pass <;> simp_all [step, apply, judge]

/-- P-DESIGN-02: from a freshly taken job (active, no design), any sequence of calls — by anyone,
in any order, returns included — never leaves a build job past active without a design. -/
theorem run_inv (c : Contract) (os : List Op) (h : Inv c) : Inv (run c os) := by
  induction os generalizing c with
  | nil => exact h
  | cons o rest ih => exact ih (step c o) (step_inv c o h)

theorem fresh_inv (c : Contract) (h : c.status = .active) : Inv c := by
  intro _ ha; exact absurd h ha

/-- P-DESIGN-02: `built` is answered only with a design on a build job. -/
theorem markBuilt_needs_design (c c' : Contract) (caller : Nat) (hb : c.buildJob = true)
    (h : markBuilt c caller = .ok c') : c.design ≠ none ∧ c'.status = .built := by
  unfold markBuilt at h
  by_cases h1 : c.winner = caller <;> by_cases h2 : c.status = .active <;> by_cases h3 : c.design = none <;>
    simp_all
  subst h; rfl

/-! ### P-DESIGN-03 -/

/-- P-DESIGN-03: a return takes a built build job back to active, records the note and counts it;
it moves no wei (escrow and paid unchanged), fires nobody, keeps the holder and the design. -/
theorem return_ok (c c' : Contract) (s : Signer) (t : String) (h : returnVerdict c s t = .ok c') :
    c.status = .built ∧ s = .crew ∧ c.buildJob = true ∧ t ≠ "" ∧
    c'.status = .active ∧ c'.note = some t ∧ c'.returned = c.returned + 1 ∧
    c'.escrow = c.escrow ∧ c'.paid = c.paid ∧ c'.fired = c.fired ∧
    c'.winner = c.winner ∧ c'.design = c.design := by
  unfold returnVerdict at h
  by_cases h0 : t = "" <;> by_cases h1 : c.status = .built <;> by_cases h2 : s = .crew <;>
    by_cases h3 : c.buildJob = false <;> simp_all
  subst h; simp

/-- P-DESIGN-03: the Portal can never return a design. -/
theorem portal_never_returns (c c' : Contract) (t : String) : returnVerdict c .portal t ≠ .ok c' := by
  intro h; have := (return_ok c c' .portal t h).2.1; cases this

/-- P-DESIGN-03: no call creates or destroys the wei a contract holds (escrow + paid); a return
leaves both parts as they were (`return_ok`), only a pass or fail moves escrow into paid. -/
theorem step_conserves (c : Contract) (o : Op) : (step c o).escrow + (step c o).paid = c.escrow + c.paid := by
  cases o with
  | design caller d =>
    by_cases h1 : c.winner = caller <;> by_cases h2 : c.buildJob = false <;> by_cases h3 : c.status = .active <;>
      simp_all [step, apply, setDesign]
  | built caller =>
    by_cases h1 : c.winner = caller <;> by_cases h2 : c.status = .active <;>
      by_cases h3 : c.buildJob = true <;> by_cases h4 : c.design = none <;> simp_all [step, apply, markBuilt]
  | ret s t =>
    by_cases h0 : t = "" <;> by_cases h1 : c.status = .built <;> by_cases h2 : s = .crew <;>
      by_cases h3 : c.buildJob = false <;> simp_all [step, apply, returnVerdict]
  | judge pass =>
    by_cases h1 : c.status = .built <;> simp_all [step, apply, judge] <;> omega

end HallDesign

#print axioms HallDesign.setDesign_ok
#print axioms HallDesign.setDesign_refused_unchanged
#print axioms HallDesign.design_changes_only_by_holder
#print axioms HallDesign.step_inv
#print axioms HallDesign.run_inv
#print axioms HallDesign.fresh_inv
#print axioms HallDesign.markBuilt_needs_design
#print axioms HallDesign.return_ok
#print axioms HallDesign.portal_never_returns
#print axioms HallDesign.step_conserves

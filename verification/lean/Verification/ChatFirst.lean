/-
The Brain answers chat first and joins its Grid in the background (D-APP-19, operator 2026-12-09:
"Nous is local AI engine, always must be chat with user"). P-CHATFIRST-01 … P-CHATFIRST-05.

  brain-rs/server/src/main.rs   opens the Brain on the launch's models, serves chat, spawns the join
  brain-rs/server/src/grid.rs   `spawn_join` / `join`: `enroll_with`, `bind_pq_key`, `bind_kem_key`,
                                `operator_settings` (asked again while not given)
  brain-rs/server/src/brain.rs  `attach_grid` (the Grid's models, then the link), `router`

A run is the start (no Civic-DID, a cached one, or one given) and a list of events: a Grid answer to the
join step it reaches, a chat message, or something the Brain would send as the Nous. The same steps as
the TLA+ spec verification/tla/ChatFirst.tla; the property test
brain-rs/server/tests/chat_first_properties.rs runs the real code over generated sequences.
-/

namespace ChatFirst

inductive Stage where
  | enrolling | registering | bindingPq | bindingKem | settings | joined | refused
  deriving DecidableEq, Repr

/-- Where the Civic-DID comes from at start: asked for, cached from an earlier run, or given (`CIVIC_DID`). -/
inductive Origin where
  | ask
  | cached (did : Nat)
  | given (did : Nat)
  deriving DecidableEq, Repr

inductive Event where
  /-- approval pending, a busy or unreachable Grid, settings not given -/
  | wait
  /-- the Grid issues a Civic-DID -/
  | issued (did : Nat)
  /-- the step's answer that moves on: key registered, token key bound (or no route), KEM key bound
  (or no route), settings read -/
  | ok
  /-- the Grid refuses the step -/
  | refused
  /-- the owner sends a chat message -/
  | chat
  /-- the Brain would send something as the Nous: heartbeat, clock, a tick's actions, a Grid tool -/
  | gridAct
  deriving DecidableEq, Repr

structure State where
  stage : Stage
  serving : Bool
  /-- the Civic-DID the Brain holds -/
  civic : Option Nat
  /-- `brain.grid` is set -/
  attached : Bool
  /-- `brain.grid_llm` is set: chat thinks with the Grid's choice -/
  gridTiers : Bool
  asked : Nat
  answered : Nat
  actedAsNous : Bool
  /-- the owner's settings were read from the Grid -/
  settingsRead : Bool

def Origin.held : Origin → Option Nat
  | .ask => none
  | .cached d => some d
  | .given d => some d

/-- `main`: the Brain opens and serves; `join` starts where the Civic-DID it holds lets it. -/
def start (o : Origin) : State :=
  { stage := match o with
      | .ask => .enrolling
      | .cached _ => .registering
      | .given _ => .bindingPq,
    serving := true, civic := o.held, attached := false, gridTiers := false,
    asked := 0, answered := 0, actedAsNous := false, settingsRead := false }

/-- One event. The join steps in the order `join` takes them; a refused KEM key keeps whispers classical
and joining goes on; `attach_grid` sets the Grid's models and the link together with the settings read. -/
def step (s : State) : Event → State
  | .chat => { s with asked := s.asked + 1, answered := if s.serving then s.answered + 1 else s.answered }
  | .gridAct => if s.attached then { s with actedAsNous := true } else s
  | .wait => s
  | .issued d => if s.stage = .enrolling then { s with stage := .registering, civic := some d } else s
  | .ok =>
    match s.stage with
    | .registering => { s with stage := .bindingPq }
    | .bindingPq => { s with stage := .bindingKem }
    | .bindingKem => { s with stage := .settings }
    | .settings => { s with stage := .joined, attached := true, gridTiers := true, settingsRead := true }
    | _ => s
  | .refused =>
    match s.stage with
    | .enrolling => { s with stage := .refused }
    | .registering => { s with stage := .refused }
    | .bindingPq => { s with stage := .refused }
    | .bindingKem => { s with stage := .settings }
    | _ => s

def runFrom (s : State) (es : List Event) : State := es.foldl step s

def run (o : Origin) (es : List Event) : State := runFrom (start o) es

/-- What holds in every reachable state. -/
def Inv (s : State) : Prop :=
  s.serving = true ∧ s.answered = s.asked ∧ (s.attached = true ↔ s.stage = .joined) ∧
  s.gridTiers = s.attached ∧ (s.actedAsNous = true → s.stage = .joined) ∧
  (s.stage = .enrolling ∨ s.stage = .refused ∨ s.civic ≠ none) ∧ (s.attached = true → s.settingsRead = true)

theorem inv_start (o : Origin) : Inv (start o) := by
  cases o <;> simp [Inv, start, Origin.held]

theorem inv_step (s : State) (e : Event) (h : Inv s) : Inv (step s e) := by
  obtain ⟨stage, serving, civic, attached, gridTiers, asked, answered, act, read⟩ := s
  obtain ⟨hserv, hans, hatt, htiers, hact, hciv, hread⟩ := h
  simp only at hserv hans hatt htiers hact hciv hread
  subst hserv hans htiers
  cases e <;> cases stage <;> cases gridTiers <;> cases act <;> cases read <;> simp_all [step, Inv]

theorem inv_runFrom (s : State) (es : List Event) (h : Inv s) : Inv (runFrom s es) := by
  induction es generalizing s with
  | nil => exact h
  | cons e es ih => exact ih (step s e) (inv_step s e h)

theorem inv_run (o : Origin) (es : List Event) : Inv (run o es) := inv_runFrom _ es (inv_start o)

/-- P-CHATFIRST-01: every chat message is answered, whatever the Grid answered before or after it
(pending, busy, unreachable, refused, joined). -/
theorem chat_always_answered (o : Origin) (es : List Event) : (run o es).answered = (run o es).asked :=
  (inv_run o es).2.1

/-- P-CHATFIRST-02: nothing is sent as the Nous (presence, clock, actions, posts, Grid tools) unless the
join has completed. -/
theorem nothing_as_nous_before_join (o : Origin) (es : List Event) (h : (run o es).actedAsNous = true) :
    (run o es).stage = .joined :=
  (inv_run o es).2.2.2.2.1 h

/-- P-CHATFIRST-03: a refusal is final for the run and leaves the Brain local: still serving chat, no link,
the launch's models, whatever follows. -/
theorem refusal_stays_local (s : State) (es : List Event) (hi : Inv s) (h : s.stage = .refused) :
    (runFrom s es).stage = .refused ∧ (runFrom s es).attached = false ∧ (runFrom s es).gridTiers = false ∧
    (runFrom s es).serving = true ∧ (runFrom s es).actedAsNous = false := by
  induction es generalizing s with
  | nil =>
    obtain ⟨hserv, -, hatt, htiers, hact, -, -⟩ := hi
    have hna : s.attached = false := by
      cases hx : s.attached
      · rfl
      · have := hatt.mp hx; rw [h] at this; cases this
    have hnact : s.actedAsNous = false := by
      cases hx : s.actedAsNous
      · rfl
      · have := hact hx; rw [h] at this; cases this
    simp only [runFrom, List.foldl]
    exact ⟨h, hna, by rw [htiers, hna], hserv, hnact⟩
  | cons e es ih =>
    apply ih (step s e) (inv_step s e hi)
    have hna : s.attached = false := by
      cases hx : s.attached
      · rfl
      · have := hi.2.2.1.mp hx; rw [h] at this; cases this
    cases e <;> simp [step, h, hna]

/-- P-CHATFIRST-04: the Civic-DID the Brain holds is one it started with (cached or given) or one the
Grid issued in this run: never another. -/
theorem civic_only_issued (s : State) (es : List Event) (d : Nat) (h : (runFrom s es).civic = some d) :
    s.civic = some d ∨ Event.issued d ∈ es := by
  induction es generalizing s with
  | nil => exact Or.inl h
  | cons e es ih =>
    rcases ih (step s e) h with h1 | h1
    · cases e with
      | issued d' =>
        unfold step at h1
        by_cases he : s.stage = .enrolling
        · simp only [he, if_true] at h1
          injection h1 with h1; subst h1; exact Or.inr (List.mem_cons_self _ _)
        · simp only [he, if_false] at h1; exact Or.inl h1
      | gridAct =>
        unfold step at h1
        by_cases ha : s.attached = true
        · simp only [ha, if_true] at h1; exact Or.inl h1
        · simp only [ha, if_false] at h1; exact Or.inl h1
      | ok => unfold step at h1; cases hs : s.stage <;> simp only [hs] at h1 <;> exact Or.inl h1
      | refused => unfold step at h1; cases hs : s.stage <;> simp only [hs] at h1 <;> exact Or.inl h1
      | wait => exact Or.inl h1
      | chat => exact Or.inl h1
    · exact Or.inr (List.mem_cons_of_mem _ h1)

theorem run_civic_only_issued (o : Origin) (es : List Event) (d : Nat) (h : (run o es).civic = some d) :
    o.held = some d ∨ Event.issued d ∈ es :=
  civic_only_issued (start o) es d h

/-- P-CHATFIRST-04: joined only while holding a Civic-DID. -/
theorem joined_holds_civic (o : Origin) (es : List Event) (h : (run o es).stage = .joined) :
    (run o es).civic ≠ none := by
  rcases (inv_run o es).2.2.2.2.2.1 with h1 | h1 | h1
  · rw [h] at h1; cases h1
  · rw [h] at h1; cases h1
  · exact h1

/-- P-CHATFIRST-04: attached (on the Grid as the Nous) only once the owner's settings were read, the last
join step. -/
theorem attached_only_after_settings (o : Origin) (es : List Event) (h : (run o es).attached = true) :
    (run o es).settingsRead = true :=
  (inv_run o es).2.2.2.2.2.2 h

/-- What an approval and the Grid's answers to each later step are, in order. -/
def approval (d : Nat) : List Event := [.issued d, .ok, .ok, .ok, .ok]

/-- P-CHATFIRST-04 (liveness, as reachability): from any state of any run that was not refused, the Grid's
approval and an answer to each join step make the Nous joined. Waiting answers change nothing. -/
theorem joins_after_approval (o : Origin) (es : List Event) (d : Nat) (h : (run o es).stage ≠ .refused) :
    (runFrom (run o es) (approval d)).stage = .joined := by
  generalize run o es = s at h
  cases hs : s.stage <;> simp_all [runFrom, approval, step]

theorem waits_change_nothing (s : State) : step s .wait = s := rfl

/-- P-CHATFIRST-05: chat thinks with the Grid's models exactly when the Nous is joined. -/
theorem tiers_follow_join (o : Origin) (es : List Event) : (run o es).gridTiers = (run o es).attached :=
  (inv_run o es).2.2.2.1

theorem tiers_grid_iff_joined (o : Origin) (es : List Event) :
    (run o es).gridTiers = true ↔ (run o es).stage = .joined := by
  rw [tiers_follow_join]; exact (inv_run o es).2.2.1

end ChatFirst

#print axioms ChatFirst.chat_always_answered
#print axioms ChatFirst.nothing_as_nous_before_join
#print axioms ChatFirst.refusal_stays_local
#print axioms ChatFirst.run_civic_only_issued
#print axioms ChatFirst.joined_holds_civic
#print axioms ChatFirst.attached_only_after_settings
#print axioms ChatFirst.joins_after_approval
#print axioms ChatFirst.waits_change_nothing
#print axioms ChatFirst.tiers_grid_iff_joined

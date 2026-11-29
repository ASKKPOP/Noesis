/-
Model of `outsideStep` in `dashboard/src/components/worldmap/crew-view.ts`: which renderer draws the
outside of the crew-built Grid (D-V3-45/46), and when a click in Bevy asks the viewer to open a room.
Same field names, same branch order. Nothing is bounded: any parcels, any event history.
How the store calls it (mounts in flight, boxes coming and going) is CrewView.tla.
-/

namespace CrewView

inductive Renderer where
  | starting | bevy | three
  deriving DecidableEq

structure St (P : Type) where
  renderer : Renderer
  picked : Option P
  inside : Option P
  enterable : List P

inductive Ev (P : Type) where
  | mounted
  | failed
  | detached
  | map (inside : Option P) (enterable : List P)
  | pick (id : Option P)

variable {P : Type} [DecidableEq P]

def init : St P := ⟨.starting, none, none, []⟩

/-- `bevyShown`: Bevy is mounted and no room is open. -/
def shown (s : St P) : Bool := s.renderer = .bevy && s.inside.isNone

/-- `outsideStep`: the next state, and the room to ask the viewer to open. -/
def step (s : St P) : Ev P → St P × Option P
  | .mounted => (if s.renderer = .starting then { s with renderer := .bevy } else s, none)
  | .failed => ({ s with renderer := .three, picked := none }, none)
  | .detached => (if s.renderer = .bevy then { s with renderer := .starting, picked := none } else s, none)
  | .map i e => ({ s with inside := i, enterable := e, picked := if i.isNone then s.picked else none }, none)
  | .pick id =>
      if shown s then ({ s with picked := id }, id.filter (fun p => decide (p ∈ s.enterable)))
      else (s, none)

/-- P-CREWVIEW-01, one step: once the viewer draws the outside (Bevy failed), it keeps drawing it. -/
theorem three_stays (s : St P) (e : Ev P) (h : s.renderer = .three) : (step s e).1.renderer = .three := by
  cases e with
  | mounted => simp [step, h]
  | failed => simp [step]
  | detached => simp [step, h]
  | map i e => simp [step, h]
  | pick id =>
      by_cases hs : shown s = true <;> simp [step, hs, h]

/-- P-CREWVIEW-01, any history: after a failure, whatever happens, the viewer draws the outside. -/
theorem failed_for_good (s : St P) (evs : List (Ev P)) :
    (evs.foldl (fun s e => (step s e).1) (step s .failed).1).renderer = .three := by
  suffices ∀ (t : St P), t.renderer = .three → (evs.foldl (fun s e => (step s e).1) t).renderer = .three from
    this _ (by simp [step])
  induction evs with
  | nil => intro t h; exact h
  | cons e es ih => intro t h; exact ih _ (three_stays t e h)

omit [DecidableEq P] in
/-- P-CREWVIEW-01: Bevy shows only when it is mounted and no room is open. -/
theorem shown_iff (s : St P) : shown s = true ↔ s.renderer = .bevy ∧ s.inside = none := by
  unfold shown
  cases s.inside <;> simp

/-- P-CREWVIEW-02: a room is asked for only after a pick of that room on a showing Bevy, and only
a room the viewer listed. -/
theorem open_only_listed (s : St P) (e : Ev P) (p : P) (h : (step s e).2 = some p) :
    e = .pick (some p) ∧ shown s = true ∧ p ∈ s.enterable := by
  cases e with
  | mounted => simp [step] at h
  | failed => simp [step] at h
  | detached => simp [step] at h
  | map i e => simp [step] at h
  | pick id =>
      by_cases hs : shown s = true
      · simp only [step, hs, if_true] at h
        cases id with
        | none => simp at h
        | some q =>
            by_cases hq : q ∈ s.enterable
            · simp [Option.filter, hq] at h
              subst h
              exact ⟨rfl, hs, hq⟩
            · simp [Option.filter, hq] at h
      · simp [step, hs] at h

/-- P-CREWVIEW-02: and a pick of a listed room on a showing Bevy does ask for it. -/
theorem pick_opens (s : St P) (p : P) (hs : shown s = true) (hp : p ∈ s.enterable) :
    (step s (.pick (some p))).2 = some p := by
  simp [step, hs, hp]

/-- P-CREWVIEW-02: a room opening ends the pick that led to it (no stale "opening its room…"). -/
theorem room_clears_pick (s : St P) (p : P) (e : List P) : (step s (.map (some p) e)).1.picked = none := by
  simp [step]

end CrewView

#print axioms CrewView.three_stays
#print axioms CrewView.failed_for_good
#print axioms CrewView.shown_iff
#print axioms CrewView.open_only_listed
#print axioms CrewView.pick_opens
#print axioms CrewView.room_clears_pick

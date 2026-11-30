/-
Model of `borderStep` and `roomsOpen` in `dashboard/src/components/worldmap/border-state.ts` (D-V3-48 E2):
where a person stands at a Grid's Immigration Center on the map, and which rooms the map may open.
Same states, same branch order. The border's answer is modelled after the TS reader of it has read it (the parse
itself — any HTTP status and body — is covered by the property tests: dashboard/test/border-state.property.test.ts).
Nothing is bounded: any times, any rooms, any event history.

P-IMMMAP-01: the inside opens only on the Grid's own word (a success answer while checking, or pass/check
204 at the Center); any "no" while inside — the pass's time is up, pass/check refused or failed, an inside
read refused — returns to the Center; a room other than the open ones is offered only while inside.
TLA+ leg: N/A (V-9.2) — the reducer is a pure function; the store that calls it holds the state and is
covered by the stateful property test.
-/

namespace ImmigrationMap

inductive Note where
  | none | expired | error
  deriving DecidableEq

inductive St (R : Type) where
  | center (n : Note)
  | checking
  | signin
  | refused (r : R)
  | visitor (exp : Option Nat)
  | citizen

/-- The border's answer, as the TS reader of it reads it. `visitor exp`: B2's visitor answer with a numeric `expires_at`. -/
inductive Answer (R : Type) where
  | citizen
  | visitor (exp : Nat)
  | signin
  | refused (r : R)
  | other

inductive Probe where
  | pass | none | error
  deriving DecidableEq

inductive Ev (R : Type) where
  | present
  | answered (a : Answer R) (now : Nat)
  | probe (p : Probe)
  | tick (now : Nat)
  | insideRefused

variable {R : Type}

/-- `insideOpen`. -/
def isOpen : St R → Bool
  | .visitor _ => true
  | .citizen => true
  | _ => false

/-- `answerState` after the parse: a visitor pass already over is an error (fail-closed). -/
def answerState (now : Nat) : Answer R → St R
  | .citizen => .citizen
  | .visitor exp => if now < exp then .visitor (some exp) else .center .error
  | .signin => .signin
  | .refused r => .refused r
  | .other => .center .error

/-- `borderStep`. -/
def step (s : St R) : Ev R → St R
  | .present =>
      match s with
      | .center _ | .refused _ | .signin => .checking
      | _ => s
  | .answered a now =>
      match s with
      | .checking => answerState now a
      | _ => s
  | .probe .pass =>
      match s with
      | .center _ => .visitor none
      | _ => s
  | .probe p =>
      if isOpen s then .center (if p = .none then .expired else .error) else s
  | .tick now =>
      match s with
      | .visitor (some exp) => if exp ≤ now then .center .expired else s
      | _ => s
  | .insideRefused => if isOpen s then .center .expired else s

/-- The Grid's own word that opens the inside. -/
def opening (s : St R) : Ev R → Prop
  | .answered (.citizen) _ => s = .checking
  | .answered (.visitor exp) now => s = .checking ∧ now < exp
  | .probe .pass => ∃ n, s = .center n
  | _ => False

/-- A "no" while inside. -/
def closing (s : St R) : Ev R → Prop
  | .insideRefused => True
  | .probe p => p ≠ .pass
  | .tick now => ∃ exp, s = .visitor (some exp) ∧ exp ≤ now
  | _ => False

/-- P-IMMMAP-01: the inside opens only on the Grid's word. -/
theorem opens_only_on_word (s : St R) (e : Ev R) (h : isOpen (step s e) = true) (hs : isOpen s = false) :
    opening s e := by
  cases e with
  | present => cases s <;> simp_all [step, isOpen]
  | answered a now =>
      cases s <;> simp_all [step, isOpen]
      cases a with
      | citizen => simp [opening]
      | visitor exp =>
          by_cases hl : now < exp
          · exact ⟨rfl, hl⟩
          · simp_all [answerState, isOpen]
      | signin => simp_all [answerState, isOpen]
      | refused r => simp_all [answerState, isOpen]
      | other => simp_all [answerState, isOpen]
  | probe p =>
      cases p with
      | pass => cases s <;> simp_all [step, isOpen, opening]
      | none => cases s <;> simp_all [step, isOpen]
      | error => cases s <;> simp_all [step, isOpen]
  | tick now =>
      cases s with
      | visitor exp => simp_all [isOpen]
      | _ => simp_all [step, isOpen]
  | insideRefused => cases s <;> simp_all [step, isOpen]

/-- P-IMMMAP-01: any "no" while inside returns to the Center (never a blank view, never still inside). -/
theorem closing_returns_center (s : St R) (e : Ev R) (h : isOpen s = true) (hc : closing s e) :
    ∃ n, step s e = .center n := by
  cases e with
  | insideRefused => exact ⟨.expired, by simp [step, h]⟩
  | probe p =>
      cases p with
      | pass => simp [closing] at hc
      | none => exact ⟨.expired, by simp [step, h]⟩
      | error => exact ⟨.error, by simp [step, h]⟩
  | tick now =>
      obtain ⟨exp, rfl, hle⟩ := hc
      exact ⟨.expired, by simp [step, hle]⟩
  | present => simp [closing] at hc
  | answered a now => simp [closing] at hc

/-- A visitor pass the border has just issued is never already over. -/
theorem fresh_pass_not_over (now exp : Nat) (a : Answer R) (h : step .checking (.answered a now) = .visitor (some exp)) :
    now < exp := by
  cases a with
  | visitor x =>
      by_cases hl : now < x
      · simp [step, answerState, hl] at h; exact h ▸ hl
      · simp [step, answerState, hl] at h
  | _ => simp [step, answerState] at h

/-- No word, no inside: from any closed state, a history with no opening word never opens the inside. -/
theorem closed_without_word (s : St R) (evs : List (Ev R)) (hs : isOpen s = false)
    (hw : ∀ t e, e ∈ evs → isOpen t = false → ¬ opening t e) :
    isOpen (evs.foldl step s) = false := by
  induction evs generalizing s with
  | nil => exact hs
  | cons e rest ih =>
      simp only [List.foldl]
      apply ih
      · cases hstep : isOpen (step s e) with
        | false => rfl
        | true => exact absurd (opens_only_on_word s e hstep hs) (hw s e (by simp) hs)
      · intro t e' he' ht; exact hw t e' (by simp [he']) ht

/-- `roomsOpen`: every listed room while inside; otherwise only the open ones. -/
def rooms [DecidableEq R] (openRooms : List String) (s : St R) (listed : List String) : List String :=
  if isOpen s then listed else listed.filter (fun r => decide (r ∈ openRooms))

theorem rooms_closed_only_open [DecidableEq R] (o : List String) (s : St R) (l : List String) (hs : isOpen s = false)
    (r : String) (h : r ∈ rooms o s l) : r ∈ o ∧ r ∈ l := by
  simp [rooms, hs] at h
  exact ⟨h.2, h.1⟩

theorem rooms_open_all [DecidableEq R] (o : List String) (s : St R) (l : List String) (hs : isOpen s = true) :
    rooms o s l = l := by
  simp [rooms, hs]

end ImmigrationMap

#print axioms ImmigrationMap.opens_only_on_word
#print axioms ImmigrationMap.closing_returns_center
#print axioms ImmigrationMap.fresh_pass_not_over
#print axioms ImmigrationMap.closed_without_word
#print axioms ImmigrationMap.rooms_closed_only_open
#print axioms ImmigrationMap.rooms_open_all

------------------------------ MODULE MapPanHold ------------------------------
(***************************************************************************)
(* Model of the world map's hold-to-repeat arrows (P-MAPCTL-04):           *)
(*                                                                         *)
(*   dashboard/src/components/worldmap/map-pan.ts       PanHold           *)
(*   dashboard/src/components/worldmap/MapPanControls.tsx  who calls it   *)
(*                                                                         *)
(*   Press(d)    a pointer down on arrow d, or the key d going down: one    *)
(*               step now, a timer for Delay; another arrow held is let go *)
(*   Release(d)  the pointer up / cancelled / capture lost, the key up:    *)
(*               lets go only if d is the arrow held                       *)
(*   LetGo       the window loses focus or the page hides, the pad leaves  *)
(*               the page: lets go of whatever is held                     *)
(*   Fire        the clock reaches the timer: one step, the next timer      *)
(*               Repeat later                                              *)
(*   Wait        the clock moves on by one unit (never past a timer due)   *)
(*                                                                         *)
(* P-MAPCTL-04  holding repeats: one step at the press, one more each       *)
(*              Repeat once Delay has passed (StepsMatch); never a step for *)
(*              an arrow not held, and no timer once nothing is held       *)
(*              (NoTimerFree), so letting go stops the map for good.       *)
(*              At most one timer at a time (one variable).                *)
(*                                                                         *)
(* Time is in abstract units (Delay = 5, Repeat = 1 stand for 350 ms and    *)
(* 70 ms); the clock is bounded by MaxTime.                                *)
(***************************************************************************)
EXTENDS Naturals

CONSTANTS Dirs, Delay, Repeat, MaxTime, None

VARIABLES
    now,     \* the clock
    held,    \* the arrow held, or None
    since,   \* when it was pressed
    timer,   \* when the timer fires, or None
    steps,   \* steps taken for the current hold
    last     \* the arrow of the last step taken, or None (history)

vars == <<now, held, since, timer, steps, last>>

StepsAfter(t) == IF t < Delay THEN 1 ELSE 2 + (t - Delay) \div Repeat

Init == now = 0 /\ held = None /\ since = 0 /\ timer = None /\ steps = 0 /\ last = None

Press(d) ==
    /\ held' = d /\ since' = now /\ timer' = now + Delay /\ steps' = 1 /\ last' = d
    /\ UNCHANGED now

Release(d) ==
    /\ IF held = d
         THEN held' = None /\ timer' = None /\ steps' = 0
         ELSE UNCHANGED <<held, timer, steps>>
    /\ UNCHANGED <<now, since, last>>

LetGo ==
    /\ held' = None /\ timer' = None /\ steps' = 0
    /\ UNCHANGED <<now, since, last>>

Fire ==
    /\ timer = now
    /\ steps' = steps + 1 /\ last' = held /\ timer' = now + Repeat
    /\ UNCHANGED <<now, held, since>>

Wait ==
    /\ now < MaxTime
    /\ IF timer = None THEN TRUE ELSE timer > now
    /\ now' = now + 1
    /\ UNCHANGED <<held, since, timer, steps, last>>

Next == (\E d \in Dirs : Press(d) \/ Release(d)) \/ LetGo \/ Fire \/ Wait

Spec == Init /\ [][Next]_vars

TypeOK ==
    /\ now \in 0..MaxTime
    /\ held \in Dirs \cup {None}
    /\ timer \in Nat \cup {None}
    /\ steps \in Nat
    /\ last \in Dirs \cup {None}

\* Nothing held: no timer, so nothing more moves the map.
NoTimerFree == held = None => timer = None

\* While held, the steps taken are exactly the model's count for the time held (once due timers have fired).
StepsMatch == (held # None /\ timer # now) => steps = StepsAfter(now - since)

\* The last step was for the arrow held (while one is held).
StepForHeld == held # None => last = held

\* A held arrow always has its next step booked, never in the past.
TimerBooked == held # None => (timer # None /\ IF timer = None THEN FALSE ELSE timer >= now)

\* Letting go cannot be followed by a step: a step needs a timer, and there is none.
NoStepAfterLetGo == [][held = None => ~ENABLED Fire]_vars
=============================================================================

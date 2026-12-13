--------------------------- MODULE EiaDemand ---------------------------
EXTENDS Integers, FiniteSets

CONSTANTS Samples, AsOf

(* Each sample slot is absent, has a blank CISO reading, has an observed
   CISO reading, or contains a numeric reading from another authority. *)
VARIABLES now, rows, report
Vars == <<now, rows, report>>

HoursPerDay == 24
HoursInWindow == 336
Midnight(h) == h - (h % HoursPerDay)
Observed == {h \in Samples : rows[h] = "ciso" /\ h <= now}
Last(s) == CHOOSE h \in s : \A other \in s : other <= h
Cutoff == Midnight(Last(Observed))
Window == (Cutoff - HoursInWindow)..(Cutoff - 1)
Raw(h) == IF h \in Observed THEN h ELSE -1

Init ==
    /\ now \in AsOf
    /\ rows \in [Samples -> {"absent", "blank", "ciso", "other"}]
    /\ report = [status |-> "pending"]

Select ==
    /\ report.status = "pending"
    /\ report' = IF Observed = {} THEN [status |-> "unavailable"]
                 ELSE IF Observed \cap Window = {} THEN [status |-> "unavailable"]
                 ELSE [status |-> "ready", start |-> Cutoff - HoursInWindow,
                       values |-> [h \in Window |-> Raw(h)]]
    /\ UNCHANGED <<now, rows>>

Next == Select \/ UNCHANGED Vars

(* P-EIA-01 *)
BeforeAnchorDay ==
    report.status # "ready" \/
      LET end == report.start + HoursInWindow IN
        /\ end % HoursPerDay = 0
        /\ end <= now
        /\ \E h \in Observed :
             /\ end <= h /\ h < end + HoursPerDay
             /\ \A o \in Observed : o < end + HoursPerDay

RawHoursOnly ==
    report.status # "ready" \/
      /\ DOMAIN report.values = report.start..(report.start + HoursInWindow - 1)
      /\ \A h \in DOMAIN report.values :
           IF h \in Observed THEN report.values[h] = h
           ELSE report.values[h] = -1
      /\ \E h \in DOMAIN report.values : report.values[h] # -1

Availability ==
    report.status # "unavailable" \/ Observed = {} \/
      LET anchor == Last(Observed) IN
        \A h \in Observed : h < Midnight(anchor) - HoursInWindow \/ h >= Midnight(anchor)
=========================================================================

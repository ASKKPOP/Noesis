------------------------------ MODULE Court ------------------------------
(* D-POL-02/03 (operator 2026-12-04). Model of grid/src/court/court-service.ts + court-store.ts and
   grid/src/police/police-law.ts. One charge; its trial case and, after a conviction, its appeal case.
   The draw is modelled as ANY choice of the right size from the eligible Nous minus the excluded,
   so every possible jury (every seed) is checked. Votes are sealed; a case is decided at its
   deadline or once every juror voted.
   P-POLICE-06: officers change only by an enacted officer act; only an eligible Nous is appointed.
   P-COURT-01: a jury is drawn only from eligible Nous minus the accused, the complainant, every
               active officer and (appeal) the first jury; its size is min(target, eligible) >= MinJury.
   P-COURT-02: only a drawn juror votes, once, while the case is voting and before its deadline.
   P-COURT-03: the charge leaves 'filed' only by its trial's verdict, which follows the rule.
   P-COURT-04: every case that is voting is eventually decided (liveness; fairness on the clock and the sweep).
   P-COURT-05: the appeal jury shares no juror with the first jury; its outcome follows the rule.
   P-COURT-06 (secrecy) is about what routes show, not about state: checked by the property test. *)
EXTENDS Naturals, FiniteSets

CONSTANTS Nous, Person, Accused, Complainant, TrialTarget, AppealTarget, MinJury, Dynamic, Candidates
\* Dynamic: the Nous (and the person) whose citizenship changes in the run; the rest are citizens from the start.
\* Candidates: the Nous an officer act may name.
ASSUME Accused \in Nous /\ Complainant \in Nous /\ Accused # Complainant /\ Dynamic \subseteq Nous \cup {Person} /\ Candidates \subseteq Nous \cup {Person}
Kinds == {"trial", "appeal"}
NONE == "none"
TrialVotes == {"guilty", "not_guilty"}
AppealVotes == {"overturn", "uphold"}

VARIABLES citizen, officers, status, jury, vote, late, outcome, excl, charge, appeal

vars == <<citizen, officers, status, jury, vote, late, outcome, excl, charge, appeal>>

Target(k) == IF k = "trial" THEN TrialTarget ELSE AppealTarget
Choices(k) == IF k = "trial" THEN TrialVotes ELSE AppealVotes
Min(a, b) == IF a < b THEN a ELSE b

TypeOK ==
    /\ citizen \in [Nous \cup {Person} -> BOOLEAN]
    /\ officers \subseteq Nous
    /\ status \in [Kinds -> {"none", "pending", "voting", "decided"}]
    /\ jury \in [Kinds -> SUBSET Nous]
    /\ vote \in [Kinds -> [Nous -> TrialVotes \cup AppealVotes \cup {NONE}]]
    /\ late \in [Kinds -> BOOLEAN]
    /\ outcome \in [Kinds -> {"none", "convicted", "acquitted", "overturned", "upheld"}]
    /\ excl \in [Kinds -> SUBSET Nous]
    /\ charge \in {"filed", "convicted", "acquitted"}
    /\ appeal \in {"none", "pending", "overturned", "upheld"}

Init ==
    /\ citizen = [n \in Nous \cup {Person} |-> n \notin Dynamic]
    /\ officers = {}
    /\ status = [k \in Kinds |-> "none"]
    /\ jury = [k \in Kinds |-> {}]
    /\ vote = [k \in Kinds |-> [n \in Nous |-> NONE]]
    /\ late = [k \in Kinds |-> FALSE]
    /\ outcome = [k \in Kinds |-> "none"]
    /\ excl = [k \in Kinds |-> {}]
    /\ charge = "filed"
    /\ appeal = "none"

\* A Nous or the person becomes a citizen, or is frozen / unfrozen (eligibility changes over time).
SetCitizen(n, b) == citizen' = [citizen EXCEPT ![n] = b] /\ UNCHANGED <<officers, status, jury, vote, late, outcome, excl, charge, appeal>>

\* police-law.ts: an ENACTED appoint act appoints an eligible Nous; a remove act removes. No other way.
EnactAppoint(n) ==
    /\ n \in Nous /\ citizen[n] /\ n \notin officers
    /\ officers' = officers \cup {n}
    /\ UNCHANGED <<citizen, status, jury, vote, late, outcome, excl, charge, appeal>>
EnactRemove(n) ==
    /\ n \in officers /\ officers' = officers \ {n}
    /\ UNCHANGED <<citizen, status, jury, vote, late, outcome, excl, charge, appeal>>

OpenTrial == status["trial"] = "none" /\ status' = [status EXCEPT !["trial"] = "pending"]
    /\ UNCHANGED <<citizen, officers, jury, vote, late, outcome, excl, charge, appeal>>

\* An appeal of an executed sanction: only after the charge was convicted.
OpenAppeal == charge = "convicted" /\ status["appeal"] = "none"
    /\ status' = [status EXCEPT !["appeal"] = "pending"] /\ appeal' = "pending"
    /\ UNCHANGED <<citizen, officers, jury, vote, late, outcome, excl, charge>>

ExcludedNow(k) == officers \cup {Accused, Complainant} \cup (IF k = "appeal" THEN jury["trial"] ELSE {})
EligibleNow(k) == {n \in Nous : citizen[n]} \ ExcludedNow(k)

\* tryDraw: any jury of the right size from the eligible minus the excluded (every seed).
Draw(k, J) ==
    /\ status[k] = "pending"
    /\ Cardinality(EligibleNow(k)) >= MinJury
    /\ J \subseteq EligibleNow(k) /\ Cardinality(J) = Min(Target(k), Cardinality(EligibleNow(k)))
    /\ status' = [status EXCEPT ![k] = "voting"] /\ jury' = [jury EXCEPT ![k] = J]
    /\ excl' = [excl EXCEPT ![k] = ExcludedNow(k)]
    /\ UNCHANGED <<citizen, officers, vote, late, outcome, charge, appeal>>

\* castVote: a drawn juror, once, while voting and before the deadline.
Vote(k, n, v) ==
    /\ status[k] = "voting" /\ ~late[k] /\ n \in jury[k] /\ vote[k][n] = NONE /\ v \in Choices(k)
    /\ vote' = [vote EXCEPT ![k][n] = v]
    /\ UNCHANGED <<citizen, officers, status, jury, late, outcome, excl, charge, appeal>>

\* The clock passes the case's deadline.
Deadline(k) == status[k] = "voting" /\ ~late[k] /\ late' = [late EXCEPT ![k] = TRUE]
    /\ UNCHANGED <<citizen, officers, status, jury, vote, outcome, excl, charge, appeal>>

Cast(k) == {n \in jury[k] : vote[k][n] # NONE}
For(k) == {n \in jury[k] : vote[k][n] \in {"guilty", "overturn"}}
Rule(k) == IF k = "trial"
           THEN IF Cardinality(Cast(k)) >= MinJury /\ 3 * Cardinality(For(k)) >= 2 * Cardinality(Cast(k)) THEN "convicted" ELSE "acquitted"
           ELSE IF Cardinality(Cast(k)) >= MinJury /\ 2 * Cardinality(For(k)) >= Cardinality(Cast(k)) THEN "overturned" ELSE "upheld"

\* maybeDecide (in the sweep): at the deadline or once every juror voted; the subject follows.
Decide(k) ==
    /\ status[k] = "voting" /\ (late[k] \/ Cast(k) = jury[k])
    /\ status' = [status EXCEPT ![k] = "decided"] /\ outcome' = [outcome EXCEPT ![k] = Rule(k)]
    /\ IF k = "trial" THEN charge' = Rule(k) /\ UNCHANGED appeal ELSE appeal' = Rule(k) /\ UNCHANGED charge
    /\ UNCHANGED <<citizen, officers, jury, vote, late, excl>>

Next ==
    \/ \E n \in Dynamic, b \in BOOLEAN : SetCitizen(n, b)
    \/ \E n \in Candidates : EnactAppoint(n) \/ EnactRemove(n)
    \/ OpenTrial \/ OpenAppeal
    \/ \E k \in Kinds, J \in SUBSET Nous : Draw(k, J)
    \/ \E k \in Kinds, n \in Nous, v \in TrialVotes \cup AppealVotes : Vote(k, n, v)
    \/ \E k \in Kinds : Deadline(k) \/ Decide(k)

Spec == Init /\ [][Next]_vars /\ \A k \in Kinds : WF_vars(Deadline(k)) /\ WF_vars(Decide(k))

\* P-POLICE-06 (a person is never an officer; an officer was eligible when appointed: see EnactAppoint)
OfficersAreNous == officers \subseteq Nous
\* P-COURT-01
JuryDrawnRight == \A k \in Kinds : status[k] \in {"voting", "decided"} =>
    /\ jury[k] \cap excl[k] = {}
    /\ {Accused, Complainant} \subseteq excl[k]
    /\ Cardinality(jury[k]) >= MinJury /\ Cardinality(jury[k]) <= Target(k)
    /\ Person \notin jury[k]
\* P-COURT-02
OnlyJurorsVote == \A k \in Kinds, n \in Nous : vote[k][n] # NONE => n \in jury[k] /\ vote[k][n] \in Choices(k)
\* P-COURT-03
ChargeByVerdict == /\ charge # "filed" => status["trial"] = "decided" /\ charge = outcome["trial"]
                   /\ status["trial"] = "decided" => outcome["trial"] = Rule("trial")
\* P-COURT-05
AppealDisjoint == status["appeal"] \in {"voting", "decided"} => jury["appeal"] \cap jury["trial"] = {}
AppealByRule == status["appeal"] = "decided" => outcome["appeal"] = Rule("appeal") /\ appeal = outcome["appeal"]
\* P-COURT-04 (liveness)
VotingEndsDecided == \A k \in Kinds : status[k] = "voting" ~> status[k] = "decided"
=============================================================================

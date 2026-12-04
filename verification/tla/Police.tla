------------------------------ MODULE Police ------------------------------
(* D-POL-01 (operator 2026-12-04, "build police role with crew"; overturns D-SEC-07).
   Model of grid/src/api/routes/police.ts + market.ts (/police/investigate) + grid/src/police/police-store.ts.
   The Polis appoints and removes Police officers by an active law; only an active officer opens an
   investigation, files a charge or executes a sanction; the Government convicts; a sanction is
   executed at most once, with the convicted kind. A complaint is open to every citizen.
   Execution is two steps, as in the route: CheckConvicted reads the charge (getCharge), then
   Claim runs recordSanction's transaction, which re-checks 'convicted' atomically. Any number of
   executions may be between the two steps at once.
   P-POLICE-01: every investigation, charge and sanction was made by a caller who was an active officer then.
   P-POLICE-02: officers are only ever eligible Nous (active, unfrozen Civic-DID of this Grid; never a
                person), and only the Polis changes the set, each time by an enacted law.
   Since D-POL-02/03 (2026-12-04) the caller "gov" stands for an ENACTED Polis vote (police-law.ts) and
   Convict for a jury verdict (court/); both are modelled in detail in Court.tla.
   P-POLICE-03: every charge cites an investigation that was open and is about the charged accused.
   P-POLICE-04: at most one sanction per charge, only on a convicted charge, of the convicted kind.
   P-POLICE-05: a complaint never needs an officer (any citizen files one). *)
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS Nous, People, Eligible, Charges, Kinds, MaxInv, MaxComplaints
\* Eligible: the Nous with an active, unfrozen Civic-DID here. People can call routes but are never eligible.
ASSUME Eligible \subseteq Nous
Callers == Nous \cup People \cup {"gov"}
Accusable == Nous
NONE == "none"

VARIABLES officers, lawActive, complaints, invs, charge, sanctions, pending, polisActs, acts

vars == <<officers, lawActive, complaints, invs, charge, sanctions, pending, polisActs, acts>>

\* A charge's record: status, accused, kind, the investigation it cites.
ChargeRec == [status : {"none", "filed", "convicted", "acquitted", "executed"},
              accused : Accusable \cup {NONE}, kind : Kinds \cup {NONE}, inv : Nat]

TypeOK ==
    /\ officers \subseteq Nous \cup People
    /\ lawActive \in BOOLEAN
    /\ complaints \subseteq [by : Callers, accused : Accusable, open : BOOLEAN]
    /\ invs \in Seq([accused : Accusable, open : BOOLEAN])
    /\ charge \in [Charges -> ChargeRec]
    /\ sanctions \subseteq [charge : Charges, kind : Kinds, by : Callers]
    /\ pending \subseteq [by : Callers, charge : Charges, officer : BOOLEAN]
    /\ polisActs \subseteq [by : Callers, law : BOOLEAN]
    /\ acts \subseteq [what : {"investigate", "charge", "execute"}, by : Callers, officer : BOOLEAN]

Init ==
    /\ officers = {}
    /\ lawActive = TRUE
    /\ complaints = {}
    /\ invs = <<>>
    /\ charge = [c \in Charges |-> [status |-> "none", accused |-> NONE, kind |-> NONE, inv |-> 0]]
    /\ sanctions = {}
    /\ pending = {}
    /\ polisActs = {}
    /\ acts = {}

\* The Polis enacts or repeals the law an appointment would cite.
LawChange == lawActive' = ~lawActive /\ UNCHANGED <<officers, complaints, invs, charge, sanctions, pending, polisActs, acts>>

\* POST /police/officers (government_only): an active law, an eligible Nous, not already an officer.
Appoint(caller, n) ==
    /\ caller = "gov" /\ lawActive /\ n \in Eligible /\ n \notin officers
    /\ officers' = officers \cup {n}
    /\ polisActs' = polisActs \cup {[by |-> caller, law |-> lawActive]}
    /\ UNCHANGED <<lawActive, complaints, invs, charge, sanctions, pending, acts>>

\* POST /police/officers/:did/remove (government_only): an active law, an active officer.
Remove(caller, n) ==
    /\ caller = "gov" /\ lawActive /\ n \in officers
    /\ officers' = officers \ {n}
    /\ polisActs' = polisActs \cup {[by |-> caller, law |-> lawActive]}
    /\ UNCHANGED <<lawActive, complaints, invs, charge, sanctions, pending, acts>>

\* POST /police/complaint: any citizen (a Nous), no officer needed (P-POLICE-05).
FileComplaint(caller, a) ==
    /\ caller \in Nous /\ a # caller /\ Cardinality(complaints) < MaxComplaints
    /\ complaints' = complaints \cup {[by |-> caller, accused |-> a, open |-> TRUE]}
    /\ UNCHANGED <<officers, lawActive, invs, charge, sanctions, pending, polisActs, acts>>

\* POST /police/complaint/:id/investigate and /police/investigate: an active officer, a filed complaint.
OpenInvestigation(caller, cp) ==
    /\ caller \in officers
    /\ cp \in complaints /\ cp.open /\ Len(invs) < MaxInv
    /\ complaints' = (complaints \ {cp}) \cup {[cp EXCEPT !.open = FALSE]}
    /\ invs' = Append(invs, [accused |-> cp.accused, open |-> TRUE])
    /\ acts' = acts \cup {[what |-> "investigate", by |-> caller, officer |-> caller \in officers]}
    /\ UNCHANGED <<officers, lawActive, charge, sanctions, pending, polisActs>>

CloseInvestigation(i) ==
    /\ i \in 1..Len(invs) /\ invs[i].open
    /\ invs' = [invs EXCEPT ![i].open = FALSE]
    /\ UNCHANGED <<officers, lawActive, complaints, charge, sanctions, pending, polisActs, acts>>

\* POST /police/charge: an active officer; the investigation exists, is open, and is about `a`.
FileCharge(caller, c, i, a, k) ==
    /\ caller \in officers
    /\ charge[c].status = "none"
    /\ i \in 1..Len(invs) /\ invs[i].open /\ invs[i].accused = a
    /\ charge' = [charge EXCEPT ![c] = [status |-> "filed", accused |-> a, kind |-> k, inv |-> i]]
    /\ acts' = acts \cup {[what |-> "charge", by |-> caller, officer |-> caller \in officers]}
    /\ UNCHANGED <<officers, lawActive, complaints, invs, sanctions, pending, polisActs>>

\* POST /police/charge/:id/convict (government_only): filed -> convicted | acquitted.
Convict(caller, c, v) ==
    /\ caller = "gov" /\ charge[c].status = "filed"
    /\ charge' = [charge EXCEPT ![c].status = IF v THEN "convicted" ELSE "acquitted"]
    /\ UNCHANGED <<officers, lawActive, complaints, invs, sanctions, pending, polisActs, acts>>

\* execute-sanction, step 1: requireOfficer + getCharge sees 'convicted'.
CheckConvicted(caller, c) ==
    /\ caller \in officers /\ charge[c].status = "convicted"
    /\ pending' = pending \cup {[by |-> caller, charge |-> c, officer |-> caller \in officers]}
    /\ UNCHANGED <<officers, lawActive, complaints, invs, charge, sanctions, polisActs, acts>>

\* execute-sanction, step 2: recordSanction's transaction claims 'convicted' -> 'executed' or fails (409).
Claim(p) ==
    /\ p \in pending
    /\ pending' = pending \ {p}
    /\ IF charge[p.charge].status = "convicted"
       THEN /\ charge' = [charge EXCEPT ![p.charge].status = "executed"]
            /\ sanctions' = sanctions \cup {[charge |-> p.charge, kind |-> charge[p.charge].kind, by |-> p.by]}
            /\ acts' = acts \cup {[what |-> "execute", by |-> p.by, officer |-> p.officer]}
       ELSE UNCHANGED <<charge, sanctions, acts>>
    /\ UNCHANGED <<officers, lawActive, complaints, invs, polisActs>>

Next ==
    \/ LawChange
    \/ \E caller \in Callers, n \in Nous \cup People : Appoint(caller, n) \/ Remove(caller, n)
    \/ \E caller \in Callers, a \in Accusable : FileComplaint(caller, a)
    \/ \E caller \in Callers, cp \in complaints : OpenInvestigation(caller, cp)
    \/ \E i \in 1..Len(invs) : CloseInvestigation(i)
    \/ \E caller \in Callers, c \in Charges, i \in 1..MaxInv, a \in Accusable, k \in Kinds : FileCharge(caller, c, i, a, k)
    \/ \E caller \in Callers, c \in Charges, v \in BOOLEAN : Convict(caller, c, v)
    \/ \E caller \in Callers, c \in Charges : CheckConvicted(caller, c)
    \/ \E p \in pending : Claim(p)

Spec == Init /\ [][Next]_vars

\* P-POLICE-01: an act's `officer` is whether its caller was an active officer when the route
\* checked (for an execution: at requireOfficer, before the claim; an officer removed between the
\* check and the claim finishes that one execution, as any request already authorised does).
OnlyOfficersAct == \A x \in acts : x.officer
\* P-POLICE-02
OfficersEligible == officers \subseteq Eligible
OnlyPolisByLaw == \A x \in polisActs : x.by = "gov" /\ x.law
\* P-POLICE-03
ChargesFounded == \A c \in Charges : charge[c].status # "none" =>
    /\ charge[c].inv \in 1..Len(invs)
    /\ invs[charge[c].inv].accused = charge[c].accused
\* P-POLICE-04
AtMostOneSanction == \A s1, s2 \in sanctions : s1.charge = s2.charge => s1 = s2
SanctionOnlyConvicted == \A s \in sanctions : charge[s.charge].status = "executed" /\ s.kind = charge[s.charge].kind
ExecutedHasSanction == \A c \in Charges : charge[c].status = "executed" => \E s \in sanctions : s.charge = c
\* P-POLICE-05: complaints come from citizens; FileComplaint has no officer guard. That a complaint
\* is reachable with no officer at all is checked by PoliceComplaintOpen.cfg, whose invariant
\* NoComplaintWithoutOfficer TLC must report VIOLATED.
ComplaintsByCitizens == \A cp \in complaints : cp.by \in Nous
NoComplaintWithoutOfficer == complaints = {} \/ officers # {}
=============================================================================

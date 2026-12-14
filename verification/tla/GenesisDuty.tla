------------------------- MODULE GenesisDuty -------------------------
EXTENDS Naturals, FiniteSets
CONSTANTS Founders, Checks, TTL
Queues == {"registrations","inspections","support","clock"}
Focus == Queues \cup {"idle","hold"}
Inputs == Focus \cup {"approve","other"}
\* One founder slot, with competing senders. Other slots cannot grant authority.
VARIABLES owner, serial, age, open, pending, report, elapsed, valid, direct, available
vars == <<owner,serial,age,open,pending,report,elapsed,valid,direct,available>>

Init == /\ owner \in Founders /\ serial = 0 /\ age = TTL
        /\ open = {} /\ pending = FALSE /\ report = "hold" /\ elapsed = TTL
        /\ valid = TRUE /\ direct = TRUE /\ available \in BOOLEAN

ReadWork == /\ serial < Checks /\ (~pending \/ age = TTL)
            /\ serial' = serial + 1 /\ pending' = TRUE /\ age' = 0
            /\ open' \in SUBSET Queues
            /\ UNCHANGED <<owner,report,elapsed,valid,direct,available>>

Acceptable(f) == f = "hold" \/ IF open = {} THEN f = "idle" ELSE f \in open
\* P-GOPS-01 Issuer and assignment must both match. Expiration closes the window.
Complete(who,id,f) ==
    /\ who = owner /\ pending /\ age < TTL /\ id = serial /\ Acceptable(f)
    /\ report' = f /\ elapsed' = 0 /\ pending' = FALSE
    /\ valid' = (pending /\ who = owner /\ id = serial /\ age < TTL /\ Acceptable(f))
    /\ UNCHANGED <<owner,serial,age,open,direct,available>>

Advance(t) == IF t < TTL THEN t+1 ELSE TTL
Minute == /\ age' = Advance(age) /\ elapsed' = Advance(elapsed)
          /\ UNCHANGED <<owner,serial,open,pending,report,valid,direct,available>>
\* P-GOPS-04 The authorized System page renders even if its overview fails.
Render == /\ available' \in BOOLEAN /\ direct' = TRUE
          /\ UNCHANGED <<owner,serial,age,open,pending,report,elapsed,valid>>
Next == ReadWork \/ Minute \/ Render \/
        (\E who \in Founders \cup {"outsider"}, id \in 0..Checks, f \in Inputs : Complete(who,id,f))

TypeOK == /\ owner \in Founders /\ serial \in 0..Checks /\ age \in 0..TTL
          /\ open \subseteq Queues /\ pending \in BOOLEAN /\ report \in Inputs
          /\ elapsed \in 0..TTL /\ valid \in BOOLEAN /\ direct \in BOOLEAN /\ available \in BOOLEAN
CurrentOnce == valid
\* P-GOPS-02 At three one-minute intervals even the last successful report goes stale.
Active == available /\ report # "hold" /\ elapsed < TTL
Fresh == Active => elapsed < TTL /\ report \in Queues \cup {"idle"} /\ available
\* P-GOPS-03 All choices are advisory. Empty demand never needs model output.
Advisory == /\ report \in Focus
            /\ \A f \in Inputs : Acceptable(f) => (f = "hold" \/ f \in open \/ (f = "idle" /\ open = {}))
DirectAccess == direct
=======================================================================

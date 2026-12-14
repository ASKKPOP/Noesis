--------------------- MODULE BrainRegistrationRenewal ----------------------
EXTENDS Naturals
CONSTANTS Term, Window, EndTime
VARIABLES now, expires, key, status, pending, safe, extended, base
vars == <<now, expires, key, status, pending, safe, extended, base>>
States == {"live", "frozen", "revoked", "inactive"}
\* Abstract calendar months as a term strictly longer than the renewal window.
\* Key is a generation. A pending proof records the generation observed at verification.
Init == /\ now = 0 /\ expires = Window+1 /\ key = 0 /\ status = "live"
        /\ pending = [key |-> 2, until |-> 0, owner |-> FALSE]
        /\ safe = TRUE /\ extended = FALSE /\ base = expires
Time == /\ now < EndTime /\ now' = now+1
        /\ UNCHANGED <<expires,key,status,pending,safe,extended,base>>
Status == /\ (status = "revoked" => status' = "revoked")
          /\ status' \in States /\ UNCHANGED <<now,expires,key,pending,safe,extended,base>>
Rotate == /\ status = "live" /\ key = 0 /\ key' = 1
          /\ UNCHANGED <<now,expires,status,pending,safe,extended,base>>
Observe(k,t,owner) == /\ pending' = [key |-> k, until |-> t, owner |-> owner]
                      /\ UNCHANGED <<now,expires,key,status,safe,extended,base>>
Bound == status = "live" /\ pending.owner /\ pending.key = key /\ now < pending.until
WindowOpen == now < expires /\ expires <= now+Window
\* P-BREN-01 Current owner, key, membership, and bearer lifetime at commit.
\* P-BREN-02 Only an unexpired term approaching expiry advances once to one full term.
Renew == /\ Bound /\ WindowOpen
         /\ safe' = Bound /\ extended' = TRUE /\ base' = now
         /\ expires' = now+Term
         /\ UNCHANGED <<now,key,status,pending>>
Next == Time \/ Status \/ Rotate \/ Renew \/
        (\E k \in 0..2, t \in 0..(EndTime+1), o \in BOOLEAN : Observe(k,t,o))
OnlyCurrent == safe
ExactTerm == extended => expires = base+Term
WindowClosedOnRenewal == (extended /\ now = base) => expires > now+Window
=============================================================================

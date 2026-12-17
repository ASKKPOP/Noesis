---- MODULE ReadPace ----
EXTENDS Naturals
\* One identity; quantized time per state with 5 units for a normal
\* interval and 24 for provider backoff. Restart preserves the clock.
VARIABLES now, due, previous, allowed, busy, reserved
vars == <<now,due,previous,allowed,reserved>>
Init == now=0 /\ due=0 /\ previous=0 /\ allowed=TRUE /\ busy=FALSE /\ reserved=FALSE
Try ==
  /\ allowed' \in BOOLEAN
  /\ busy' \in BOOLEAN
  /\ reserved' = (allowed' /\ ~busy' /\ now >= due)
  /\ previous'=due
  /\ due'=IF reserved' THEN now+5 ELSE due
  /\ UNCHANGED now
RateLimit == /\ reserved /\ due'=now+24 /\ previous'=due
             /\ reserved'=FALSE /\ UNCHANGED <<now,allowed,busy>>
Advance == /\ now<30 /\ now'=now+1 /\ reserved'=FALSE
           /\ UNCHANGED <<due,previous,allowed,busy>>
Restart == /\ reserved'=FALSE /\ UNCHANGED <<now,due,previous,allowed,busy>>
Next == Try \/ RateLimit \/ Advance \/ Restart
Spec == Init /\ [][Next]_vars
TypeOK == now \in 0..30 /\ due \in 0..54 /\ previous \in 0..54
          /\ allowed \in BOOLEAN /\ busy \in BOOLEAN /\ reserved \in BOOLEAN
\* P-READPACE-01
AuthorizedDue == reserved => (allowed /\ now>=previous /\ due=now+5)
\* P-READPACE-02. No Grid tick in this model. Local work can be reserved only when idle.
IdleOnly == reserved => ~busy
====

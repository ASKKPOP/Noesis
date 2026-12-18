---- MODULE DirectRead ----
EXTENDS Naturals
CONSTANT Last
VARIABLES now, due, before, provider, flags, attempted, reserved
vars == <<now,due,before,provider,flags,attempted,reserved>>
Providers == {"openai","omlx","other"}
Required == {"joined","automatic","enabled","current","idle"}
Direct(p) == p \in {"openai","omlx"}
Init == /\ now=0 /\ due=0 /\ before=0
        /\ provider="openai" /\ flags={} /\ attempted=FALSE /\ reserved=FALSE
Try == /\ provider' \in Providers /\ flags' \in SUBSET Required
       /\ attempted'=TRUE /\ before'=due
       /\ reserved'=(Direct(provider') /\ flags'=Required /\ now>=due)
       /\ due'=IF reserved' THEN now+2 ELSE due
       /\ UNCHANGED now
Advance == /\ now<Last /\ now'=now+1 /\ attempted'=FALSE /\ reserved'=FALSE
           /\ UNCHANGED <<due,before,provider,flags>>
Restart == /\ attempted'=FALSE /\ reserved'=FALSE /\ UNCHANGED <<now,due,before,provider,flags>>
Next == Try \/ Advance \/ Restart
Spec == Init /\ [][Next]_vars
TypeOK == now \in 0..Last /\ due \in 0..(Last+2) /\ before \in 0..(Last+2)
          /\ provider \in Providers /\ flags \subseteq Required /\ attempted \in BOOLEAN /\ reserved \in BOOLEAN
\* P-DIRECTREAD-01: both direct providers are eligible without extension tools.
DirectAvailability == attempted =>
  (reserved <=> (provider \in {"openai","omlx"} /\ flags=Required /\ now>=before))
Cadence == reserved => due=now+2
====

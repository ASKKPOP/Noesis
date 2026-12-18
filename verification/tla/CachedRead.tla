---- MODULE CachedRead ----
EXTENDS Naturals
VARIABLES now, provider, waiting, allowed, due, reviewed, saved, before
Sources == {1, 2}
vars == <<now,provider,waiting,allowed,due,reviewed,saved,before>>
Init == now=0 /\ provider=0 /\ waiting=FALSE /\ allowed=TRUE /\ due=0
        /\ reviewed={} /\ saved=0 /\ before={}
Result ==
  /\ now >= provider
  /\ waiting' \in BOOLEAN
  /\ provider'=now + (IF waiting' THEN 6 ELSE 2)
  /\ saved'=0 /\ before'=reviewed
  /\ UNCHANGED <<now,allowed,due,reviewed>>
Screen ==
  /\ waiting /\ allowed /\ now >= due
  /\ saved' \in Sources \ reviewed
  /\ before'=reviewed /\ reviewed'=reviewed \cup {saved'} /\ due'=now+2
  /\ UNCHANGED <<now,provider,waiting,allowed>>
Advance == now<10 /\ now'=now+1 /\ saved'=0 /\ before'=reviewed
           /\ UNCHANGED <<provider,waiting,allowed,due,reviewed>>
Permission == allowed' \in BOOLEAN /\ saved'=0 /\ before'=reviewed
              /\ UNCHANGED <<now,provider,waiting,due,reviewed>>
Next == Result \/ Screen \/ Advance \/ Permission
Spec == Init /\ [][Next]_vars
TypeOK == /\ reviewed \subseteq Sources /\ before \subseteq Sources
          /\ saved \in Sources \cup {0} /\ waiting \in BOOLEAN /\ allowed \in BOOLEAN
          /\ now \in 0..10 /\ provider \in 0..16 /\ due \in 0..12
\* P-CACHEDREAD-01
OnceAndAuthorized == saved # 0 => allowed /\ waiting /\ saved \notin before /\ reviewed=before \cup {saved}
====

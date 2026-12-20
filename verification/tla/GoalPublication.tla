------------------------- MODULE GoalPublication -------------------------
EXTENDS Naturals, FiniteSets, TLC
CONSTANT Keys, Days, Bodies
VARIABLES mode, day, approvals, revoked, records, owner, member, source, current, policy, last,
          localSaved, localRevoked, goalCurrent, scopeCurrent, localState
Vars==<<mode,day,approvals,revoked,records,owner,member,source,current,policy,last,
       localSaved,localRevoked,goalCurrent,scopeCurrent,localState>>
G==<<day,approvals,revoked,records,owner,member,source,current,policy,last>>
L==<<localSaved,localRevoked,goalCurrent,scopeCurrent,localState>>
Init==
 /\ mode \in {"grid","local"}
 /\ day=0 /\ approvals={} /\ revoked={} /\ records={}
 /\ owner=TRUE /\ member=TRUE /\ source=TRUE /\ current=TRUE /\ policy=TRUE /\ last=0
 /\ localSaved=FALSE /\ localRevoked=FALSE /\ goalCurrent=TRUE /\ scopeCurrent=TRUE /\ localState="none"
Eligible(k)==k \in approvals /\ k \notin revoked /\ owner /\ member /\ source /\ current /\ policy
Sent(k)==\E r \in records:r.key=k
Approve(k)==
 /\ owner /\ source /\ current /\ policy /\ member /\ k \notin revoked
 /\ approvals'=approvals\cup{k} /\ last'=0
 /\ UNCHANGED <<day,revoked,records,owner,member,source,current,policy>>
Revoke(k)==
 /\ k \in approvals /\ revoked'=revoked\cup{k} /\ last'=0
 /\ UNCHANGED <<day,approvals,records,owner,member,source,current,policy>>
Environment==
 /\ day'\in Days /\ day' >= day /\ owner'\in BOOLEAN /\ member'\in BOOLEAN
 /\ source'\in BOOLEAN /\ current'\in BOOLEAN /\ policy'\in BOOLEAN /\ last'=0
 /\ UNCHANGED <<approvals,revoked,records>>
Publish(k,b,exact)==
 /\ Eligible(k) /\ exact /\ ~Sent(k)
 /\ ~\E r \in records: r.day=day \/ r.body=b
 /\ records'=records\cup{[key|->k,day|->day,body|->b]}
 /\ last'=k
 /\ UNCHANGED <<day,approvals,revoked,owner,member,source,current,policy>>
Replay(k,exact)==
 /\ Sent(k) /\ exact /\ last'=0
 /\ UNCHANGED <<day,approvals,revoked,records,owner,member,source,current,policy>>
GridStep==
 /\ mode="grid"
 /\ (Environment \/ (\E k\in Keys: Approve(k) \/ Revoke(k))
      \/ (\E k\in Keys,b\in Bodies,exact\in BOOLEAN: Publish(k,b,exact))
      \/ (\E k\in Keys,exact\in BOOLEAN: Replay(k,exact)))
 /\ UNCHANGED <<mode,L>>
LocalView(saved,r,g,s)==IF ~saved THEN "none" ELSE IF r THEN "revoked" ELSE IF g /\ s THEN "draft" ELSE "held"
LocalSave==
 /\ goalCurrent /\ scopeCurrent /\ localSaved'=TRUE
 /\ localState'=LocalView(TRUE,localRevoked,goalCurrent,scopeCurrent)
 /\ UNCHANGED <<localRevoked,goalCurrent,scopeCurrent>>
LocalRevoke==
 /\ localSaved /\ localRevoked'=TRUE /\ localState'="revoked"
 /\ UNCHANGED <<localSaved,goalCurrent,scopeCurrent>>
LocalEnvironment==
 /\ goalCurrent'\in BOOLEAN /\ scopeCurrent'\in BOOLEAN
 /\ localState'=LocalView(localSaved,localRevoked,goalCurrent',scopeCurrent')
 /\ UNCHANGED <<localSaved,localRevoked>>
LocalStep== /\ mode="local" /\ (LocalSave \/ LocalRevoke \/ LocalEnvironment) /\ UNCHANGED <<mode,G>>
Next==GridStep \/ LocalStep
Spec==Init /\ [][Next]_Vars
\* P-GOALPUBLISH-01: every fresh publication has exact current authorization.
GrantSafety==last#0 => Eligible(last)
\* P-GOALPUBLISH-02: at most one receipt per key, day and body.
NoDuplicate== /\ Cardinality(records)=Cardinality({r.key:r\in records})
              /\ Cardinality(records)=Cardinality({r.day:r\in records})
              /\ Cardinality(records)=Cardinality({r.body:r\in records})
\* P-GOALPUBLISH-03: a stale goal or scope holds the private draft; revoked stays revoked.
DraftSafety== /\ (localState="draft" => localSaved /\ ~localRevoked /\ goalCurrent /\ scopeCurrent)
             /\ (localRevoked => localState="revoked")
==========================================================================

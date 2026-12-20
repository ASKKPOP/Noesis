------------------------- MODULE GoalSharingConsent -------------------------
EXTENDS Naturals,TLC
CONSTANT MaxTick,Exp
VARIABLES now,scope,goal,ready,projection,state,sent,receipt,grant,sameGrant,revoked,lastSend,lastRevoke
Vars==<<now,scope,goal,ready,projection,state,sent,receipt,grant,sameGrant,revoked,lastSend,lastRevoke>>
Init==
 /\ now=0 /\ scope=TRUE /\ goal=TRUE /\ ready=FALSE /\ projection=TRUE
 /\ state="staged" /\ sent=0 /\ receipt=FALSE /\ grant=FALSE /\ sameGrant=TRUE
 /\ revoked=FALSE /\ lastSend=FALSE /\ lastRevoke=FALSE
Allowed==ready /\ scope /\ goal /\ projection /\ now<Exp
Env==
 /\ now'\in 0..MaxTick /\ now'>=now
 /\ scope'\in BOOLEAN /\ goal'\in BOOLEAN /\ ready'\in BOOLEAN /\ projection'\in BOOLEAN /\ sameGrant'\in BOOLEAN
 /\ lastSend'=FALSE /\ lastRevoke'=FALSE
 /\ UNCHANGED <<state,sent,receipt,grant,revoked>>
Send==
 /\ state="staged" /\ Allowed
 /\ state'="pending" /\ sent'=sent+1 /\ lastSend'=TRUE /\ grant'=TRUE /\ lastRevoke'=FALSE
 /\ UNCHANGED <<now,scope,goal,ready,projection,receipt,sameGrant,revoked>>
Acknowledge(exact)==
 /\ state="pending" /\ exact
 /\ state'="confirmed" /\ receipt'=TRUE /\ lastSend'=FALSE /\ lastRevoke'=FALSE
 /\ UNCHANGED <<now,scope,goal,ready,projection,sent,grant,sameGrant,revoked>>
Cancel==
 /\ state="staged" /\ state'="cancelled" /\ lastSend'=FALSE /\ lastRevoke'=FALSE
 /\ UNCHANGED <<now,scope,goal,ready,projection,sent,receipt,grant,sameGrant,revoked>>
BoundRevoke==
 /\ state="confirmed" /\ ready /\ scope /\ ~goal /\ sameGrant /\ grant
 /\ grant'=FALSE /\ revoked'=TRUE /\ lastSend'=FALSE /\ lastRevoke'=TRUE
 /\ UNCHANGED <<now,scope,goal,ready,projection,state,sent,receipt,sameGrant>>
Next==Env \/ Send \/ (\E exact\in BOOLEAN:Acknowledge(exact)) \/ Cancel \/ BoundRevoke
Spec==Init /\ [][Next]_Vars
\* P-GOALSHARERUNTIME-01: explicit current consent, scope, expiry and active readiness are required.
ConsentSafety==lastSend=>Allowed
\* P-GOALSHARERUNTIME-02: reference-specific stale revocation, never another grant.
BoundRevocation==lastRevoke=>sameGrant /\ ~goal /\ ready /\ scope /\ receipt
\* P-GOALSHARERUNTIME-03: reconciliation cannot dispatch an operation twice.
ExactReceipt== /\ sent<=1 /\ (receipt=>sent=1) /\ (revoked=>receipt)
=============================================================================

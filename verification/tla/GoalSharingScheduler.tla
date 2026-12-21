-------------------- MODULE GoalSharingScheduler --------------------
EXTENDS Naturals, TLC
VARIABLES active, scopeCurrent, sourceCurrent, ownerRule, share, shareSent, shareEffect, shareAuthorized, revoke, revokeSent, revokeEffect, revokeAuthorized,
          join, joinSent, joinEffect, joinAuthorized, fixedClaim, claimAuthorized
vars == <<active,scopeCurrent,sourceCurrent,ownerRule,share,shareSent,shareEffect,shareAuthorized,revoke,revokeSent,revokeEffect,revokeAuthorized,join,joinSent,joinEffect,joinAuthorized,fixedClaim,claimAuthorized>>
Init == /\ active=TRUE /\ scopeCurrent=TRUE /\ sourceCurrent=TRUE /\ ownerRule=TRUE
        /\ share="staged" /\ shareSent=0 /\ shareEffect=FALSE /\ shareAuthorized=TRUE
        /\ revoke="none" /\ revokeSent=0 /\ revokeEffect=FALSE /\ revokeAuthorized=TRUE
        /\ join="none" /\ joinSent=0 /\ joinEffect=FALSE /\ joinAuthorized=TRUE /\ fixedClaim=FALSE /\ claimAuthorized=TRUE
Change == /\ active' \in BOOLEAN /\ scopeCurrent' \in BOOLEAN /\ sourceCurrent' \in BOOLEAN /\ ownerRule' \in BOOLEAN
          /\ UNCHANGED <<share,shareSent,shareEffect,shareAuthorized,revoke,revokeSent,revokeEffect,revokeAuthorized,join,joinSent,joinEffect,joinAuthorized,fixedClaim,claimAuthorized>>
\* P-GOALSHARERUN-01: reserve under current local consent, send once under current release and scope.
ReserveShare == /\ active /\ scopeCurrent /\ sourceCurrent /\ share="staged" /\ share'="pending"
                /\ UNCHANGED <<active,scopeCurrent,sourceCurrent,ownerRule,shareSent,shareEffect,shareAuthorized,revoke,revokeSent,revokeEffect,revokeAuthorized,join,joinSent,joinEffect,joinAuthorized,fixedClaim,claimAuthorized>>
SendShare == /\ active /\ scopeCurrent /\ sourceCurrent /\ share="pending" /\ shareSent=0 /\ shareSent'=1 /\ shareEffect' \in BOOLEAN
             /\ shareAuthorized'=(active /\ scopeCurrent /\ sourceCurrent)
             /\ UNCHANGED <<active,scopeCurrent,sourceCurrent,ownerRule,share,revoke,revokeSent,revokeEffect,revokeAuthorized,join,joinSent,joinEffect,joinAuthorized,fixedClaim,claimAuthorized>>
ReceiptShare == /\ active /\ scopeCurrent /\ share="pending" /\ shareEffect /\ share'="confirmed"
                /\ UNCHANGED <<active,scopeCurrent,sourceCurrent,ownerRule,shareSent,shareEffect,shareAuthorized,revoke,revokeSent,revokeEffect,revokeAuthorized,join,joinSent,joinEffect,joinAuthorized,fixedClaim,claimAuthorized>>
ReserveRevoke == /\ active /\ scopeCurrent /\ ~sourceCurrent /\ share="confirmed" /\ revoke="none" /\ revoke'="pending"
                 /\ UNCHANGED <<active,scopeCurrent,sourceCurrent,ownerRule,share,shareSent,shareEffect,shareAuthorized,revokeSent,revokeEffect,revokeAuthorized,join,joinSent,joinEffect,joinAuthorized,fixedClaim,claimAuthorized>>
SendRevoke == /\ active /\ scopeCurrent /\ ~sourceCurrent /\ revoke="pending" /\ revokeSent=0 /\ revokeSent'=1 /\ revokeEffect' \in BOOLEAN
              /\ revokeAuthorized'=(active /\ scopeCurrent /\ ~sourceCurrent /\ share="confirmed")
              /\ UNCHANGED <<active,scopeCurrent,sourceCurrent,ownerRule,share,shareSent,shareEffect,shareAuthorized,revoke,join,joinSent,joinEffect,joinAuthorized,fixedClaim,claimAuthorized>>
ReceiptRevoke == /\ active /\ scopeCurrent /\ revoke="pending" /\ revokeEffect /\ revoke'="confirmed"
                 /\ UNCHANGED <<active,scopeCurrent,sourceCurrent,ownerRule,share,shareSent,shareEffect,shareAuthorized,revokeSent,revokeEffect,revokeAuthorized,join,joinSent,joinEffect,joinAuthorized,fixedClaim,claimAuthorized>>
\* P-GOALCOMMRUN-01: a current reviewed free join, exact one-use command, receipt reconciliation does not need an active rule.
ReserveJoin == /\ active /\ scopeCurrent /\ sourceCurrent /\ ownerRule /\ join="none" /\ join'="pending"
               /\ UNCHANGED <<active,scopeCurrent,sourceCurrent,ownerRule,share,shareSent,shareEffect,shareAuthorized,revoke,revokeSent,revokeEffect,revokeAuthorized,joinSent,joinEffect,joinAuthorized,fixedClaim,claimAuthorized>>
SendJoin == /\ active /\ scopeCurrent /\ sourceCurrent /\ ownerRule /\ join="pending" /\ joinSent=0 /\ joinSent'=1 /\ joinEffect' \in BOOLEAN
            /\ joinAuthorized'=(active /\ scopeCurrent /\ sourceCurrent /\ ownerRule)
            /\ UNCHANGED <<active,scopeCurrent,sourceCurrent,ownerRule,share,shareSent,shareEffect,shareAuthorized,revoke,revokeSent,revokeEffect,revokeAuthorized,join,fixedClaim,claimAuthorized>>
ReceiptJoin == /\ active /\ scopeCurrent /\ join="pending" /\ joinEffect /\ join'="confirmed"
               /\ UNCHANGED <<active,scopeCurrent,sourceCurrent,ownerRule,share,shareSent,shareEffect,shareAuthorized,revoke,revokeSent,revokeEffect,revokeAuthorized,joinSent,joinEffect,joinAuthorized,fixedClaim,claimAuthorized>>
Remember == /\ active /\ scopeCurrent /\ sourceCurrent /\ ownerRule /\ join="confirmed" /\ fixedClaim'=TRUE
            /\ claimAuthorized'=(active /\ scopeCurrent /\ sourceCurrent /\ ownerRule /\ join="confirmed")
            /\ UNCHANGED <<active,scopeCurrent,sourceCurrent,ownerRule,share,shareSent,shareEffect,shareAuthorized,revoke,revokeSent,revokeEffect,revokeAuthorized,join,joinSent,joinEffect,joinAuthorized>>
Next == Change \/ ReserveShare \/ SendShare \/ ReceiptShare \/ ReserveRevoke \/ SendRevoke \/ ReceiptRevoke \/ ReserveJoin \/ SendJoin \/ ReceiptJoin \/ Remember
Spec == Init /\ [][Next]_vars
TypeOK == /\ active \in BOOLEAN /\ scopeCurrent \in BOOLEAN /\ sourceCurrent \in BOOLEAN /\ ownerRule \in BOOLEAN
          /\ share \in {"staged","pending","confirmed"} /\ revoke \in {"none","pending","confirmed"} /\ join \in {"none","pending","confirmed"}
          /\ shareSent \in 0..1 /\ revokeSent \in 0..1 /\ joinSent \in 0..1
          /\ shareEffect \in BOOLEAN /\ revokeEffect \in BOOLEAN /\ joinEffect \in BOOLEAN /\ fixedClaim \in BOOLEAN
          /\ shareAuthorized \in BOOLEAN /\ revokeAuthorized \in BOOLEAN /\ joinAuthorized \in BOOLEAN /\ claimAuthorized \in BOOLEAN
ShareSafety == shareAuthorized /\ revokeAuthorized /\ (share="confirmed"=>shareEffect /\ shareSent=1) /\ (revoke="confirmed"=>revokeEffect /\ revokeSent=1 /\ share="confirmed")
CommunitySafety == joinAuthorized /\ claimAuthorized /\ (join="confirmed"=>joinEffect /\ joinSent=1) /\ (fixedClaim=>join="confirmed")
=====================================================================

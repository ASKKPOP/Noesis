----------------------------- MODULE H4SecureDelivery -----------------------------
EXTENDS Naturals
CONSTANT MaxTime
VARIABLES enabled,issuer,recipient,now,phase,plain,claims,claimedAt,deadline,issuedValid,
          appliedAt,effect,auditCount,linked,persisted,complete
vars == <<enabled,issuer,recipient,now,phase,plain,claims,claimedAt,deadline,issuedValid,
          appliedAt,effect,auditCount,linked,persisted,complete>>
Init == /\ enabled \in BOOLEAN /\ issuer \in BOOLEAN /\ recipient \in BOOLEAN
        /\ now=0 /\ phase="empty" /\ plain=FALSE /\ claims=0 /\ claimedAt=0 /\ deadline=0
        /\ issuedValid=TRUE /\ appliedAt=0 /\ effect=FALSE /\ auditCount=0 /\ linked=FALSE
        /\ persisted=FALSE /\ complete=FALSE
Enqueue == /\ phase="empty" /\ enabled /\ issuer /\ recipient /\ phase'="queued"
           /\ UNCHANGED <<enabled,issuer,recipient,now,plain,claims,claimedAt,deadline,issuedValid,
                          appliedAt,effect,auditCount,linked,persisted,complete>>
Change == /\ enabled' \in BOOLEAN /\ issuer' \in BOOLEAN /\ recipient' \in BOOLEAN
          /\ UNCHANGED <<now,phase,plain,claims,claimedAt,deadline,issuedValid,appliedAt,effect,auditCount,linked,persisted,complete>>
Advance == /\ now<MaxTime /\ now'=now+1
           /\ UNCHANGED <<enabled,issuer,recipient,phase,plain,claims,claimedAt,deadline,issuedValid,
                          appliedAt,effect,auditCount,linked,persisted,complete>>
Claim == /\ phase="queued" /\ enabled /\ issuer /\ recipient /\ phase'="claimed"
         /\ claims'=claims+1 /\ claimedAt'=now /\ deadline'=now+1
         /\ issuedValid'=(enabled /\ issuer /\ recipient)
         /\ UNCHANGED <<enabled,issuer,recipient,now,plain,appliedAt,effect,auditCount,linked,persisted,complete>>
Cancel == /\ phase="queued" /\ (~issuer \/ ~recipient) /\ phase'="cancelled"
          /\ UNCHANGED <<enabled,issuer,recipient,now,plain,claims,claimedAt,deadline,issuedValid,
                         appliedAt,effect,auditCount,linked,persisted,complete>>
(* An already-authorized handoff may finish within the sealed time window. No regeneration. *)
Apply == /\ phase="claimed" /\ ~effect /\ now>=claimedAt /\ now<=deadline
         /\ effect'=TRUE /\ appliedAt'=now
         /\ UNCHANGED <<enabled,issuer,recipient,now,phase,plain,claims,claimedAt,deadline,issuedValid,
                        auditCount,linked,persisted,complete>>
ReserveAudit == /\ phase="claimed" /\ effect /\ recipient /\ appliedAt>=claimedAt /\ appliedAt<=deadline
                /\ phase'="reserved"
                /\ UNCHANGED <<enabled,issuer,recipient,now,plain,claims,claimedAt,deadline,issuedValid,
                               appliedAt,effect,auditCount,linked,persisted,complete>>
Append == /\ phase="reserved" /\ auditCount=0 /\ auditCount'=1 /\ phase'="appended"
          /\ UNCHANGED <<enabled,issuer,recipient,now,plain,claims,claimedAt,deadline,issuedValid,
                         appliedAt,effect,linked,persisted,complete>>
Crash == /\ phase \in {"reserved","appended"} /\ phase'="ambiguous"
         /\ UNCHANGED <<enabled,issuer,recipient,now,plain,claims,claimedAt,deadline,issuedValid,
                        appliedAt,effect,auditCount,linked,persisted,complete>>
Link == /\ phase="appended" /\ auditCount=1 /\ phase'="linked" /\ linked'=TRUE
        /\ UNCHANGED <<enabled,issuer,recipient,now,plain,claims,claimedAt,deadline,issuedValid,
                       appliedAt,effect,auditCount,persisted,complete>>
Persist == /\ phase="linked" /\ persisted'=TRUE
           /\ UNCHANGED <<enabled,issuer,recipient,now,phase,plain,claims,claimedAt,deadline,issuedValid,
                          appliedAt,effect,auditCount,linked,complete>>
Finish == /\ phase="linked" /\ persisted /\ recipient /\ phase'="completed" /\ complete'=TRUE
          /\ UNCHANGED <<enabled,issuer,recipient,now,plain,claims,claimedAt,deadline,issuedValid,
                         appliedAt,effect,auditCount,linked,persisted>>
Next == Enqueue \/ Change \/ Advance \/ Claim \/ Cancel \/ Apply \/ ReserveAudit \/ Append \/ Crash \/ Link \/ Persist \/ Finish
Spec == Init /\ [][Next]_vars
(* P-H4QUEUE-01: current exact authority at claim, no plaintext storage. *)
Authority == (claims>0 => issuedValid) /\ ~plain
(* P-H4QUEUE-02: single delivery, effect only within the sealed handoff interval. *)
BoundedClaim == claims \in 0..1 /\ (effect => claims=1 /\ appliedAt>=claimedAt /\ appliedAt<=deadline)
(* P-H4QUEUE-03: unknown append cannot repeat; completion needs exact persisted correlation. *)
Audit == auditCount \in 0..1 /\ (auditCount>0 => effect) /\ (complete => persisted /\ linked /\ auditCount=1 /\ phase="completed")
=============================================================================

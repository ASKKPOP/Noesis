--------------------------- MODULE GoalBallotCommit ---------------------------
EXTENDS Naturals, TLC
\* P-GOALVOTECOM-01/02. One proposal, one authenticated voter, two policy and
\* body versions, three choices, at most one local reservation/dispatch.
\* A commitment hash is abstracted as the ordered pair of choice and nonce;
\* receiptMatch means exact identity, subject, body digest and commitment hash.
VARIABLES epoch, allowed, eligible, open, publicOnly, body, selected, readEpoch,
          readBody, localModel, informed, durable, sent, committed, ack, authorized, durableAtSend
vars == <<epoch,allowed,eligible,open,publicOnly,body,selected,readEpoch,readBody,
          localModel,informed,durable,sent,committed,ack,authorized,durableAtSend>>
Init == /\ epoch = 0 /\ allowed = TRUE /\ eligible = TRUE /\ open = TRUE
        /\ publicOnly = FALSE /\ body = 0 /\ selected = 0 /\ readEpoch = 0 /\ readBody = 0
        /\ localModel \in BOOLEAN /\ informed = FALSE /\ durable = FALSE /\ sent = FALSE /\ committed = FALSE /\ ack = FALSE
        /\ authorized = TRUE /\ durableAtSend = TRUE
ChangePolicy == /\ epoch = 0 /\ epoch' = 1 /\ allowed' = FALSE
                /\ UNCHANGED <<eligible,open,publicOnly,body,selected,readEpoch,readBody,localModel,informed,durable,sent,committed,ack,authorized,durableAtSend>>
GridChange == /\ ~committed /\ body' \in 0..1 /\ eligible' \in BOOLEAN /\ open' \in BOOLEAN /\ publicOnly' \in BOOLEAN
              /\ UNCHANGED <<epoch,allowed,selected,readEpoch,readBody,localModel,informed,durable,sent,committed,ack,authorized,durableAtSend>>
Decide == /\ allowed /\ eligible /\ open /\ ~publicOnly /\ localModel /\ ~durable /\ ~sent
          /\ selected' \in 1..3 /\ readEpoch' = epoch /\ readBody' = body
          /\ informed' = (eligible /\ open /\ ~publicOnly /\ localModel)
          /\ UNCHANGED <<epoch,allowed,eligible,open,publicOnly,body,localModel,durable,sent,committed,ack,authorized,durableAtSend>>
Persist == /\ selected # 0 /\ ~durable /\ ~sent /\ allowed /\ epoch = readEpoch
           /\ eligible /\ open /\ ~publicOnly /\ body = readBody
           /\ durable' = TRUE /\ UNCHANGED <<epoch,allowed,eligible,open,publicOnly,body,selected,readEpoch,readBody,localModel,informed,sent,committed,ack,authorized,durableAtSend>>
Send == /\ ~sent /\ durable /\ allowed /\ epoch = readEpoch
        /\ sent' = TRUE /\ durableAtSend' = durable /\ authorized' = (allowed /\ epoch = readEpoch /\ localModel /\ informed /\ selected # 0)
        /\ UNCHANGED <<epoch,allowed,eligible,open,publicOnly,body,selected,readEpoch,readBody,localModel,informed,durable,committed,ack>>
CAS == /\ sent /\ ~committed /\ eligible /\ open /\ body = readBody
       /\ committed' = TRUE /\ UNCHANGED <<epoch,allowed,eligible,open,publicOnly,body,selected,readEpoch,readBody,localModel,informed,durable,sent,ack,authorized,durableAtSend>>
Receipt == /\ sent /\ committed /\ ~ack /\ ack' = TRUE
           /\ UNCHANGED <<epoch,allowed,eligible,open,publicOnly,body,selected,readEpoch,readBody,localModel,informed,durable,sent,committed,authorized,durableAtSend>>
Next == ChangePolicy \/ GridChange \/ Decide \/ Persist \/ Send \/ CAS \/ Receipt
Spec == Init /\ [][Next]_vars
TypeOK == /\ epoch \in 0..1 /\ allowed \in BOOLEAN /\ eligible \in BOOLEAN /\ open \in BOOLEAN /\ publicOnly \in BOOLEAN
          /\ body \in 0..1 /\ selected \in 0..3 /\ readEpoch \in 0..1 /\ readBody \in 0..1 /\ localModel \in BOOLEAN
          /\ informed \in BOOLEAN /\ durable \in BOOLEAN /\ sent \in BOOLEAN /\ committed \in BOOLEAN /\ ack \in BOOLEAN /\ authorized \in BOOLEAN /\ durableAtSend \in BOOLEAN
\* P-GOALVOTECOM-01: only local informed current decision can send.
Authorized == authorized /\ (sent => selected # 0)
\* P-GOALVOTECOM-02: a send has a durable reservation; no false acknowledgement.
DurableAndExact == durableAtSend /\ (committed => sent) /\ (ack => committed)
===============================================================================

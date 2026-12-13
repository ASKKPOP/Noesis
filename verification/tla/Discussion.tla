---------------------------- MODULE Discussion ----------------------------
EXTENDS Naturals, FiniteSets
VARIABLES epoch, pending, proposal, used, effects, sent, allowed, source, opted, selected, snapshot
vars == <<epoch, pending, proposal, used, effects, sent, allowed, source, opted, selected, snapshot>>
Init == /\ epoch = 1 /\ pending = {} /\ proposal = 0 /\ used = 0
        /\ effects = {} /\ sent = FALSE /\ allowed = FALSE
        /\ selected \in {"A","B"} /\ snapshot = selected
        /\ source = {} /\ opted = FALSE

Send(auth, valid, share) ==
    /\ pending = {}
    /\ allowed' = (auth /\ valid)
    /\ sent' = allowed'
    /\ pending' = IF sent' THEN {epoch} ELSE {}
    /\ opted' = share
    /\ source' = IF sent' THEN (IF share THEN {"screen", snapshot} ELSE {"screen"}) ELSE {}
    /\ UNCHANGED <<epoch, proposal, used, effects, selected, snapshot>>

Reply(id, valid) ==
    /\ id \in 1..epoch
    /\ IF id \in pending
          THEN /\ pending' = {} /\ proposal' = IF valid THEN id ELSE 0
          ELSE UNCHANGED <<pending, proposal>>
    /\ UNCHANGED <<epoch, used, effects, sent, allowed, source, opted, selected, snapshot>>

UseDraft ==
    /\ proposal = epoch /\ pending = {}
    /\ used' = proposal
    /\ UNCHANGED <<epoch, pending, proposal, effects, sent, allowed, source, opted, selected, snapshot>>

Reset ==
    /\ epoch < 3 /\ epoch' = epoch + 1
    /\ pending' = {} /\ proposal' = 0 /\ used' = 0
    /\ snapshot' = selected /\ source' = {} /\ opted' = FALSE
    /\ UNCHANGED <<effects, sent, allowed, selected>>

Select ==
    /\ selected' \in {"A","B"}
    /\ UNCHANGED <<epoch, pending, proposal, used, effects, sent, allowed, source, opted, snapshot>>

Next == Select \/ Reset \/ UseDraft \/ (\E id \in 1..epoch, v \in BOOLEAN : Reply(id,v))
        \/ (\E a,v,s \in BOOLEAN : Send(a,v,s))
Spec == Init /\ [][Next]_vars
\* P-DISCUSS-01
AdviceOnly == (sent => allowed) /\ effects = {}
\* P-DISCUSS-02
CurrentDraft == Cardinality(pending) <= 1 /\ proposal \in {0,epoch} /\ used \in {0,epoch}
\* P-DISCUSS-03
PublicContext == source \subseteq {"screen", snapshot} /\ (snapshot \in source => opted)
=============================================================================

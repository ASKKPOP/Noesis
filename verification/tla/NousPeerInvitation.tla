------------------------- MODULE NousPeerInvitation -------------------------
EXTENDS Naturals, FiniteSets, Sequences
CONSTANTS Peers, Self, None
VARIABLES presence, credential, chosen, state, sent
vars == <<presence, credential, chosen, state, sent>>
Eligible(p) == p # Self /\ p \in presence /\ p \in credential
Init == /\ presence \in SUBSET Peers /\ credential \in SUBSET Peers
        /\ chosen = None /\ state = "new" /\ sent = <<>>
Choose == /\ state = "new"
          /\ \E p \in Peers : Eligible(p) /\ chosen' = p
          /\ state' = "draft" /\ UNCHANGED <<presence, credential, sent>>
Claim == /\ state = "draft" /\ state' = "claimed"
         /\ UNCHANGED <<presence, credential, chosen, sent>>
Send == /\ state = "claimed"
        /\ sent' = Append(sent, chosen)
        /\ state' = "ambiguous" /\ UNCHANGED <<presence, credential, chosen>>
Reconcile == /\ state = "ambiguous" /\ state' = "linked"
             /\ UNCHANGED <<presence, credential, chosen, sent>>
Restart == UNCHANGED vars
Spec == Init /\ [][Choose \/ Claim \/ Send \/ Reconcile \/ Restart]_vars
\* P-NAUTO-05
SingleInvitation == Len(sent) <= 1
\* P-NAUTO-06
ScopedPeer == \A i \in DOMAIN sent : Eligible(sent[i])
=============================================================================

--------------------------- MODULE NousAutonomy ---------------------------
EXTENDS Integers, Sequences, TLC
CONSTANT Limit
VARIABLES rev, paused, mode, grant, intent, sent
vars == <<rev, paused, mode, grant, intent, sent>>
Init == /\ rev = 0 /\ paused = FALSE /\ mode = "confirm"
        /\ grant = -1 /\ intent = -1 /\ sent = <<>>
Switch == /\ rev < Limit /\ rev' = rev + 1
          /\ paused' \in BOOLEAN /\ mode' \in {"auto", "confirm", "orders"}
          /\ grant' = -1 /\ UNCHANGED <<intent, sent>>
Approve == /\ ~paused /\ mode = "confirm"
           /\ grant' = rev /\ UNCHANGED <<rev, paused, mode, intent, sent>>
Authorized == ~paused /\ (mode = "auto" \/ (mode = "confirm" /\ grant = rev))
Claim == /\ Authorized /\ intent = -1 /\ intent' = rev
         /\ UNCHANGED <<rev, paused, mode, grant, sent>>
Send == /\ Authorized /\ intent = rev /\ sent = <<>> /\ sent' = Append(sent, <<rev, intent, paused, mode>>)
        /\ grant' = -1 /\ UNCHANGED <<rev, paused, mode, intent>>
Restart == UNCHANGED vars
Next == Switch \/ Approve \/ Claim \/ Send \/ Restart
Spec == Init /\ [][Next]_vars
\* P-NAUTO-01
CurrentAuthority == \A i \in DOMAIN sent : LET s == sent[i] IN s[1] = s[2] /\ ~s[3] /\ s[4] # "orders"
\* P-NAUTO-02
SingleSend == Len(sent) <= 1
=============================================================================

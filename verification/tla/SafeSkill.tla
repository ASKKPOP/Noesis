--------------------------- MODULE SafeSkill ---------------------------
EXTENDS Naturals
CONSTANT MaxVersion
VARIABLES head, prior, action, marked, expected, reports, priorReports
vars == <<head, prior, action, marked, expected, reports, priorReports>>
Adds == {"omitted", "create"}
Edits == {"revise", "restore"}
Actions == Adds \cup Edits \cup {"outcome"}
\* Version zero represents absence. The marker bit covers every persisted
\* field. The report counter saturates at two. A restore target, if available, is an earlier valid version.
Init == /\ head = 0 /\ prior = 0 /\ action = "start" /\ marked = FALSE /\ expected = 0 /\ reports = 0 /\ priorReports = 0
Write(op, leak, v) ==
    LET create == op \in Adds /\ head = 0
        edit == op \in Edits /\ head > 0 /\ v = head /\ (op # "restore" \/ head > 1)
    IN /\ prior' = head /\ action' = op /\ marked' = leak /\ expected' = v
       /\ priorReports' = reports
       /\ reports' = IF ~leak /\ op = "outcome" /\ v \in 1..head /\ reports < 2
                      THEN reports + 1 ELSE reports
       /\ head' = IF ~leak /\ (create \/ edit) THEN head + 1 ELSE head
Restart == /\ head' = 0 /\ prior' = 0 /\ action' = "start" /\ marked' = FALSE /\ expected' = 0 /\ reports' = 0 /\ priorReports' = 0
Next == (head < MaxVersion /\ \E op \in Actions, leak \in BOOLEAN, v \in 0..MaxVersion : Write(op,leak,v))
        \/ (head = MaxVersion /\ Restart)
Spec == Init /\ [][Next]_vars
TypeOK == /\ head \in 0..MaxVersion /\ prior \in 0..MaxVersion /\ expected \in 0..MaxVersion
          /\ reports \in 0..2 /\ priorReports \in 0..2
          /\ action \in Actions \cup {"start"} /\ marked \in BOOLEAN
\* P-SKSAFE-01
SafeWrite ==
    /\ (marked => head = prior /\ reports = priorReports)
    /\ (action = "outcome" => head = prior)
    /\ (reports # priorReports => action = "outcome" /\ expected \in 1..prior)
    /\ (action \in Adds /\ prior > 0 => head = prior)
    /\ (action \in Adds /\ prior = 0 /\ marked = FALSE => head = 1)
    /\ (action \in Edits /\ head # prior => expected = prior /\ prior > 0)
    /\ (action = "restore" /\ prior < 2 => head = prior)
    /\ (action \in Edits /\ prior > 1 /\ expected = prior /\ marked = FALSE => head = prior + 1)
========================================================================

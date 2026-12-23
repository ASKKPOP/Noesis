------------------------- MODULE ActivityRole -------------------------
\* P-ACTROLE-01. One exact Grid/Civic-DID lookup, after classifying each DID.
VARIABLE row
Init == row \in [civic: {"member", "human", "invalid"},
                 actor: {"founding", "portal", "human", "invalid"},
                 registration: {"active", "revoked", "missing"},
                 freeze: {"clear", "frozen", "invalid"},
                 standing: BOOLEAN, movementOk: BOOLEAN]
Next == UNCHANGED row
Spec == Init /\ [][Next]_row

Known == /\ row.civic = "member"
         /\ row.actor \in {"founding", "portal"}
         /\ row.registration = "active"
         /\ row.freeze \in {"clear", "frozen"}
Physics == Known /\ row.freeze = "clear" /\ row.standing
Movement == Physics /\ row.movementOk

\* Check recognition independently of downstream permission.
Reject == (row.civic # "member" \/ row.actor \in {"invalid", "human"}
           \/ row.registration # "active" \/ row.freeze = "invalid")
          => ~Known
Recognize == (row.civic = "member" /\ row.actor # "human" /\ row.actor # "invalid"
              /\ row.registration = "active" /\ row.freeze # "invalid")
             => Known
Eligibility == /\ ((~row.standing \/ row.freeze # "clear") => (~Physics /\ ~Movement))
               /\ (Movement => row.movementOk)
               /\ ((Known /\ row.freeze = "clear" /\ row.standing)
                   => (Physics /\ (Movement = row.movementOk)))
=======================================================================

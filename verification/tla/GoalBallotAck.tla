------------------------------ MODULE GoalBallotAck ------------------------------
EXTENDS Naturals, Sequences
\* HTTP classes and two object fields suffice to distinguish missing, exact, duplicate and extra.
Codes == {199, 200, 201, 204, 299, 300, 400, 401, 403, 409, 410, 429, 500}
Shapes == {"object", "invalid", "scalar", "array"}
Fields == {"already_revealed", "civic_did_frozen", "other_error", "wrong_type", "extra"}
ObjectFields == {<<>>} \cup {<<f>> : f \in Fields}
  \cup {<<f, g>> : f \in Fields, g \in Fields}
Held == {"original", "replacement", "none"}
VARIABLES status, shape, fields, held, owner, responseAccepted, stage, before, ownedBefore
vars == <<status, shape, fields, held, owner, responseAccepted, stage, before, ownedBefore>>

Success == 200 <= status /\ status < 300
ExactConflict == status = 409 /\ shape = "object" /\ Len(fields) = 1
                 /\ fields[1] = "already_revealed"
Accept == Success \/ ExactConflict
Init == /\ status \in Codes /\ shape \in Shapes
        /\ fields \in (IF shape = "object" THEN ObjectFields ELSE {<<>>})
        /\ held = "original" /\ owner = TRUE
        /\ responseAccepted = FALSE /\ stage = "received"
        /\ before = "none" /\ ownedBefore = FALSE
Check == /\ stage = "received" /\ stage' = "checked" /\ responseAccepted' = Accept
         /\ UNCHANGED <<status, shape, fields, held, owner, before, ownedBefore>>
\* Reservation owner and held ballot may change while HTTP response is pending.
Replace == /\ stage # "done" /\ held' \in Held /\ owner' \in BOOLEAN
           /\ UNCHANGED <<status, shape, fields, responseAccepted, stage, before, ownedBefore>>
Complete == /\ stage = "checked" /\ stage' = "done"
            /\ before' = held /\ ownedBefore' = owner
            /\ held' = (IF responseAccepted /\ owner /\ held = "original"
                         THEN "none" ELSE held)
            /\ UNCHANGED <<status, shape, fields, owner, responseAccepted>>
Next == Check \/ Replace \/ Complete \/ (stage = "done" /\ UNCHANGED vars)
Spec == Init /\ [][Next]_vars
TypeOK == /\ status \in Codes /\ shape \in Shapes /\ fields \in ObjectFields
          /\ held \in Held /\ before \in Held /\ owner \in BOOLEAN /\ ownedBefore \in BOOLEAN
          /\ responseAccepted \in BOOLEAN /\ stage \in {"received", "checked", "done"}
\* P-GOALACK-01: only exact successful response shapes acknowledge.
ExactAck == stage # "received" =>
  responseAccepted = (status \in {200, 201, 204, 299}
    \/ (status = 409 /\ shape = "object" /\ fields = <<"already_revealed">>))
\* P-GOALACK-02: a refused response, stale owner, or replacement never removes the held ballot.
PreservePending == stage = "done" =>
  /\ ((~responseAccepted \/ ~ownedBefore \/ before # "original") => held = before)
  /\ ((responseAccepted /\ ownedBefore /\ before = "original") => held = "none")
=============================================================================

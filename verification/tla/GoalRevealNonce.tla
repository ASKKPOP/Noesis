------------------------------ MODULE GoalRevealNonce ------------------------------
EXTENDS Naturals
\* One live held proposal, including lengths at and around 32 and invalid charset classes.
VARIABLES nonceLength, charset, observedReveal, exactSaved, held, checked, reserved, sent
vars == <<nonceLength, charset, observedReveal, exactSaved, held, checked, reserved, sent>>
ValidNonce == nonceLength = 32 /\ charset = "lower-hex"
Init == /\ nonceLength \in {0, 31, 32, 33}
        /\ charset \in {"lower-hex", "upper-hex", "other"}
        /\ observedReveal \in BOOLEAN /\ exactSaved \in BOOLEAN
        /\ held = TRUE /\ checked = FALSE /\ reserved = FALSE /\ sent = FALSE
Reserve == /\ ~checked /\ checked' = TRUE
           /\ reserved' = (ValidNonce /\ observedReveal /\ exactSaved)
           /\ UNCHANGED <<nonceLength, charset, observedReveal, exactSaved, held, sent>>
Dispatch == /\ reserved /\ ~sent /\ sent' = TRUE
            /\ UNCHANGED <<nonceLength, charset, observedReveal, exactSaved, held, checked, reserved>>
Next == Reserve \/ Dispatch \/ (checked /\ UNCHANGED vars)
Spec == Init /\ [][Next]_vars
\* P-GOALNONCE-01: no invalid persisted nonce can be reserved or sent; the live hold stays intact.
NonceSafe == (reserved \/ sent) => ValidNonce /\ observedReveal /\ exactSaved
MalformedHeld == ~ValidNonce => held /\ ~reserved /\ ~sent
=============================================================================

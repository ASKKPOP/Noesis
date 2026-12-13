------------------------ MODULE MyNousConsent ------------------------
CONSTANT Actions
VARIABLES pending, prior, input, emitted

Init == /\ pending = "none"
        /\ prior = "none"
        /\ input = "init"
        /\ emitted = "none"

Request(action) == /\ input' = action
                   /\ pending' = IF pending = "none" THEN action ELSE pending
                   /\ emitted' = "none"

Cancel == /\ input' = "cancel"
          /\ pending' = "none"
          /\ emitted' = "none"

Confirm == /\ input' = "confirm"
           /\ pending' = "none"
           /\ emitted' = pending

Next == /\ prior' = pending
        /\ (\/ \E action \in Actions : Request(action)
            \/ Cancel
            \/ Confirm)

TypeOK == /\ {prior, pending, emitted} \subseteq Actions \cup {"none"}
          /\ input \in Actions \cup {"init", "confirm", "cancel"}

\* P-MYNCTRL-01
Consent == /\ (input \in Actions => pending = (IF prior \in Actions THEN prior ELSE input))
           /\ (input \notin Actions => pending = "none")
           /\ \A action \in Actions :
                (emitted = action) <=> (input = "confirm" /\ prior = action)
======================================================================

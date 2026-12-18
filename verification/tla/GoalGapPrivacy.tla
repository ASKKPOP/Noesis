------------------------------ MODULE GoalGapPrivacy --------------------------
EXTENDS FiniteSets
(* Symbols stand for distinct public and private wire values, not textual secrecy. *)
Public == {"cardId", "sourceUrl", "sourceQuote"}
Private == {"draftId", "draftReason", "privateSource"}
VARIABLES sourcePublic, receiptMatches, safeDoi, quoteMatches, supported,
          cardIdSafe, current, phase, published
vars == <<sourcePublic, receiptMatches, safeDoi, quoteMatches, supported,
          cardIdSafe, current, phase, published>>
Eligible == sourcePublic /\ receiptMatches /\ safeDoi /\ quoteMatches /\ supported /\ cardIdSafe
Init == /\ sourcePublic \in BOOLEAN /\ receiptMatches \in BOOLEAN /\ safeDoi \in BOOLEAN
        /\ quoteMatches \in BOOLEAN /\ supported \in BOOLEAN /\ cardIdSafe \in BOOLEAN
        /\ current \in BOOLEAN /\ phase = "draft" /\ published = {}
Review == /\ phase = "draft"
          /\ phase' = IF Eligible THEN "reviewed" ELSE "rejected"
          /\ UNCHANGED <<sourcePublic, receiptMatches, safeDoi, quoteMatches, supported,
                         cardIdSafe, current, published>>
Pause == /\ phase = "reviewed" /\ current /\ current' = FALSE
         /\ UNCHANGED <<sourcePublic, receiptMatches, safeDoi, quoteMatches, supported,
                        cardIdSafe, phase, published>>
Send == /\ phase = "reviewed"
        /\ phase' = IF current THEN "posted" ELSE "rejected"
        /\ published' = IF current THEN Public ELSE {}
        /\ UNCHANGED <<sourcePublic, receiptMatches, safeDoi, quoteMatches, supported,
                       cardIdSafe, current>>
Stop == /\ phase \in {"posted", "rejected"} /\ UNCHANGED vars
Next == Review \/ Pause \/ Send \/ Stop
Spec == Init /\ [][Next]_vars
TypeOK == /\ published \in SUBSET (Public \cup Private)
          /\ phase \in {"draft", "reviewed", "posted", "rejected"}
\* P-GOALGAPPRIV-01
Projection == IF phase = "posted" THEN published = Public ELSE published = {}
\* P-GOALGAPPRIV-02
RejectUnbound == phase = "posted" => Eligible /\ current
=============================================================================

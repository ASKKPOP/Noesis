------------------------------ MODULE GoalSpacePrivacy ------------------------
EXTENDS Naturals, FiniteSets
(* Public proof is the point-in-time anonymous receipt; later remote revocation is outside this model. *)
VARIABLES step, ownerDesk, feedOpen, detailBound, interiorBound, publicDesk,
          current, phase, localSaved, published
vars == <<step, ownerDesk, feedOpen, detailBound, interiorBound, publicDesk,
          current, phase, localSaved, published>>
Public == {"cardId", "publicInteriorReference", "fixedNote", "publishedLibraryReference"}
Private == {"privateParcel", "roomInventory", "privateExchange", "draftId", "artifactTitle"}
PublicStep == step \in 1..3
Projection == {"cardId", "publicInteriorReference", "fixedNote"}
              \cup IF step = 3 THEN {"publishedLibraryReference"} ELSE {}
Eligible == PublicStep /\ feedOpen /\ detailBound /\ interiorBound /\ publicDesk
Init == /\ step \in 1..5 (* 4 = exchange Build, 5 = overall Test *)
        /\ ownerDesk \in BOOLEAN /\ feedOpen \in BOOLEAN /\ detailBound \in BOOLEAN
        /\ interiorBound \in BOOLEAN /\ publicDesk \in BOOLEAN /\ current \in BOOLEAN
        /\ phase = "inspect" /\ localSaved = FALSE /\ published = {}
Save == /\ phase = "inspect"
        /\ localSaved' = (ownerDesk /\ current)
        /\ phase' = IF localSaved' THEN "local" ELSE "held"
        /\ UNCHANGED <<step, ownerDesk, feedOpen, detailBound, interiorBound, publicDesk,
                       current, published>>
Pause == /\ phase \in {"local", "proved"} /\ current /\ current' = FALSE
         /\ UNCHANGED <<step, ownerDesk, feedOpen, detailBound, interiorBound, publicDesk,
                        phase, localSaved, published>>
Prove == /\ phase = "local"
         /\ phase' = IF Eligible /\ current THEN "proved" ELSE "held"
         /\ UNCHANGED <<step, ownerDesk, feedOpen, detailBound, interiorBound, publicDesk,
                        current, localSaved, published>>
Send == /\ phase = "proved"
        /\ phase' = IF current THEN "posted" ELSE "held"
        /\ published' = IF current THEN Projection ELSE {}
        /\ UNCHANGED <<step, ownerDesk, feedOpen, detailBound, interiorBound, publicDesk,
                       current, localSaved>>
Stop == /\ phase \in {"posted", "held"} /\ UNCHANGED vars
Next == Save \/ Pause \/ Prove \/ Send \/ Stop
Spec == Init /\ [][Next]_vars
TypeOK == /\ published \in SUBSET (Public \cup Private) /\ localSaved \in BOOLEAN
          /\ phase \in {"inspect", "local", "proved", "posted", "held"}
\* P-GOALSPACEPRIV-01
PublicOnly == IF phase = "posted" THEN published = Projection ELSE published = {}
\* P-GOALSPACEPRIV-02
HoldUnproved == phase = "posted" => Eligible /\ current /\ localSaved
=============================================================================

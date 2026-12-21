-------------------- MODULE MacActivityCandidateApproval --------------------
EXTENDS Naturals
CONSTANT Bound
VARIABLES identity,revision,reviewed,proof,known,consent,valid,preview,sent,scoped,exact
vars == <<identity,revision,reviewed,proof,known,consent,valid,preview,sent,scoped,exact>>
Init == /\ identity=FALSE /\ revision=0 /\ reviewed=0 /\ proof=0 /\ known=FALSE
        /\ consent=FALSE /\ valid=FALSE /\ preview=0 /\ sent=FALSE /\ scoped=TRUE /\ exact=TRUE
Review == /\ identity' \in BOOLEAN /\ reviewed'=revision /\ proof' \in 1..Bound /\ known' \in BOOLEAN
          /\ consent'=FALSE /\ valid'=FALSE /\ preview'=0
          /\ UNCHANGED <<revision,sent,scoped,exact>>
Edit == /\ consent' \in BOOLEAN /\ valid' \in BOOLEAN /\ preview'=0
        /\ UNCHANGED <<identity,revision,reviewed,proof,known,sent,scoped,exact>>
Eligible == identity /\ reviewed=revision /\ proof>0 /\ known /\ consent /\ valid
Prepare == /\ Eligible /\ preview'=proof
           /\ UNCHANGED <<identity,revision,reviewed,proof,known,consent,valid,sent,scoped,exact>>
Change == /\ revision<Bound /\ revision'=revision+1 /\ preview'=0
          /\ UNCHANGED <<identity,reviewed,proof,known,consent,valid,sent,scoped,exact>>
EvidenceChanges == /\ proof' \in 1..Bound /\ known' \in BOOLEAN
                   /\ UNCHANGED <<identity,revision,reviewed,consent,valid,preview,sent,scoped,exact>>
Confirm == /\ Eligible /\ preview=proof /\ preview>0 /\ sent'=TRUE /\ preview'=0
           /\ scoped'=(identity /\ reviewed=revision /\ known /\ valid)
           /\ exact'=(consent /\ preview=proof /\ preview>0)
           /\ UNCHANGED <<identity,revision,reviewed,proof,known,consent,valid>>
Next == Review \/ Edit \/ Prepare \/ Change \/ EvidenceChanges \/ Confirm \/ UNCHANGED vars
Spec == Init /\ [][Next]_vars
(* P-MACCOMP-01: only authenticated current goal/task/deadline and evidence scope may submit. *)
Scope == sent => scoped
(* P-MACCOMP-02: exact explicit approved preview, not an arbitrary field edit. *)
Exact == sent => exact
=============================================================================

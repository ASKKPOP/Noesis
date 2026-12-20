----------------------- MODULE PythonConfiguredDuties -----------------------
EXTENDS Naturals

(* P-PYCD-01: only a valid scoped funded current obligation can be dispatched.
   P-PYCD-02: only exact receipts acknowledge dispatch.
   P-PYCD-03: paused or stale authority cannot dispatch; a ballot requires an
   exact current view and one durable reservation, retained after uncertain send.
   P-PYCD-04: a dispatched pending payment projection stays durable until exact confirmation. *)

VARIABLES active, revision, valid, funded, assessed, denied, kind, localView,
          durable, held, journal, otherJournal, sent, sendAuthorized, ack, exact, observedRevision

vars == <<active, revision, valid, funded, assessed, denied, kind, localView,
          durable, held, journal, otherJournal, sent, sendAuthorized, ack, exact, observedRevision>>

Init == /\ active = TRUE /\ revision = 0
        /\ valid \in BOOLEAN /\ funded \in BOOLEAN /\ assessed \in BOOLEAN /\ denied \in BOOLEAN
        /\ kind \in {"due", "iou", "ballot"}
        /\ localView \in BOOLEAN /\ durable = FALSE /\ held = FALSE /\ journal = FALSE /\ otherJournal = FALSE
        /\ sent = FALSE /\ sendAuthorized = TRUE /\ ack = FALSE /\ exact \in BOOLEAN
        /\ observedRevision = 0

Change == /\ revision = 0 /\ active' = FALSE /\ revision' = 1
          /\ UNCHANGED <<valid, funded, assessed, denied, kind, localView, durable,
                         held, journal, otherJournal, sent, sendAuthorized, ack, exact, observedRevision>>

Reserve == /\ kind = "ballot" /\ active /\ observedRevision = revision /\ valid /\ localView
           /\ ~held /\ ~sent /\ durable' = TRUE /\ held' = TRUE
           /\ UNCHANGED <<active, revision, valid, funded, assessed, denied, kind, localView,
                          journal, otherJournal, sent, sendAuthorized, ack, exact, observedRevision>>

ReservePayment == /\ kind # "ballot" /\ active /\ observedRevision = revision /\ valid
                  /\ funded /\ (IF kind = "due" THEN assessed ELSE ~denied)
                  /\ ~journal /\ ~sent /\ journal' = TRUE
                  /\ UNCHANGED <<active, revision, valid, funded, assessed, denied, kind, localView,
                                 durable, held, otherJournal, sent, sendAuthorized, ack, exact, observedRevision>>

MaySend == active /\ observedRevision = revision /\ valid
           /\ IF kind = "ballot" THEN localView /\ durable /\ held
               ELSE journal /\ funded /\ (IF kind = "due" THEN assessed ELSE ~denied)

Send == /\ ~sent /\ MaySend /\ sent' = TRUE
        /\ sendAuthorized' = MaySend
        /\ UNCHANGED <<active, revision, valid, funded, assessed, denied, kind, localView,
                       durable, held, journal, otherJournal, ack, exact, observedRevision>>

Receipt == /\ sent /\ exact /\ ~ack /\ ack' = TRUE /\ journal' = FALSE
           /\ UNCHANGED <<active, revision, valid, funded, assessed, denied, kind, localView,
                          durable, held, otherJournal, sent, sendAuthorized, exact, observedRevision>>

(* A separate obligation's binding may be reserved or acknowledged independently. *)
ReserveOther == /\ kind # "ballot" /\ ~otherJournal /\ otherJournal' = TRUE
                /\ UNCHANGED <<active, revision, valid, funded, assessed, denied, kind, localView,
                               durable, held, journal, sent, sendAuthorized, ack, exact, observedRevision>>
CompleteOther == /\ kind # "ballot" /\ otherJournal /\ exact /\ otherJournal' = FALSE
                 /\ UNCHANGED <<active, revision, valid, funded, assessed, denied, kind, localView,
                                durable, held, journal, sent, sendAuthorized, ack, exact, observedRevision>>
Next == Change \/ Reserve \/ ReservePayment \/ Send \/ Receipt \/ ReserveOther \/ CompleteOther
Spec == Init /\ [][Next]_vars

TypeOK == active \in BOOLEAN /\ revision \in 0..1 /\ valid \in BOOLEAN /\ funded \in BOOLEAN
          /\ assessed \in BOOLEAN /\ denied \in BOOLEAN /\ kind \in {"due", "iou", "ballot"}
          /\ localView \in BOOLEAN /\ durable \in BOOLEAN /\ held \in BOOLEAN /\ journal \in BOOLEAN /\ otherJournal \in BOOLEAN
          /\ sent \in BOOLEAN /\ sendAuthorized \in BOOLEAN /\ ack \in BOOLEAN /\ exact \in BOOLEAN
          /\ observedRevision \in 0..1
Authorized == sent => sendAuthorized /\ (kind = "ballot" => durable /\ held)
ExactReceipt == ack => sent /\ exact
Retained == /\ (kind = "ballot" /\ sent => held)
            /\ (kind # "ballot" /\ sent /\ ~ack => journal)
=============================================================================

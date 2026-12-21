---------------------- MODULE PublicationScheduler ----------------------
EXTENDS Naturals, FiniteSets
(* P-PYGOALPUBSCHED-01 / P-RSGOALPUBSCHED-01: two independent reviewed keys; fair current-scope cursor,
   closure before send, one durable send claim, and exact receipt imported after remote withdrawal. *)
VARIABLES cursor, selected, foreign, closure, claimed, posted, receipt, revoked, closed, ready, current, bad, bothLast
vars == <<cursor,selected,foreign,closure,claimed,posted,receipt,revoked,closed,ready,current,bad,bothLast>>
Keys == {1,2}
Eligible == ((Keys \ foreign) \ closed) \ (receipt \ closure)
Other(k) == IF k=1 THEN 2 ELSE 1
Choose == IF cursor=0 THEN IF 1\in Eligible THEN 1 ELSE 2 ELSE IF Other(cursor)\in Eligible THEN Other(cursor) ELSE cursor
Init == /\ cursor=0 /\ selected=0 /\ foreign={} /\ closure={} /\ claimed={} /\ posted={} /\ receipt={} /\ revoked={} /\ closed={}
        /\ ready=FALSE /\ current=FALSE /\ bad=FALSE /\ bothLast=FALSE
Change == /\ ready'\in BOOLEAN /\ current'\in BOOLEAN /\ foreign'\in SUBSET Keys
          /\ selected'=0 /\ bothLast'=FALSE /\ UNCHANGED <<cursor,closure,claimed,posted,receipt,revoked,closed,bad>>
Select == /\ ready /\ current /\ Eligible#{} /\ selected'=Choose /\ cursor'=selected'
          /\ bothLast'=(Eligible=Keys /\ cursor#0 /\ selected'#cursor) /\ bad'=(bad \/ selected'\notin Eligible \/ (Eligible=Keys /\ cursor#0 /\ selected'=cursor))
          /\ UNCHANGED <<foreign,closure,claimed,posted,receipt,revoked,closed,ready,current>>
Stale == \E k\in Keys: /\ k\notin closed /\ closure'=closure\cup{k} /\ UNCHANGED <<cursor,selected,foreign,claimed,posted,receipt,revoked,closed,ready,current,bad,bothLast>>
Claim == /\ ready /\ current /\ selected\in Eligible /\ selected\notin (closure\cup revoked\cup claimed)
         /\ claimed'=claimed\cup{selected} /\ posted'\in {posted,posted\cup{selected}}
         /\ selected'=0 /\ UNCHANGED <<cursor,foreign,closure,receipt,revoked,closed,ready,current,bad,bothLast>>
Withdraw == /\ ready /\ current /\ selected\in Eligible\cap closure /\ revoked'=revoked\cup{selected}
            /\ selected'=0 /\ UNCHANGED <<cursor,foreign,closure,claimed,posted,receipt,closed,ready,current,bad,bothLast>>
RemoteRevoke == \E k\in Keys: /\ revoked'=revoked\cup{k} /\ UNCHANGED <<cursor,selected,foreign,closure,claimed,posted,receipt,closed,ready,current,bad,bothLast>>
Reconcile == /\ ready /\ current /\ selected\in Eligible /\ selected\in posted\cup revoked
             /\ receipt'=IF selected\in posted THEN receipt\cup{selected} ELSE receipt
             /\ closed'=IF selected\in revoked THEN closed\cup{selected} ELSE closed
             /\ closure'=IF selected\in revoked THEN closure\cup{selected} ELSE closure
             /\ selected'=0 /\ UNCHANGED <<cursor,foreign,claimed,posted,revoked,ready,current,bad,bothLast>>
Release == /\ selected'=0 /\ UNCHANGED <<cursor,foreign,closure,claimed,posted,receipt,revoked,closed,ready,current,bad,bothLast>>
Next == Change \/ Select \/ Stale \/ Claim \/ Withdraw \/ RemoteRevoke \/ Reconcile \/ Release
Spec == Init /\ [][Next]_vars
TypeOK == cursor\in {0,1,2} /\ selected\in {0,1,2} /\ foreign\subseteq Keys /\ closure\subseteq Keys /\ claimed\subseteq Keys /\ posted\subseteq Keys /\ receipt\subseteq Keys /\ revoked\subseteq Keys /\ closed\subseteq Keys
Safety == ~bad /\ posted\subseteq claimed /\ receipt\subseteq posted /\ closed\subseteq revoked /\ (closed\cap posted)\subseteq receipt
=============================================================================

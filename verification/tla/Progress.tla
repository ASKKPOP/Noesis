---- MODULE Progress ----
EXTENDS Naturals
\* One independent identity, stage, version, time slot or page per run.
\* Restart keeps persisted state. The next public read is due once its
\* interval has elapsed, assuming eligibility persists and turns continue.
VARIABLES lane, saved, before, flags, acted, candidate
vars == <<lane,saved,before,flags,acted,candidate>>
Lanes == {"verify","setup","buy","share","read","plan","page","draft"}
Required(k) ==
  CASE k = "verify" -> {"current","different","tested","approved","unverified","authorized","evidence"}
    [] k = "setup" -> {"current","enabled","owned","free"}
    [] k = "buy" -> {"current","enabled","optIn","available"}
    [] k = "share" -> {"current","enabled","sharing","mutual","present","ack"}
    [] k = "read" -> {"current","terminal","due"}
    [] k = "plan" -> {"current","builder","unapproved","unstarted","survey","provenance","evidence"}
    [] k = "page" -> {"current","ours","evidence"}
    [] k = "draft" -> {"current","idle"}
Init == /\ lane \in Lanes /\ saved = 0 /\ before = 0
        /\ flags = {} /\ acted = FALSE /\ candidate = 1
CanAct == /\ flags' = Required(lane)
          /\ CASE lane = "draft" -> saved < 2
               [] lane = "page" -> saved # candidate'
               [] OTHER -> saved = 0
Dispatch ==
  /\ flags' \in SUBSET Required(lane)
  /\ candidate' \in (IF lane = "page" THEN {1,2} ELSE {1})
  /\ acted' = CanAct
  /\ before' = saved
  /\ saved' = IF ~acted' THEN saved ELSE IF lane = "page" THEN candidate' ELSE saved + 1
  /\ UNCHANGED lane
Expire ==
  /\ lane \in {"read","draft"}
  /\ saved > 0 /\ saved' = saved - 1
  /\ acted' = FALSE /\ before' = saved
  /\ UNCHANGED <<lane,flags,candidate>>
Restart == /\ acted' = FALSE /\ before' = saved
           /\ UNCHANGED <<lane,saved,candidate,flags>>
Next == Dispatch \/ Expire \/ Restart
ReadyRead == Dispatch /\ lane = "read" /\ acted'
Spec == Init /\ [][Next]_vars /\ WF_vars(ReadyRead)
TypeOK == lane \in Lanes /\ saved \in 0..2 /\ before \in 0..2 /\ acted \in BOOLEAN
          /\ flags \subseteq Required(lane) /\ candidate \in {1,2}
\* P-ACTCARD-01
Review == (acted /\ lane = "verify") => {"current","different","tested","approved","unverified","authorized","evidence"} \subseteq flags
\* P-HABITAT-01
Space == (acted /\ lane \in {"setup","buy"}) =>
    (before = 0 /\ {"current","enabled"} \subseteq flags /\
    IF lane = "setup" THEN {"owned","free"} \subseteq flags ELSE {"optIn","available"} \subseteq flags)
\* P-HABITAT-02
Share == (acted /\ lane = "share") => {"current","enabled","sharing","mutual","present","ack"} \subseteq flags
\* P-NEWREAD-01
Reservation == (acted /\ lane = "read") => before = 0 /\ {"current","terminal","due"} \subseteq flags
DueRead == (lane = "read" /\ saved = 0) ~> (saved = 1)
\* P-ACTPLAN-01
Replan == (acted /\ lane = "plan") => before = 0 /\ {"current","builder","unapproved","unstarted","survey","provenance","evidence"} \subseteq flags
\* P-ACTPLAN-02
PublishPrivate == (acted /\ lane = "page") => before # saved /\ saved = candidate /\ {"current","ours","evidence"} \subseteq flags
\* P-ACTNOTE-01
Draft == (acted /\ lane = "draft") => before < 2 /\ saved = before + 1 /\ {"current","idle"} \subseteq flags
====

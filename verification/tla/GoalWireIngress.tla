------------------------------ MODULE GoalWireIngress ------------------------------
EXTENDS Naturals, Sequences
\* Discriminants abstract arbitrary payloads: two known actions (move is permitted,
\* speak is blocked by Stage 0), unknown and malformed. Claims
\* are event_type. Completion assumes unique replay keys and successful runner.
Known == {"move", "speak"}
Tokens == Known \cup {"unknown", "malformed"}
Rows == [actual : Tokens, claim : Tokens]
Batches == {<<>>} \cup {<<a>> : a \in Rows}
  \cup {<<a,b>> : a \in Rows, b \in Rows}
  \cup {<<a,b,c>> : a \in Rows, b \in Rows, c \in Rows}
Modes == {"direct", "replay"}
Permitted(rows) == SelectSeq(rows, LAMBDA r : r.actual # "speak")

VARIABLES mode, batch, scanned, state, lookups, dispatched, ingested
vars == <<mode, batch, scanned, state, lookups, dispatched, ingested>>
Init == /\ mode \in Modes /\ batch \in Batches
        /\ scanned = 0 /\ state = "scan" /\ lookups = 0
        /\ dispatched = <<>> /\ ingested = <<>>
Valid(row) == row.actual \in Known /\ (mode = "direct" \/ row.claim = row.actual)

Scan == /\ state = "scan" /\ scanned < Len(batch)
        /\ scanned' = scanned + 1
        /\ state' = (IF Valid(batch[scanned+1]) THEN "scan" ELSE "reject")
        /\ UNCHANGED <<mode, batch, lookups, dispatched, ingested>>
Lookup == /\ state = "scan" /\ scanned = Len(batch)
          /\ (IF batch # <<>> /\ Permitted(batch) = <<>> THEN state' = "blocked" /\ lookups' = 0
              ELSE state' = "dispatch" /\ lookups' = 1)
          /\ UNCHANGED <<mode, batch, scanned, dispatched, ingested>>
DirectDispatch == /\ state = "dispatch" /\ mode = "direct"
                  /\ dispatched' = Permitted(batch) /\ state' = "done"
                  /\ UNCHANGED <<mode, batch, scanned, lookups, ingested>>
ReplayDispatch == /\ state = "dispatch" /\ mode = "replay" /\ Len(dispatched) < Len(Permitted(batch))
                  /\ dispatched' = Append(dispatched, Permitted(batch)[Len(dispatched)+1])
                  /\ ingested' = Append(ingested, Permitted(batch)[Len(ingested)+1])
                  /\ UNCHANGED <<mode, batch, scanned, state, lookups>>
ReplayDone == /\ state = "dispatch" /\ mode = "replay" /\ Len(dispatched) = Len(Permitted(batch))
              /\ state' = "done" /\ UNCHANGED <<mode, batch, scanned, lookups, dispatched, ingested>>
Done == /\ state \in {"done", "reject", "blocked"} /\ UNCHANGED vars
Next == Scan \/ Lookup \/ DirectDispatch \/ ReplayDispatch \/ ReplayDone \/ Done
Spec == Init /\ [][Next]_vars

\* Independent oracle enumerates every invalid row by domain/mismatch.
BadBatch == \E i \in 1..Len(batch) :
    batch[i].actual \in {"unknown", "malformed"}
      \/ (mode = "replay" /\ batch[i].claim # batch[i].actual)
TypeOK == /\ mode \in Modes /\ batch \in Batches /\ scanned \in 0..Len(batch)
          /\ state \in {"scan", "reject", "blocked", "dispatch", "done"}
          /\ lookups \in 0..1 /\ dispatched \in Batches /\ ingested \in Batches
\* P-GOALINGRESS-01 invalid input cannot even look up/place a runner.
NoEffectsOnInvalid == BadBatch => lookups = 0 /\ dispatched = <<>> /\ ingested = <<>>
\* P-GOALINGRESS-02 the permitted actions keep their sequence; a blocked one is dropped before any effect.
Ordered == /\ dispatched = SubSeq(Permitted(batch), 1, Len(dispatched))
           /\ \A i \in 1..Len(dispatched) : dispatched[i].actual = "move"
           /\ (state = "blocked" => lookups = 0 /\ dispatched = <<>>)
           /\ (IF mode = "replay" THEN ingested = dispatched ELSE ingested = <<>>)
           /\ (state = "done" => ~BadBatch /\ lookups = 1 /\ dispatched = Permitted(batch))
=============================================================================

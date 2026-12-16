-------------------- MODULE ActivityWindow --------------------
EXTENDS Integers, TLC
VARIABLES age, span, flags, bucket, status

Widths == (60 :> 1 @@ 1800 :> 60 @@ 3600 :> 120 @@ 10800 :> 300 @@ 86400 :> 3600)
Spans == DOMAIN Widths
Edges == Spans \cup {Widths[s] : s \in Spans} \cup {0}
Ages == UNION {(e-1)..(e+1) : e \in Edges}
Signals == {"running", "reply", "stop", "tool", "background"}

Index(a,s) == IF a >= 0 /\ a < s
              THEN s \div Widths[s] - 1 - a \div Widths[s] ELSE -1
Live(f) == IF "running" \notin f THEN "stopped"
           ELSE IF "reply" \in f THEN
             IF "stop" \in f THEN "stopping"
             ELSE IF "tool" \in f THEN "tool" ELSE "replying"
           ELSE IF "background" \in f THEN "background" ELSE "idle"

Init == /\ age = -1 /\ span = 86400 /\ flags = {}
        /\ bucket = -1 /\ status = "stopped"
Next == \/ /\ age' \in Ages /\ age' > age
           /\ bucket' = Index(age',span)
           /\ UNCHANGED <<span, flags, status>>
        \/ /\ span' \in Spans /\ bucket' = Index(age,span')
           /\ UNCHANGED <<age, flags, status>>
        \/ /\ \E signal \in Signals :
                flags' = (flags \ {signal}) \cup ({signal} \ flags)
           /\ status' = Live(flags')
           /\ UNCHANGED <<age, span, bucket>>

\* P-ACTIVITY-01. Check membership using the bucket's two time edges.
RollingBucket ==
  LET w == Widths[span] IN
    IF age \in 0..(span-1) THEN
      /\ bucket \in 0..(span \div w - 1)
      /\ span - (bucket+1)*w <= age /\ age < span - bucket*w
    ELSE bucket = -1

\* P-ACTIVITY-02. Lower-priority signals cannot mask a live reply.
LivePriority ==
  LET running == "running" \in flags
      reply == running /\ "reply" \in flags
      stop == reply /\ "stop" \in flags
      tool == reply /\ ~stop /\ "tool" \in flags
      bg == running /\ ~reply /\ "background" \in flags
  IN \/ ~running /\ status = "stopped"
     \/ stop /\ status = "stopping"
     \/ tool /\ status = "tool"
     \/ reply /\ ~stop /\ ~tool /\ status = "replying"
     \/ bg /\ status = "background"
     \/ running /\ ~reply /\ ~bg /\ status = "idle"
===============================================================

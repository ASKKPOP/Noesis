---- MODULE ChatReplyProse ----
EXTENDS Naturals
CONSTANT MaxLines
VARIABLES lines, inFence, observation
vars == <<lines, inFence, observation>>

Kinds == {"heading", "list", "paragraph"}
Links == {"safe", "unsafe", "none"}
Render(kind, link, fenced) ==
    [kind |-> IF fenced THEN "code" ELSE kind,
     clickable |-> ~fenced /\ link = "safe"]

Init == /\ lines = 0 /\ inFence = FALSE
        /\ observation = [input |-> "paragraph", link |-> "none", fenced |-> FALSE,
                           output |-> Render("paragraph", "none", FALSE)]

Fence ==
    /\ lines < MaxLines /\ lines' = lines + 1
    /\ inFence' = ~inFence /\ UNCHANGED observation

Line ==
    /\ lines < MaxLines /\ lines' = lines + 1 /\ UNCHANGED inFence
    /\ \E kind \in Kinds, link \in Links :
        observation' = [input |-> kind, link |-> link, fenced |-> inFence,
                        output |-> Render(kind, link, inFence)]

Next == Fence \/ Line \/ UNCHANGED vars
Spec == Init /\ [][Next]_vars

TypeOK == /\ lines \in 0..MaxLines /\ inFence \in BOOLEAN
          /\ observation.input \in Kinds /\ observation.link \in Links
          /\ observation.fenced \in BOOLEAN
          /\ observation.output.kind \in Kinds \union {"code"}
          /\ observation.output.clickable \in BOOLEAN

\* P-CHATDISCUSS-03
FormattingRespectsFence ==
    IF observation.fenced
    THEN observation.output.kind = "code" /\ ~observation.output.clickable
    ELSE observation.output.kind = observation.input
         /\ observation.output.clickable = (observation.link = "safe")
====

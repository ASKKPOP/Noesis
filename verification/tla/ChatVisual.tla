---- MODULE ChatVisual ----
EXTENDS TLC

(*
The parser's lexical, JSON/schema, and size checks are represented by independent
booleans. The Swift tests supply real strings on both sides of those checks.
*)
VARIABLES input, display
vars == <<input, display>>

Inputs ==
    [terminal : BOOLEAN, decodes : BOOLEAN, withinBounds : BOOLEAN,
     prose : {"short answer", "paragraph one\nparagraph two"}]

Accepts(r) == r.terminal /\ r.decodes /\ r.withinBounds
Unparsed == [content |-> "waiting", diagram |-> FALSE]
RawReply == "entire original input"
RecordIsValid(r) == r.terminal /\ r.decodes /\ r.withinBounds
Shown(r) ==
    IF Accepts(r)
    THEN [content |-> r.prose, diagram |-> TRUE]
    ELSE [content |-> RawReply, diagram |-> FALSE]

Init == /\ input = CHOOSE r \in Inputs : TRUE
        /\ display = Unparsed

Parse == \E next \in Inputs : /\ input' = next
                               /\ display' = Shown(next)

Spec == Init /\ [][Parse]_vars
TypeOK == /\ input \in Inputs
          /\ display \in [content : {"waiting", RawReply} \union {r.prose : r \in Inputs}, diagram : BOOLEAN]

\* P-CHATVIZ-01
ShowsDiagramWithProse ==
    (display # Unparsed /\ RecordIsValid(input)) => (display.diagram /\ display.content = input.prose)

\* P-CHATVIZ-02
KeepsMalformedReply ==
    (display # Unparsed /\ ~RecordIsValid(input)) => (~display.diagram /\ display.content = RawReply)
====

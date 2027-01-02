--------------------------- MODULE DirectWrite ---------------------------
EXTENDS Naturals
\* Each input is one owner turn. Endings account for recognized options.
Inputs == [desktopStream: BOOLEAN, textOnly: BOOLEAN, exactPrefix: BOOLEAN,
           flatObject: BOOLEAN, permittedEnd: BOOLEAN, stopped: BOOLEAN, allowed: BOOLEAN]
Direct(i) == i.desktopStream /\ i.textOnly /\ i.exactPrefix /\ i.flatObject /\ i.permittedEnd
VARIABLES input, phase, calls, modelRetry
vars == <<input, phase, calls, modelRetry>>
Init == /\ input \in Inputs /\ phase = "start" /\ calls = 0 /\ modelRetry = FALSE
Route ==
    /\ phase = "start"
    /\ phase' = IF ~Direct(input) THEN "ordinary"
                ELSE IF input.stopped \/ ~input.allowed THEN "blocked" ELSE "invoke"
    /\ UNCHANGED <<input,calls,modelRetry>>
RunTool ==
    /\ phase = "invoke"
    /\ calls' = calls + 1
    /\ phase' \in {"failed","saved"}
    /\ UNCHANGED <<input,modelRetry>>
Respond ==
    /\ phase \in {"failed","saved"}
    /\ modelRetry' = FALSE
    /\ phase' = "end"
    /\ UNCHANGED <<input,calls>>
Next == Route \/ RunTool \/ Respond \/ (phase \in {"ordinary","blocked","end"} /\ UNCHANGED vars)
Spec == Init /\ [][Next]_vars
\* P-WRITE-22
DirectSafe ==
    /\ ~modelRetry
    /\ calls = (IF phase \in {"saved","failed","end"} THEN 1 ELSE 0)
    /\ (phase # "start" =>
        IF FALSE \in {input.desktopStream,input.textOnly,input.exactPrefix,input.flatObject,input.permittedEnd}
        THEN phase = "ordinary"
        ELSE IF input.stopped \/ ~input.allowed THEN phase = "blocked"
             ELSE phase \in {"invoke","failed","saved","end"})
==========================================================================

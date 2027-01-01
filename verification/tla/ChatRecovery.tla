------------------------ MODULE ChatRecovery ------------------------
EXTENDS Naturals
CONSTANTS Windows, ToolLimit
VARIABLES window, budget, retries, calls, phase, last, beforeCalls, beforeRetries
vars == <<window, budget, retries, calls, phase, last, beforeCalls, beforeRetries>>

\* Zero denotes an unknown window. One model step either requests tools,
\* returns nonempty text, returns blank without tools or is cancelled.
Budget(w) == IF w = 0 THEN 2048 ELSE IF w > 16384 THEN 8192 ELSE w \div 2
Start == /\ window \in Windows /\ budget = Budget(window)
         /\ retries = 0 /\ calls = 0 /\ phase = "generate"
         /\ last = "start" /\ beforeCalls = 0 /\ beforeRetries = 0
Init == Start
Generate(event) ==
    LET retry == event = "blank" /\ calls = 0 /\ retries = 0
    IN /\ phase = "generate" /\ UNCHANGED <<window,budget>>
       /\ last' = event /\ beforeCalls' = calls /\ beforeRetries' = retries
       /\ calls' = IF event = "tools" THEN calls + 1 ELSE calls
       /\ retries' = IF retry THEN retries + 1 ELSE retries
       /\ phase' = CASE event = "cancel" -> "cancelled"
                     [] event = "text" -> "answer"
                     [] event = "tools" -> IF calls + 1 < ToolLimit THEN "generate" ELSE "limit"
                     [] OTHER -> IF retry THEN "generate" ELSE "notice"
Restart == /\ window' \in Windows /\ budget' = Budget(window')
           /\ retries' = 0 /\ calls' = 0 /\ phase' = "generate"
           /\ last' = "start" /\ beforeCalls' = 0 /\ beforeRetries' = 0
Next == (\E event \in {"blank","text","tools","cancel"} : Generate(event))
        \/ (phase # "generate" /\ Restart)
Spec == Init /\ [][Next]_vars
TypeOK == /\ window \in Windows /\ budget \in 0..8192
          /\ retries \in 0..1 /\ beforeRetries \in 0..1
          /\ calls \in 0..ToolLimit /\ beforeCalls \in 0..ToolLimit
          /\ phase \in {"generate","answer","notice","cancelled","limit"}
          /\ last \in {"start","blank","text","cancel","tools"}
\* P-CHATREL-01
SafeRetry ==
    /\ (window = 0 => budget = 2048)
    /\ (window > 0 => 2 * budget <= window /\ (budget = 8192 \/ 2 * budget + 2 > window))
    /\ (retries > beforeRetries <=> last = "blank" /\ beforeCalls = 0 /\ beforeRetries = 0)
    /\ (last = "blank" => calls = beforeCalls /\
        phase = IF beforeCalls + beforeRetries > 0 THEN "notice" ELSE "generate")
    /\ (phase = "answer" <=> last = "text")
    /\ (last = "cancel" => phase = "cancelled")
========================================================================

------------------------ MODULE ChatRecovery ------------------------
EXTENDS Naturals
CONSTANTS Windows, ToolLimit
VARIABLES window, budget, retries, calls, phase, last, beforeCalls, beforeRetries, requested, saved
vars == <<window, budget, retries, calls, phase, last, beforeCalls, beforeRetries, requested, saved>>

\* Zero denotes an unknown window. Only a successful my_skill_learn sets
\* saved. A failed write and an unrelated tool both count as tool turns.
Budget(w) == IF w = 0 THEN 2048 ELSE IF w > 16384 THEN 8192 ELSE w \div 2
Tools == {"saved","failed","other"}
Events == Tools \cup {"blank","text","cancel"}
Start == /\ window \in Windows /\ budget = Budget(window)
         /\ retries = 0 /\ calls = 0 /\ phase = "generate"
         /\ last = "start" /\ beforeCalls = 0 /\ beforeRetries = 0
         /\ requested \in BOOLEAN /\ saved = FALSE
Init == Start
Generate(event) ==
    LET missing == event = "text" /\ requested /\ ~saved
        retry == (event = "blank" \/ missing) /\ calls = 0 /\ retries = 0
    IN /\ phase = "generate" /\ UNCHANGED <<window,budget,requested>>
       /\ last' = IF missing THEN "missing" ELSE event
       /\ beforeCalls' = calls /\ beforeRetries' = retries
       /\ saved' = (saved \/ event = "saved")
       /\ calls' = IF event \in Tools THEN calls + 1 ELSE calls
       /\ retries' = IF retry THEN retries + 1 ELSE retries
       /\ phase' = CASE event = "cancel" -> "cancelled"
                     [] event = "text" /\ ~missing -> "answer"
                     [] event \in Tools -> IF calls + 1 < ToolLimit THEN "generate"
                                           ELSE IF requested /\ ~saved' THEN "notice" ELSE "limit"
                     [] OTHER -> IF retry THEN "generate" ELSE "notice"
Restart == /\ window' \in Windows /\ budget' = Budget(window')
           /\ retries' = 0 /\ calls' = 0 /\ phase' = "generate"
           /\ last' = "start" /\ beforeCalls' = 0 /\ beforeRetries' = 0
           /\ requested' \in BOOLEAN /\ saved' = FALSE
Next == (\E event \in Events : Generate(event))
        \/ (phase # "generate" /\ Restart)
Spec == Init /\ [][Next]_vars
TypeOK == /\ window \in Windows /\ budget \in 0..8192
          /\ retries \in 0..1 /\ beforeRetries \in 0..1
          /\ calls \in 0..ToolLimit /\ beforeCalls \in 0..ToolLimit
          /\ phase \in {"generate","answer","notice","cancelled","limit"}
          /\ last \in Events \cup {"start","missing"}
          /\ requested \in BOOLEAN /\ saved \in BOOLEAN
\* P-CHATREL-01
SafeRetry ==
    /\ (window = 0 => budget = 2048)
    /\ (window > 0 => 2 * budget <= window /\ (budget = 8192 \/ 2 * budget + 2 > window))
    /\ (retries > beforeRetries <=> last \in {"blank","missing"} /\ beforeCalls = 0 /\ beforeRetries = 0)
    /\ (last \in {"blank","missing"} => calls = beforeCalls /\
        phase = IF beforeCalls + beforeRetries > 0 THEN "notice" ELSE "generate")
    /\ (phase = "answer" <=> last = "text")
    /\ (requested /\ ~saved => phase \in {"generate","cancelled","notice"})
    /\ (saved => calls > 0)
    /\ (last = "cancel" => phase = "cancelled")
========================================================================

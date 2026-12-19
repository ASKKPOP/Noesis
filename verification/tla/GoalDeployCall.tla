------------------------------ MODULE GoalDeployCall ------------------------------
EXTENDS Naturals
CONSTANTS MaxTick, MaxEpoch, MaxAttempts, Retry
VARIABLES phase, tick, epoch, cycleEpoch, wait, waitEpoch, followUp,
          authorized, listVersion, listEligible, fresh, dueAtStart, serverVersion, posts,
          exactAcks, memories, lastOutcome, attempts, recordedThisCycle
vars == <<phase, tick, epoch, cycleEpoch, wait, waitEpoch, followUp, authorized,
          listVersion, listEligible, fresh, dueAtStart, serverVersion, posts, exactAcks,
          memories, lastOutcome, attempts, recordedThisCycle>>
Init == /\ phase = "idle" /\ tick = 0 /\ epoch = 0 /\ cycleEpoch = 0
        /\ wait = 0 /\ waitEpoch = 0 /\ followUp = FALSE /\ authorized = TRUE
        /\ listVersion = 1 /\ listEligible = FALSE /\ fresh = FALSE /\ dueAtStart = FALSE /\ serverVersion = 1
        /\ posts = 0 /\ exactAcks = 0 /\ memories = 0 /\ lastOutcome = "none"
        /\ attempts = 0 /\ recordedThisCycle = FALSE
Tick == /\ phase = "idle" /\ tick < MaxTick /\ tick' = tick + 1
        /\ UNCHANGED <<phase, epoch, cycleEpoch, wait, waitEpoch, followUp, authorized,
                       listVersion, listEligible, fresh, dueAtStart, serverVersion, posts, exactAcks,
                       memories, lastOutcome, attempts, recordedThisCycle>>
ResetEpoch == /\ epoch < MaxEpoch /\ epoch' = epoch + 1 /\ tick' = 0
              /\ wait' = 0 /\ waitEpoch' = epoch' /\ followUp' = FALSE
              /\ UNCHANGED <<phase, cycleEpoch, authorized, listVersion, listEligible, fresh, dueAtStart,
                             serverVersion, posts, exactAcks, memories, lastOutcome,
                             attempts, recordedThisCycle>>
Revoke == /\ authorized /\ authorized' = FALSE
          /\ UNCHANGED <<phase, tick, epoch, cycleEpoch, wait, waitEpoch, followUp,
                         listVersion, listEligible, fresh, dueAtStart, serverVersion, posts, exactAcks,
                         memories, lastOutcome, attempts, recordedThisCycle>>
Poll == /\ phase = "idle" /\ authorized /\ tick >= wait /\ attempts < MaxAttempts
        /\ phase' = "list" /\ cycleEpoch' = epoch /\ listVersion' \in 1..serverVersion
        /\ listEligible' \in BOOLEAN /\ fresh' = FALSE /\ dueAtStart' = (tick >= wait)
        /\ attempts' = attempts + 1 /\ lastOutcome' = "none" /\ recordedThisCycle' = FALSE
        /\ UNCHANGED <<tick, epoch, wait, waitEpoch, followUp, authorized, serverVersion,
                       posts, exactAcks, memories>>
ReadDetail == /\ phase = "list" /\ listEligible /\ phase' = "detail"
              /\ fresh' = (serverVersion = 1 /\ listVersion = serverVersion)
              /\ UNCHANGED <<tick, epoch, cycleEpoch, wait, waitEpoch, followUp,
                             authorized, listVersion, listEligible, dueAtStart, serverVersion, posts,
                             exactAcks, memories, lastOutcome, attempts, recordedThisCycle>>
SkipIneligible == /\ phase = "list" /\ ~listEligible /\ phase' = "idle"
                  /\ UNCHANGED <<tick, epoch, cycleEpoch, wait, waitEpoch, followUp,
                                 authorized, listVersion, listEligible, fresh, dueAtStart,
                                 serverVersion, posts, exactAcks, memories, lastOutcome, attempts, recordedThisCycle>>
Dispatch == /\ phase = "detail" /\ fresh /\ authorized
            /\ phase' = "post" /\ posts' = posts + 1
            /\ UNCHANGED <<tick, epoch, cycleEpoch, wait, waitEpoch, followUp,
                           authorized, listVersion, listEligible, fresh, dueAtStart, serverVersion,
                           exactAcks, memories, lastOutcome, attempts, recordedThisCycle>>
Refuse == /\ phase = "detail" /\ (~fresh \/ ~authorized)
          /\ phase' = "apply" /\ lastOutcome' = "refused"
          /\ UNCHANGED <<tick, epoch, cycleEpoch, wait, waitEpoch, followUp,
                         authorized, listVersion, listEligible, fresh, dueAtStart, serverVersion,
                         posts, exactAcks, memories, attempts, recordedThisCycle>>
Receipt == /\ phase = "post" /\ phase' = "apply"
           /\ serverVersion' \in serverVersion..2
           /\ lastOutcome' \in IF serverVersion' = 2 THEN {"recorded", "unknown"} ELSE {"unknown"}
           /\ exactAcks' = IF lastOutcome' = "recorded" THEN exactAcks + 1 ELSE exactAcks
           /\ UNCHANGED <<tick, epoch, cycleEpoch, wait, waitEpoch, followUp,
                          authorized, listVersion, listEligible, fresh, dueAtStart, posts, memories,
                          attempts, recordedThisCycle>>
Apply == /\ phase = "apply" /\ phase' = "idle"
         /\ IF cycleEpoch = epoch
            THEN /\ wait' = IF lastOutcome = "recorded" THEN 0 ELSE tick + Retry
                 /\ waitEpoch' = cycleEpoch /\ followUp' = (lastOutcome = "recorded" \/ followUp)
            ELSE /\ UNCHANGED <<wait, waitEpoch, followUp>>
         /\ recordedThisCycle' = (lastOutcome = "recorded")
         /\ memories' = IF recordedThisCycle' THEN memories + 1 ELSE memories
         /\ UNCHANGED <<tick, epoch, cycleEpoch, authorized, listVersion, listEligible, fresh,
                        dueAtStart, serverVersion, posts, exactAcks, lastOutcome, attempts>>
Next == Tick \/ ResetEpoch \/ Revoke \/ Poll \/ ReadDetail \/ SkipIneligible \/ Dispatch \/ Refuse \/ Receipt \/ Apply
        \/ (phase = "idle" /\ UNCHANGED vars)
Spec == Init /\ [][Next]_vars
TypeOK == /\ phase \in {"idle", "list", "detail", "post", "apply"}
          /\ tick \in 0..MaxTick /\ epoch \in 0..MaxEpoch /\ cycleEpoch \in 0..epoch
          /\ wait \in 0..(MaxTick + Retry) /\ waitEpoch \in 0..epoch
          /\ serverVersion \in 1..2 /\ listVersion \in 1..2
          /\ posts \in 0..MaxAttempts /\ attempts \in 0..MaxAttempts
          /\ exactAcks \in 0..MaxAttempts /\ memories \in 0..MaxAttempts
          /\ lastOutcome \in {"none", "refused", "unknown", "recorded"}
          /\ \A b \in {followUp, authorized, listEligible, fresh, dueAtStart, recordedThisCycle} : b \in BOOLEAN
\* P-GOALDEPLOYCALL-01
ExactSuccess == /\ memories <= exactAcks /\ exactAcks <= posts /\ posts <= attempts
                /\ (recordedThisCycle => lastOutcome = "recorded")
                /\ (phase = "post" => listEligible /\ fresh /\ dueAtStart /\ listVersion = 1 /\ serverVersion = 1)
\* P-GOALDEPLOYCALL-02
BackoffAndReread == /\ (wait > 0 => waitEpoch = epoch)
                    /\ (phase = "list" => ~fresh /\ dueAtStart)
                    /\ (phase = "post" => dueAtStart /\ fresh)
                    /\ (serverVersion = 2 /\ phase = "detail" => ~fresh)
=============================================================================

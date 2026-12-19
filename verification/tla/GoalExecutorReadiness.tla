----------------------------- MODULE GoalExecutorReadiness -----------------------------
EXTENDS Naturals
\* One reviewed executor and one required fixture case, with the remaining rows and
\* cases abstracted as independently passing or not. Registration and fixture count
\* range 0..2 (2 represents duplicate). No permission is granted by Ready.
VARIABLES registrationCount, exactIdentity, completeBinding, runner, receiptCount, receiptMatches,
          remainingCasesReady, otherRowsReady, unexpected, runtimeValid, evaluated, ready
vars == <<registrationCount, exactIdentity, completeBinding, runner, receiptCount, receiptMatches,
           remainingCasesReady, otherRowsReady, unexpected, runtimeValid, evaluated, ready>>
CheckRow == registrationCount = 1 /\ exactIdentity /\ completeBinding /\ runner
            /\ receiptCount = 1 /\ receiptMatches /\ remainingCasesReady
Complete == CheckRow /\ otherRowsReady /\ ~unexpected /\ runtimeValid
Init == /\ registrationCount \in 0..2 /\ receiptCount \in 0..2
        /\ exactIdentity \in BOOLEAN /\ completeBinding \in BOOLEAN /\ runner \in BOOLEAN
        /\ receiptMatches \in BOOLEAN /\ remainingCasesReady \in BOOLEAN /\ otherRowsReady \in BOOLEAN
        /\ unexpected \in BOOLEAN /\ runtimeValid \in BOOLEAN
        /\ evaluated = FALSE /\ ready = FALSE
Evaluate == /\ ~evaluated /\ evaluated' = TRUE /\ ready' = Complete
            /\ UNCHANGED <<registrationCount, exactIdentity, completeBinding, runner, receiptCount, receiptMatches,
                           remainingCasesReady, otherRowsReady, unexpected, runtimeValid>>
Next == Evaluate \/ (evaluated /\ UNCHANGED vars)
Spec == Init /\ [][Next]_vars
\* P-GOALREADY-01
ExactRegistration == evaluated /\ ready => registrationCount = 1 /\ exactIdentity /\ otherRowsReady
                                      /\ ~unexpected /\ runtimeValid
\* P-GOALREADY-02
CompleteReceipts == evaluated /\ ready => completeBinding /\ runner /\ receiptCount = 1 /\ receiptMatches /\ remainingCasesReady
=============================================================================

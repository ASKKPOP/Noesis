---------------------------- MODULE MacGoogle ----------------------------
(* "Sign in with Google" in the Nous Mac app (apps/nous-mac/Sources/NousMac/GoogleSignIn.swift,
   GoogleFlow; driven by GridAccount.signInWithGoogle).
   Attempts are numbered 1..MaxAttempts; `cur` is the attempt in progress (0 = none). Google's
   redirect, Google's token answer and the Grid's answer may arrive for ANY attempt made so far
   (a stale sheet, a slow network, a forged redirect), in any order, any number of times.
   P-MACGOOGLE-02: a redirect yields a code only for the attempt in progress, with its own state.
   P-MACGOOGLE-03: a token is taken only for the attempt in progress, with its nonce.
   P-MACGOOGLE-05: a session is opened only by the attempt in progress, after its own code was
                   exchanged once and its own token accepted; a step for any other attempt, or out
                   of turn, changes nothing; sign-out forgets the attempt.
   No liveness is promised: the person may close the sheet, and Google or the Grid may refuse. *)
EXTENDS Naturals

CONSTANTS MaxAttempts

Att == 1..MaxAttempts
Phases == {"idle", "waiting", "exchanging", "posting", "signedIn", "failed"}

VARIABLES phase, cur, nextA, exch, tokFor, via

vars == <<phase, cur, nextA, exch, tokFor, via>>

TypeOK ==
    /\ phase \in Phases
    /\ cur \in 0..MaxAttempts
    /\ nextA \in 1..(MaxAttempts + 1)
    /\ exch \in [Att -> 0..2]          \* how many times each attempt's code was exchanged
    /\ tokFor \in 0..MaxAttempts        \* the attempt whose nonce the taken token carries
    /\ via \in 0..MaxAttempts           \* the attempt that opened the session

Init ==
    /\ phase = "idle" /\ cur = 0 /\ nextA = 1
    /\ exch = [a \in Att |-> 0] /\ tokFor = 0 /\ via = 0

Made == 1..(nextA - 1)

\* GoogleFlow.start: a new attempt replaces any earlier one.
Start ==
    /\ nextA <= MaxAttempts
    /\ cur' = nextA /\ nextA' = nextA + 1
    /\ phase' = "waiting" /\ tokFor' = 0 /\ via' = 0
    /\ UNCHANGED exch

\* GoogleFlow.callback: the redirect carries state `st` (an attempt's, or 0 = forged).
Callback(a, st) ==
    IF phase = "waiting" /\ a = cur
    THEN IF st = a
         THEN /\ phase' = "exchanging"
              /\ exch' = [exch EXCEPT ![a] = @ + 1]
              /\ UNCHANGED <<cur, nextA, tokFor, via>>
         ELSE /\ phase' = "failed" /\ UNCHANGED <<cur, nextA, exch, tokFor, via>>
    ELSE UNCHANGED vars

\* The person closes the sheet (callback with no URL).
Close(a) ==
    IF phase = "waiting" /\ a = cur
    THEN /\ phase' = "failed" /\ UNCHANGED <<cur, nextA, exch, tokFor, via>>
    ELSE UNCHANGED vars

\* GoogleFlow.tokenAnswer: Google's answer carries the nonce of attempt `n` (0 = none/other),
\* and is a 200 or not.
TokenAnswer(a, n, ok) ==
    IF phase = "exchanging" /\ a = cur
    THEN IF ok /\ n = a
         THEN /\ phase' = "posting" /\ tokFor' = n     \* the attempt the token was made for
              /\ UNCHANGED <<cur, nextA, exch, via>>
         ELSE /\ phase' = "failed" /\ UNCHANGED <<cur, nextA, exch, tokFor, via>>
    ELSE UNCHANGED vars

\* GoogleFlow.gridAnswer (P-MACGOOGLE-04): the Grid opens the session (200/201, a person's DID,
\* the cookie) or not.
GridAnswer(a, ok) ==
    IF phase = "posting" /\ a = cur
    THEN IF ok
         THEN /\ phase' = "signedIn" /\ via' = a
              /\ UNCHANGED <<cur, nextA, exch, tokFor>>
         ELSE /\ phase' = "failed" /\ UNCHANGED <<cur, nextA, exch, tokFor, via>>
    ELSE UNCHANGED vars

\* GoogleFlow.signOut
SignOut ==
    /\ phase' = "idle" /\ cur' = 0 /\ tokFor' = 0 /\ via' = 0
    /\ UNCHANGED <<nextA, exch>>

Next ==
    \/ Start
    \/ SignOut
    \/ \E a \in Made, st \in {0} \cup Made : Callback(a, st)
    \/ \E a \in Made : Close(a)
    \/ \E a \in Made, n \in {0} \cup Made, ok \in BOOLEAN : TokenAnswer(a, n, ok)
    \/ \E a \in Made, ok \in BOOLEAN : GridAnswer(a, ok)

Spec == Init /\ [][Next]_vars

\* P-MACGOOGLE-05: a session only from the attempt in progress, its code exchanged, its token taken.
SessionFromCurrent ==
    phase = "signedIn" => (cur # 0 /\ via = cur /\ tokFor = cur /\ exch[cur] = 1)

\* P-MACGOOGLE-03: a token is held only for the attempt in progress, after its own code.
TokenFromCurrent ==
    phase \in {"posting", "signedIn"} => (cur # 0 /\ tokFor = cur /\ exch[cur] = 1)

\* P-MACGOOGLE-02: each attempt's code is exchanged at most once, and only an attempt's own.
CodeOnce == \A a \in Att : exch[a] <= 1

\* P-MACGOOGLE-05: signed out = nothing of an attempt is kept.
SignedOutForgets == phase = "idle" => (cur = 0 /\ tokFor = 0 /\ via = 0)
=============================================================================

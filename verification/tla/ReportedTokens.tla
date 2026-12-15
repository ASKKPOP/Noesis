---- MODULE ReportedTokens ----
EXTENDS Naturals
CONSTANT Max
VARIABLES total, expected
Init == total = 0 /\ expected = 0
Next == \E n \in 0..(Max+1):
  /\ total' = IF total+n > Max THEN Max ELSE total+n
  /\ expected' = expected + (IF n <= Max-expected THEN n ELSE Max-expected)
Spec == Init /\ [][Next]_<<total,expected>>
\* P-PULSE-06 Each direction accumulates reported counts without wrapping.
Correct == total = expected /\ total \in 0..Max
====

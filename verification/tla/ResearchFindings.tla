--------------------------- MODULE ResearchFindings ---------------------------
EXTENDS Naturals, Sequences
CONSTANT Sources, Letters
VARIABLES discovered, records, finding
vars == <<discovered, records, finding>>
NULL == [source |-> 0, content |-> <<>>]
Init == /\ discovered = {} /\ records = {} /\ finding = NULL
Discover == \E s \in Sources \ discovered:
               /\ discovered' = discovered \cup {s}
               /\ UNCHANGED <<records, finding>>
Retrieve == \E s \in discovered:
               /\ ~\E r \in records: r.source = s
               /\ \E a, b \in Letters:
                    records' = records \cup {[source |-> s, content |-> <<a, b>>]}
               /\ UNCHANGED <<discovered, finding>>
Present == \E r \in records:
               /\ finding' = [source |-> r.source, content |-> SubSeq(r.content, 1, 1)]
               /\ UNCHANGED <<discovered, records>>
Next == Discover \/ Retrieve \/ Present
Spec == Init /\ [][Next]_vars

\* P-NAUTO-04: a displayed excerpt comes from the same fetched candidate.
Grounded == finding = NULL \/
  \E r \in records:
    /\ r.source \in discovered
    /\ finding.source = r.source
    /\ finding.content = SubSeq(r.content, 1, 1)
=============================================================================

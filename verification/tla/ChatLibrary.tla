---------------------------- MODULE ChatLibrary ----------------------------
(* P-CHATLIB-01..03.
   The chat's skill library and memory search (D-MIND-16), 2026-12-04.
   brain/src/noesis_brain/tools/own.py   my_skill_learn, memory_search, my_connectors
   brain-rs/server/src/own_tools.rs
   The model learns skills one at a time, with any name, valid or not.
   P-CHATLIB-02: a learn is taken exactly when it is valid, the name is new and there is room; a taken
   skill is never replaced or removed; names stay unique and the library never passes Cap.
   P-CHATLIB-01 (what a search returns) and P-CHATLIB-03 (connector status) are values, not behaviour
   over time: they are checked here only as "a read changes nothing". *)
EXTENDS Integers, FiniteSets

CONSTANTS Names, Bodies, Cap

VARIABLES lib, first, last

vars == <<lib, first, last>>
None == "none"

\* lib[n] is the body kept under n; first[n] is the body it was first given.
Init == lib = [n \in Names |-> None] /\ first = [n \in Names |-> None] /\ last = TRUE

Held == {n \in Names : lib[n] # None}
Count == Cardinality(Held)

Learn(n, b, valid) ==
    LET take == valid /\ lib[n] = None /\ Count < Cap
    IN /\ lib' = IF take THEN [lib EXCEPT ![n] = b] ELSE lib
       /\ first' = IF take /\ first[n] = None THEN [first EXCEPT ![n] = b] ELSE first
       /\ last' = take

\* my_skills, memory_search, my_connectors
Read == UNCHANGED <<lib, first>> /\ last' = FALSE

Next == \/ \E n \in Names, b \in Bodies, v \in BOOLEAN : Learn(n, b, v)
        \/ Read

Spec == Init /\ [][Next]_vars

TypeOK == lib \in [Names -> Bodies \cup {None}] /\ first \in [Names -> Bodies \cup {None}] /\ last \in BOOLEAN
\* P-CHATLIB-02
Bounded == Count <= Cap
NeverReplaced == \A n \in Names : lib[n] = first[n]
NeverRemoved == [][\A n \in Names : lib[n] # None => lib'[n] = lib[n]]_vars
=============================================================================

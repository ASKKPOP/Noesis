----------------------------- MODULE GenesisWorkshop -------------------------
EXTENDS Integers

Slash == "slash"
Backslash == "backslash"
Faces == {Slash, Backslash}
Initial == <<Backslash, Backslash, Slash>>
Winning == <<Slash, Slash, Backslash>>
NearMiss == <<Slash, Slash, Slash>>
Source == <<0, 3>>
Target == <<5, 4>>
Mirrors == << <<2, 3>>, <<2, 1>>, <<5, 1>> >>
East == <<1, 0>>
MaxSteps == 12

VARIABLE mirrors

Board == (0..6) \X (0..5)
Ahead(p, d) == <<p[1] + d[1], p[2] + d[2]>>
Reflect(face, d) ==
    IF face = Slash THEN <<-d[2], -d[1]>> ELSE <<d[2], d[1]>>

Heading(m, p, d) ==
    IF p = Mirrors[1] THEN Reflect(m[1], d)
    ELSE IF p = Mirrors[2] THEN Reflect(m[2], d)
    ELSE IF p = Mirrors[3] THEN Reflect(m[3], d)
    ELSE d

RECURSIVE Flight(_, _, _, _)
Flight(m, p, d, fuel) ==
    IF p = Target THEN "lamp"
    ELSE IF p \notin Board THEN "exit"
    ELSE IF fuel = 0 THEN "exhausted"
    ELSE Flight(m, Ahead(p, Heading(m, p, d)), Heading(m, p, d), fuel - 1)

Init == mirrors = Initial
Turn(i) == mirrors' = [mirrors EXCEPT ![i] = IF @ = Slash THEN Backslash ELSE Slash]
Reset == mirrors' = Initial
Next == Reset \/ \E i \in 1..3 : Turn(i)
Spec == Init /\ [][Next]_mirrors

TypeOK == mirrors \in [1..3 -> Faces]

\* P-WORKSHOP-01. Every layout's beam reaches the lamp or leaves the room.
TerminalBeam == Flight(mirrors, Source, East, MaxSteps) \in {"lamp", "exit"}

DistinctOutcomes ==
    /\ Flight(Initial, Source, East, MaxSteps) = "exit"
    /\ Flight(NearMiss, Source, East, MaxSteps) = "exit"

UniqueWin == (Flight(mirrors, Source, East, MaxSteps) = "lamp") <=> mirrors = Winning

\* Input either restores the initial layout or changes one mirror.
LegalEdit == mirrors' = Initial \/ \E i \in 1..3 :
    /\ mirrors'[i] # mirrors[i]
    /\ \A j \in (1..3 \ {i}) : mirrors'[j] = mirrors[j]

SafeEdits == [][LegalEdit]_mirrors
=============================================================================

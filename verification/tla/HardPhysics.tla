-------------------- MODULE HardPhysics --------------------
EXTENDS Naturals
CONSTANT Limit
VARIABLES consumption, generation, dissipated, radiated, admitted
vars == <<consumption, generation, dissipated, radiated, admitted>>
Watts == 0..Limit
Init == /\ consumption \in Watts /\ generation \in Watts
        /\ dissipated \in Watts /\ radiated \in Watts
        /\ admitted = 2
Design == /\ admitted = 2
          /\ UNCHANGED <<consumption, generation, dissipated, radiated>>
          /\ admitted' = IF (generation > 0 /\ radiated > 0
                          /\ consumption * 10 >= generation * 9
                          /\ dissipated * 10 >= radiated * 9) THEN 1 ELSE 0
Next == Design \/ (admitted # 2 /\ UNCHANGED vars)
Spec == Init /\ [][Next]_vars
TypeOK == /\ {consumption, generation, dissipated, radiated} \subseteq Watts
          /\ admitted \in 0..2
\* P-HARDPHYS-01. Integer units give the least acceptable load by rounding up.
Enough(load, capacity) == capacity # 0 /\ load >= (9 * capacity + 9) \div 10
JointDemand == admitted # 2 =>
    ((admitted = 1) <=> (Enough(consumption, generation) /\ Enough(dissipated, radiated)))
=============================================================

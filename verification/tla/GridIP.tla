---------------------------- MODULE GridIP ----------------------------
EXTENDS Naturals, Sequences
CONSTANTS Grids, Citizens, IDs, Metadata
VARIABLES check, registry, ok
Scopes == Grids \X Citizens
Keys == Scopes \X IDs
(* Metadata abstracts a normalized (kind,title) pair. 0 is absent. *)
Values == Metadata \cup {0}
Init == /\ check \in {"grid","brain","mac"}
        /\ registry = [k \in Keys |-> 0]
        /\ ok = TRUE

(* An atomic insert or read of a duplicate primary key. *)
Register ==
    /\ check = "grid"
    /\ UNCHANGED check
    /\ \E owner \in Scopes, id \in IDs, payload \in Metadata :
        LET key == <<owner,id>>
            old == registry[key]
            saved == IF old = 0 THEN [registry EXCEPT ![key] = payload] ELSE registry
            success == saved[key] = payload
        IN /\ registry' = saved
           /\ ok' = (/\ success = (old \in {0,payload})
                     /\ IF old = 0 THEN saved = [registry EXCEPT ![key] = payload]
                                   ELSE saved = registry)

Forward ==
    /\ check = "brain"
    /\ UNCHANGED <<check,registry>>
    /\ \E link \in Scopes \cup {<<0,0>>}, request \in Scopes, owner \in Citizens,
          id, returnedID \in IDs, payload, returned \in Metadata, notes, reference \in BOOLEAN :
        LET wire == IF link = request THEN <<id,payload>> ELSE <<>>
            accept == wire # <<>> /\ owner = link[2] /\ wire = <<returnedID,returned>>
        IN ok' = (/\ (wire # <<>>) = (link = request /\ link \in Scopes)
                  /\ (wire # <<>> => wire = <<id,payload>>)
                  /\ accept = (link = request /\ owner = request[2]
                               /\ returnedID = id /\ returned = payload))

(* For one ID, display a remote record and any distinct local record. *)
Load ==
    /\ check = "mac"
    /\ UNCHANGED <<check,registry>>
    /\ \E active, source \in Scopes, local, remote \in Values :
        LET visible == IF source = active THEN remote ELSE 0
            rows == (IF visible = 0 THEN <<>> ELSE <<visible>>)
                    \o (IF local = 0 \/ local = visible THEN <<>> ELSE <<local>>)
            expected == ({local} \cup (IF active = source THEN {remote} ELSE {})) \ {0}
        IN ok' = (/\ {rows[i] : i \in DOMAIN rows} = expected
                  /\ (Len(rows) = 2 => rows[1] # rows[2]))

Next == Register \/ Forward \/ Load
TypeOK == /\ check \in {"grid","brain","mac"} /\ ok \in BOOLEAN
          /\ registry \in [Keys -> Values]
\* P-GRIDIP-01
ImmutableRegistration == check = "grid" => ok
\* P-GRIDIP-02
LinkedProjection == check = "brain" => ok
\* P-GRIDIP-03
ScopedMerge == check = "mac" => ok
=======================================================================

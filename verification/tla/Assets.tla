------------------------------- MODULE Assets -------------------------------
EXTENDS Naturals
CONSTANTS Grids, Citizens, IDs, Rooms
VARIABLES experiment, store, ok
(* Independent checks. Zero is a missing or invalid identifier. Owner tokens
   abstract exact DID or digest comparison after parsing the feed. *)
Keys == Grids \X Citizens \X IDs
Links == {"absent","secure","http","credentials","noHost"}
Valid(grid, civic, title, link) ==
    grid # 0 /\ civic # 0 /\ title /\ link \in {"absent","secure"}

Init == /\ experiment \in {"grid","rights","map","social"}
        /\ store = {}
        /\ ok = TRUE

FilterOwners ==
    /\ experiment = "grid"
    /\ UNCHANGED <<store, experiment>>
    /\ \E caller, owner, builder \in Citizens \cup {0}, available \in BOOLEAN :
        LET rows == IF ~available THEN "unavailable"
                    ELSE IF caller # 0 /\ owner = caller THEN {owner} ELSE {}
        IN ok' = IF available
                 THEN rows = ({owner} \cap {caller} \cap Citizens)
                 ELSE rows = "unavailable"

(* Validation on normalized title and parsed URL. A request to edit a
   different scope, even with an otherwise valid key, must leave it intact. *)
Validate ==
    /\ experiment = "rights"
    /\ UNCHANGED <<store, experiment>>
    /\ \E g \in Grids \cup {0}, c \in Citizens \cup {0}, title \in BOOLEAN, ref \in Links :
         ok' = (Valid(g,c,title,ref) <=>
                g \in Grids /\ c \in Citizens /\ title /\ ref \notin {"http","credentials","noHost"})

EditRight ==
    /\ experiment = "rights"
    /\ UNCHANGED experiment
    /\ \E key \in Keys, saving, sameScope, validFields \in BOOLEAN :
        LET allowed == sameScope /\ (~saving \/ validFields)
            after == IF ~allowed THEN store ELSE IF saving THEN store \cup {key} ELSE store \ {key}
        IN /\ store' = after
           /\ ok' = (/\ after \ {key} = store \ {key}
                     /\ (key \in after) = (IF ~sameScope \/ (saving /\ ~validFields)
                                            THEN key \in store ELSE saving))

OpenDetail ==
    /\ experiment = "map"
    /\ UNCHANGED <<store, experiment>>
    /\ \E physical, passed \in BOOLEAN, grid, loaded \in Grids,
          crew \in Rooms \cup {"missing"}, rooms \in SUBSET Rooms, fallback \in {"parcel","zone","none"} :
        LET location == IF ~physical THEN "none"
                        ELSE IF passed /\ grid = loaded /\ crew \in rooms THEN crew
                        ELSE fallback
            links == {"detail"} \cup (IF location = "none" THEN {} ELSE {location})
        IN ok' = (/\ "detail" \in links
                  /\ (links \cap Rooms # {} <=> physical /\ passed /\ grid = loaded /\ crew \in rooms)
                  /\ (IF ~physical THEN links = {"detail"}
                      ELSE IF links \cap Rooms = {}
                           THEN links \ {"detail"} = {fallback} \ {"none"}
                           ELSE links = {"detail",crew}))

(* Grids are distinct exact URLs. A saved label is independent of the edge. *)
ReadRelationship ==
    /\ experiment = "social"
    /\ UNCHANGED <<store, experiment>>
    /\ \E grid, source \in Grids, civic, subject \in Citizens, saved \in BOOLEAN,
          state \in {"absent","offered","friends","declined","withdrawn","removed","expired"} :
        LET edge == IF grid = source /\ civic = subject THEN state ELSE "absent"
            confirmed == edge = "friends"
        IN ok' = (/\ (edge # "absent" <=> state # "absent" /\ grid = source /\ civic = subject)
                  /\ (confirmed <=> grid = source /\ civic = subject /\ state = "friends")
                  /\ (saved /\ state = "absent" => ~confirmed))

Next == ReadRelationship \/ FilterOwners \/ Validate \/ EditRight \/ OpenDetail
TypeOK == experiment \in {"grid","rights","map","social"} /\ store \subseteq Keys /\ ok \in BOOLEAN
OwnerOnly == experiment = "grid" => ok          \* P-ASSETS-01
ScopedRights == experiment = "rights" => ok     \* P-ASSETS-02
DetailAndLocation == experiment = "map" => ok   \* P-ASSETS-03
ScopedRelationships == experiment = "social" => ok   \* P-ASSETS-04
=============================================================================

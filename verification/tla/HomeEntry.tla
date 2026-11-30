----------------------------- MODULE HomeEntry -----------------------------
(***************************************************************************)
(* Model of one built structure's public/private setting (D-V3-48,         *)
(* operator 2026-11-29: a home is public or private, the owner's choice).  *)
(*                                                                         *)
(*   grid/src/civic/parcel-registry.ts   mayEnter, setEntryPolicy,         *)
(*                                       admitToAllowlist, join, leave     *)
(*   grid/src/api/routes/civic-parcels.ts  entry-policy, invite, join      *)
(*                                                                         *)
(*   SetPolicy(d, o, l)  DID d asks to make the home public (o = TRUE) or  *)
(*                       private with entry list l. Only the owner's call  *)
(*                       takes effect; going private sends out everyone    *)
(*                       inside who may no longer enter.                   *)
(*   Invite(d)           d is put on the entry list (owner or staff did    *)
(*                       it; who may invite is not modelled).              *)
(*   Join(d) / Leave(d)  d enters if permitted / leaves.                   *)
(*   Decay / Repair      the upkeep ladder: a derelict home is closed to   *)
(*                       everyone but its owner.                           *)
(*                                                                         *)
(* P-HOME-01  only the owner's call changes the setting                    *)
(* P-HOME-02  after the owner's call the home is public iff it asked so    *)
(* P-HOME-03  Join admits exactly: the owner, or (not derelict and         *)
(*            (public or on the list))                                     *)
(* P-HOME-04  nobody is inside who may not enter (MayEnter), always        *)
(* P-HOME-05  an invitation never changes public/private                   *)
(***************************************************************************)
EXTENDS FiniteSets

CONSTANTS Dids, Owner

ASSUME Owner \in Dids

VARIABLES
    open,      \* TRUE = public, FALSE = private
    allow,     \* the entry list
    inside,    \* who is present in the home
    derelict   \* upkeep ladder: closed to non-owners

vars == <<open, allow, inside, derelict>>

TypeOK ==
    /\ open \in BOOLEAN
    /\ allow \subseteq Dids
    /\ inside \subseteq Dids
    /\ derelict \in BOOLEAN

MayEnterWith(o, l, d) == d = Owner \/ o \/ d \in l
MayEnter(d) == MayEnterWith(open, allow, d)

Init ==
    /\ open \in BOOLEAN          \* built public or private
    /\ allow = {}
    /\ inside = {}
    /\ derelict = FALSE

SetPolicy(d, o, l) ==
    IF d = Owner
    THEN /\ open' = o
         /\ allow' = l
         /\ inside' = {x \in inside : MayEnterWith(o, l, x)}
         /\ UNCHANGED derelict
    ELSE UNCHANGED vars            \* refused: not_owner

Invite(d) ==
    /\ allow' = allow \cup {d}
    /\ UNCHANGED <<open, inside, derelict>>

Admitted(d) == (d = Owner \/ ~derelict) /\ MayEnter(d)

Join(d) ==
    /\ Admitted(d)
    /\ inside' = inside \cup {d}
    /\ UNCHANGED <<open, allow, derelict>>

Leave(d) ==
    /\ d \in inside
    /\ inside' = inside \ {d}
    /\ UNCHANGED <<open, allow, derelict>>

Decay == derelict' = TRUE /\ UNCHANGED <<open, allow, inside>>
Repair == derelict' = FALSE /\ UNCHANGED <<open, allow, inside>>

Next ==
    \/ \E d \in Dids, o \in BOOLEAN, l \in SUBSET Dids : SetPolicy(d, o, l)
    \/ \E d \in Dids : Invite(d) \/ Join(d) \/ Leave(d)
    \/ Decay
    \/ Repair

Spec == Init /\ [][Next]_vars

(* P-HOME-04: everyone inside may enter. *)
OnlyPermittedInside == \A d \in inside : MayEnter(d)

(* The owner is never locked out of its own home. *)
OwnerMayAlwaysEnter == MayEnter(Owner)

(* P-HOME-01: a step that changes public/private is the owner's SetPolicy. *)
OnlyOwnerChangesSetting ==
    [][open' # open => \E o \in BOOLEAN, l \in SUBSET Dids : SetPolicy(Owner, o, l)]_vars

(* P-HOME-02: the owner's SetPolicy leaves the home public exactly when it asked for public. *)
OwnerChoiceTakesEffect ==
    [][\A o \in BOOLEAN, l \in SUBSET Dids : SetPolicy(Owner, o, l) => (open' = o /\ allow' = l)]_vars

(* P-HOME-03: whoever comes in by a Join step was admitted. *)
JoinOnlyAdmitted ==
    [][\A d \in Dids : (d \notin inside /\ d \in inside') => Admitted(d)]_vars

(* P-HOME-05: an invitation never changes public/private. *)
InviteKeepsSetting ==
    [][\A d \in Dids : Invite(d) => open' = open]_vars
=============================================================================

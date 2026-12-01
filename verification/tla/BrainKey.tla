------------------------------ MODULE BrainKey ------------------------------
(***************************************************************************)
(* Whose key a Brain-token registration binds.                             *)
(*                                                                         *)
(*   grid/src/api/routes/brain-token.ts   decideBrainRegistration,         *)
(*                                        POST /api/v1/brain/token/register*)
(*                                                                         *)
(* The route is public: its signature proves only that the caller holds    *)
(* the key it submits, and every DID and Civic-DID is public. A key is     *)
(* named after its holder: Nous n's own key is n; a Stranger's key is the  *)
(* stranger. Holders == Nous \cup Humans own Civic-DIDs; a person's is     *)
(* self-service and carries no key.                                        *)
(*                                                                         *)
(*   Issue(d, k)        the Polis pipeline issues d's Civic-DID, with d's  *)
(*                      own key enrolled (k = TRUE) or none (older route). *)
(*   Approve(d, k)      d's registration is approved, bound to d's own key *)
(*                      (k = TRUE) or unbound (older route).               *)
(*   Register(k, d, c)  someone holding key k asks to register it as the   *)
(*                      Brain key of d under holder c's Civic-DID.         *)
(*                                                                         *)
(* Assumed, not checked here: the key enrolled on a Civic-DID and the key  *)
(* on an approved registration are the Nous's own (D-V3-39 issuance).      *)
(*                                                                         *)
(* P-BRAINKEY-01: a key is registered for d only under d's own Civic-DID.  *)
(* P-BRAINKEY-02: the key registered is the one already bound to d; with   *)
(*                nothing bound, nothing is registered.                    *)
(* P-BRAINKEY-03: a registered key is never replaced, and a refused        *)
(*                request changes nothing.                                 *)
(***************************************************************************)
EXTENDS Naturals

CONSTANTS Nous, Humans, Strangers

ASSUME Nous \cap Humans = {} /\ Nous \cap Strangers = {} /\ Humans \cap Strangers = {}

Holders == Nous \cup Humans
Keys == Nous \cup Strangers
None == "none"

VARIABLES
    civic,     \* [Nous -> "none" | "nokey" | "key"]  d's Civic-DID, and whether d's key is enrolled
    approved,  \* [Nous -> "none" | "unbound" | "key"] d's approved registration
    token,     \* [Nous -> Keys \cup {None}]  the Brain key registered for d
    under      \* ghost: [Nous -> Holders \cup {None}] whose Civic-DID the registering request named

vars == <<civic, approved, token, under>>

TypeOK ==
    /\ civic \in [Nous -> {"none", "nokey", "key"}]
    /\ approved \in [Nous -> {"none", "unbound", "key"}]
    /\ token \in [Nous -> Keys \cup {None}]
    /\ under \in [Nous -> Holders \cup {None}]

\* A Grid may start with Brains registered long ago, each with its own key.
Init ==
    /\ civic = [d \in Nous |-> "none"]
    /\ approved = [d \in Nous |-> "none"]
    /\ token \in [Nous -> {None}] \cup {[d \in Nous |-> d]}
    /\ under = [d \in Nous |-> None]

Issue(d, k) ==
    /\ civic[d] = "none"
    /\ civic' = [civic EXCEPT ![d] = IF k THEN "key" ELSE "nokey"]
    /\ UNCHANGED <<approved, token, under>>

Approve(d, k) ==
    /\ approved[d] = "none"
    /\ approved' = [approved EXCEPT ![d] = IF k THEN "key" ELSE "unbound"]
    /\ UNCHANGED <<civic, token, under>>

\* The Civic-DID holder c presents is active: a person's always, a Nous's once issued.
Active(c) == c \in Humans \/ civic[c] # "none"

\* decideBrainRegistration: the first source that binds a key to d.
Bound(d) ==
    IF civic[d] = "key" THEN d
    ELSE IF approved[d] = "key" THEN d
    ELSE token[d]

Register(k, d, c) ==
    IF Active(c) /\ c = d /\ Bound(d) # None /\ k = Bound(d)
    THEN /\ token' = [token EXCEPT ![d] = IF token[d] = None THEN k ELSE token[d]]   \* INSERT IGNORE
         /\ under' = [under EXCEPT ![d] = IF token[d] = None THEN c ELSE under[d]]
         /\ UNCHANGED <<civic, approved>>
    ELSE UNCHANGED vars

Next ==
    \/ \E d \in Nous, k \in BOOLEAN : Issue(d, k) \/ Approve(d, k)
    \/ \E k \in Keys, d \in Nous, c \in Holders : Register(k, d, c)

Spec == Init /\ [][Next]_vars

\* P-BRAINKEY-02: the key registered for a Nous is its own — never a stranger's or another Nous's.
NoHijack == \A d \in Nous : token[d] # None => token[d] = d

\* P-BRAINKEY-01: a registration was made under the Nous's own Civic-DID.
OwnCivicOnly == \A d \in Nous : under[d] # None => under[d] = d

\* P-BRAINKEY-03: a registered key is never replaced.
TokenStable == [][\A d \in Nous : token[d] # None => token'[d] = token[d]]_vars

\* P-BRAINKEY-01 / P-BRAINKEY-03: a request under someone else's Civic-DID, or with a key a
\* stranger holds, changes nothing.
StrangerChangesNothing ==
    [][\A k \in Keys, d \in Nous, c \in Holders :
        ((c # d \/ k \in Strangers) /\ Register(k, d, c)) => UNCHANGED vars]_vars
=============================================================================

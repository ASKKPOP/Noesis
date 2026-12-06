---------------------------- MODULE AuditChainVersions ----------------------------
(* The audit chain verifier knows two hash versions (D-AUDIT-01, 2026-12-06):
   P-AUDIT-01, P-AUDIT-02, P-AUDIT-03.   grid/src/audit/chain.ts: append, verify, matchesLegacy.

   An entry is [ty, t, v]: event type, creation time, payload value. Its stored hash is a tuple
   <<version, prev stored hash, ty, t, v>>, so equal hashes mean equal inputs (SHA-256 collision
   resistance is assumed). Before the boundary B the old code appended a LEGACY-version hash for the
   types it recorded (LegacyTypes); after it, only the canonical version. The verifier accepts an
   entry when its stored hash is the canonical one for its fields, or the legacy one when the entry
   is created by B at the latest and has a recorded type.

   `honest` is a ghost: the entries as appended. Attacks: change a field and keep the stored hash
   (Tamper), delete an entry, swap two, and ForgeLate: recompute a LEGACY hash for a changed late
   entry (what a looser verifier would accept).

   One attack, after the honest history (no honest append and no second attack once one has been made).

   Able to fail: AcceptLegacyAlways = TRUE (no boundary or type check) breaks Sound through
   ForgeLate; IgnoreLink = TRUE (the link to the previous hash not checked) breaks Sound through
   Delete and Swap. *)
EXTENDS Naturals, Sequences

CONSTANTS Types, LegacyTypes, Vals, MaxT, B, MaxLen, AcceptLegacyAlways, IgnoreLink

VARIABLES chain,     \* sequence of [e |-> [ty, t, v], h |-> stored hash]
          honest,    \* ghost: sequence of [ty, t, v] as appended
          tampered   \* ghost: has any attack been made

vars == <<chain, honest, tampered>>

Entry == [ty : Types, t : 0..MaxT, v : Vals]

HC(prev, e) == <<"canon", prev, e.ty, e.t, e.v>>
HL(prev, e) == <<"legacy", prev, e.ty, e.t, e.v>>

LegacyOk(e) == AcceptLegacyAlways \/ (e.t <= B /\ e.ty \in LegacyTypes)

Genesis == <<"genesis">>
LastHash(c) == IF c = <<>> THEN Genesis ELSE c[Len(c)].h

\* An element is [e, p, h]: the entry, the previous hash it records, its stored hash.
\* The real verify() checks p against the previous element's h, then recomputes from p.
LinkOk(c, i) == IgnoreLink \/ c[i].p = IF i = 1 THEN Genesis ELSE c[i - 1].h

HashOk(c, i) ==
    \/ c[i].h = HC(c[i].p, c[i].e)
    \/ (LegacyOk(c[i].e) /\ c[i].h = HL(c[i].p, c[i].e))

Verify(c) == \A i \in 1..Len(c) : LinkOk(c, i) /\ HashOk(c, i)

Init == chain = <<>> /\ honest = <<>> /\ tampered = FALSE

AppendEntry(e) ==
    /\ ~tampered /\ Len(chain) < MaxLen
    /\ \E h \in {HC(LastHash(chain), e)} \cup
                (IF e.t <= B /\ e.ty \in LegacyTypes THEN {HL(LastHash(chain), e)} ELSE {}) :
           chain' = Append(chain, [e |-> e, p |-> LastHash(chain), h |-> h])
    /\ honest' = Append(honest, e)
    /\ UNCHANGED tampered

Tamper(i, e) ==
    /\ ~tampered
    /\ i \in 1..Len(chain) /\ e # chain[i].e
    /\ chain' = [chain EXCEPT ![i].e = e]
    /\ tampered' = TRUE /\ UNCHANGED honest

Delete(i) ==
    /\ ~tampered
    /\ i \in 1..Len(chain)
    /\ chain' = SubSeq(chain, 1, i - 1) \o SubSeq(chain, i + 1, Len(chain))
    /\ tampered' = TRUE /\ UNCHANGED honest

Swap(i) ==
    /\ ~tampered
    /\ i \in 1..(Len(chain) - 1) /\ chain[i] # chain[i + 1]
    /\ chain' = [chain EXCEPT ![i] = chain[i + 1], ![i + 1] = chain[i]]
    /\ tampered' = TRUE /\ UNCHANGED honest

ForgeLate(i, e) ==
    /\ ~tampered
    /\ i \in 1..Len(chain) /\ e.t > B /\ e # chain[i].e
    /\ chain' = [chain EXCEPT ![i] = [e |-> e, p |-> chain[i].p, h |-> HL(chain[i].p, e)]]
    /\ tampered' = TRUE /\ UNCHANGED honest

Next ==
    \/ \E e \in Entry : AppendEntry(e)
    \/ \E i \in 1..MaxLen, e \in Entry : Tamper(i, e) \/ ForgeLate(i, e)
    \/ \E i \in 1..MaxLen : Delete(i) \/ Swap(i)

Spec == Init /\ [][Next]_vars

Fields == [i \in 1..Len(chain) |-> chain[i].e]

TypeOK == /\ Len(chain) <= MaxLen /\ Len(honest) <= MaxLen /\ tampered \in BOOLEAN

\* P-AUDIT-01: a chain nobody touched always verifies, in either version.
Complete == ~tampered => Verify(chain)

\* P-AUDIT-01/03: a chain that verifies is a PREFIX of the one that was appended: no field changed, no
\* entry removed from the middle or the front, none swapped, none forged. Cutting off the tail is not
\* seen by a hash chain alone (the head must be published elsewhere) -- true of the chain before this
\* change as well, and not claimed here.
IsPrefix(a, b) == Len(a) <= Len(b) /\ \A i \in 1..Len(a) : a[i] = b[i]
Sound == Verify(chain) => IsPrefix(Fields, honest)

\* P-AUDIT-02: a legacy hash is accepted only on an entry created by B with a recorded type.
LegacyClosed ==
    \A i \in 1..Len(chain) :
        (Verify(chain) /\ chain[i].h = HL(chain[i].p, chain[i].e) /\ chain[i].h # HC(chain[i].p, chain[i].e))
            => (chain[i].e.t <= B /\ chain[i].e.ty \in LegacyTypes)
=============================================================================

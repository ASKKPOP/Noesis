---------------------------- MODULE BrainInstall ----------------------------
(* The Nous app installs the Brain by itself (operator 2026-12-02).
   apps/nous-mac/Sources/NousMac/BrainInstaller.swift  installLatest: download -> verify the
   Ed25519 signature -> check every tar entry -> extract into staging -> uv sync -> move into place;
   BrainRelease.settings switches to it only when all of that finished.
   The world may hold forged releases (anyone can upload a file; only CI holds the key), and any
   step may fail (network, disk, uv). P-BRAININST-01 only a signed Brain is ever used;
   P-BRAININST-04 a failed attempt changes nothing in use; P-BRAININST-02 never a downgrade. *)
EXTENDS Naturals, FiniteSets

CONSTANTS Versions, MaxOps

None == 0
Releases == Versions \X BOOLEAN          \* <<version, signed by the release key>>

VARIABLES
    published,   \* releases on GitHub (genuine and forged)
    inUse,       \* the version the app runs (None = no Brain yet)
    stage,       \* "idle" | "downloaded" | "verified" | "extracted" | "ready"
    cand,        \* the release being installed
    ops

vars == <<published, inUse, stage, cand, ops>>

Genuine == {r[1] : r \in {x \in published : x[2]}}

TypeOK ==
    /\ published \subseteq Releases
    /\ inUse \in Versions \cup {None}
    /\ stage \in {"idle", "downloaded", "verified", "extracted", "ready"}
    /\ cand \in Releases \cup {<<None, FALSE>>}
    /\ ops \in 0..MaxOps

Init == published = {} /\ inUse = None /\ stage = "idle" /\ cand = <<None, FALSE>> /\ ops = 0

Tick == ops' = ops + 1 /\ ops < MaxOps

\* CI publishes a signed release; anyone may also put up an unsigned (forged) one.
Publish(r) == r \notin published /\ published' = published \cup {r} /\ UNCHANGED <<inUse, stage, cand>> /\ Tick

\* The app takes the newest release that is newer than what it runs (signed or not: it cannot
\* tell yet).
Download == stage = "idle" /\ \E r \in published :
    /\ r[1] > inUse
    /\ \A o \in published : o[1] <= r[1]
    /\ cand' = r /\ stage' = "downloaded" /\ UNCHANGED <<published, inUse>> /\ Tick

\* The signature check: only a release signed by the key passes.
Verify == stage = "downloaded" /\ cand[2] /\ stage' = "verified" /\ UNCHANGED <<published, inUse, cand>> /\ Tick
Extract == stage = "verified" /\ stage' = "extracted" /\ UNCHANGED <<published, inUse, cand>> /\ Tick
Setup == stage = "extracted" /\ stage' = "ready" /\ UNCHANGED <<published, inUse, cand>> /\ Tick
\* Only now the settings switch to the new Brain.
Commit == stage = "ready" /\ inUse' = cand[1] /\ stage' = "idle" /\ cand' = <<None, FALSE>>
    /\ UNCHANGED published /\ Tick

\* Any step can fail: a bad signature, a refused tar entry, a network or uv failure. The attempt
\* is dropped; what is in use is untouched.
Fail == stage \in {"downloaded", "verified", "extracted", "ready"}
    /\ stage' = "idle" /\ cand' = <<None, FALSE>> /\ UNCHANGED <<published, inUse>> /\ Tick

Next == \/ \E r \in Releases : Publish(r)
        \/ Download \/ Verify \/ Extract \/ Setup \/ Commit \/ Fail

Spec == Init /\ [][Next]_vars

\* P-BRAININST-01: the Brain in use was signed by the release key.
OnlySignedInUse == inUse = None \/ inUse \in Genuine
\* Past the signature check, the candidate is signed.
StagedIsSigned == stage \in {"verified", "extracted", "ready"} => cand[2]
\* P-BRAININST-04 (step form): a failed attempt leaves the Brain in use unchanged.
FailKeepsInUse == [][Fail => UNCHANGED inUse]_vars
\* P-BRAININST-02: the Brain in use never goes back to an older one.
NeverDowngrade == [][inUse' >= inUse]_vars
=============================================================================

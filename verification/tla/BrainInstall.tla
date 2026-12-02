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
    candWorks,   \* whether the candidate, once in its final folder, actually starts
    inUseWorks,  \* whether the Brain in use starts
    ops

vars == <<published, inUse, stage, cand, candWorks, inUseWorks, ops>>

Genuine == {r[1] : r \in {x \in published : x[2]}}

TypeOK ==
    /\ published \subseteq Releases
    /\ inUse \in Versions \cup {None}
    /\ stage \in {"idle", "downloaded", "verified", "extracted", "ready", "placed", "checked"}
    /\ candWorks \in BOOLEAN /\ inUseWorks \in BOOLEAN
    /\ cand \in Releases \cup {<<None, FALSE>>}
    /\ ops \in 0..MaxOps

Init == published = {} /\ inUse = None /\ stage = "idle" /\ cand = <<None, FALSE>> /\ ops = 0
        /\ candWorks = FALSE /\ inUseWorks = TRUE

Tick == ops' = ops + 1 /\ ops < MaxOps

\* CI publishes a signed release; anyone may also put up an unsigned (forged) one.
Publish(r) == r \notin published /\ published' = published \cup {r}
    /\ UNCHANGED <<inUse, stage, cand, candWorks, inUseWorks>> /\ Tick

\* The app takes the newest release that is newer than what it runs (signed or not: it cannot
\* tell yet).
Download == stage = "idle" /\ \E r \in published :
    /\ r[1] > inUse
    /\ \A o \in published : o[1] <= r[1]
    /\ cand' = r /\ stage' = "downloaded" /\ UNCHANGED <<published, inUse, candWorks, inUseWorks>> /\ Tick

\* The signature check: only a release signed by the key passes.
Keep == UNCHANGED <<published, inUse, cand, inUseWorks>>
Verify == stage = "downloaded" /\ cand[2] /\ stage' = "verified" /\ Keep /\ UNCHANGED candWorks /\ Tick
Extract == stage = "verified" /\ stage' = "extracted" /\ Keep /\ UNCHANGED candWorks /\ Tick
\* uv sync succeeds; whether the result will still start from its final folder is not known here.
Setup == stage = "extracted" /\ stage' = "ready" /\ Keep /\ candWorks' \in BOOLEAN /\ Tick
\* Moved into its final folder (the old copy of this version set aside).
Place == stage = "ready" /\ stage' = "placed" /\ Keep /\ UNCHANGED candWorks /\ Tick
\* `python -I -c "import noesis_brain"` from the final folder.
Check == stage = "placed" /\ candWorks /\ stage' = "checked" /\ Keep /\ UNCHANGED candWorks /\ Tick
\* Only now the settings switch to the new Brain.
Commit == stage = "checked" /\ inUse' = cand[1] /\ inUseWorks' = candWorks /\ stage' = "idle"
    /\ cand' = <<None, FALSE>> /\ UNCHANGED <<published, candWorks>> /\ Tick

\* Any step can fail: a bad signature, a refused tar entry, a network or uv failure. The attempt
\* is dropped; what is in use is untouched.
Fail == stage \in {"downloaded", "verified", "extracted", "ready", "placed"}
    /\ stage' = "idle" /\ cand' = <<None, FALSE>> /\ UNCHANGED <<published, inUse, candWorks, inUseWorks>> /\ Tick

Next == \/ \E r \in Releases : Publish(r)
        \/ Download \/ Verify \/ Extract \/ Setup \/ Place \/ Check \/ Commit \/ Fail

Spec == Init /\ [][Next]_vars

\* P-BRAININST-01: the Brain in use was signed by the release key.
OnlySignedInUse == inUse = None \/ inUse \in Genuine
\* Past the signature check, the candidate is signed.
StagedIsSigned == stage \in {"verified", "extracted", "ready", "placed", "checked"} => cand[2]
\* The Brain in use starts from its folder (the 2026-12-02 bug: it did not).
InUseStarts == inUseWorks
\* P-BRAININST-04 (step form): a failed attempt leaves the Brain in use unchanged.
FailKeepsInUse == [][Fail => UNCHANGED inUse]_vars
\* P-BRAININST-02: the Brain in use never goes back to an older one.
NeverDowngrade == [][inUse' >= inUse]_vars
=============================================================================

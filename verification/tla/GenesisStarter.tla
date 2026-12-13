---------------------------- MODULE GenesisStarter -------------------------
EXTENDS Naturals

CONSTANT DraftText
Starters == 1..5
OfficialSource(i) == i

VARIABLES selected, drafts, download, queued
vars == <<selected, drafts, download, queued>>

EmptyDownload == [starter |-> 0, text |-> "original", source |-> 0]
Document(i, text, source) == [starter |-> i, text |-> text, source |-> source]

Init ==
    /\ selected = 1
    /\ drafts = [i \in Starters |-> "original"]
    /\ download = EmptyDownload
    /\ queued = 0

Select(i) ==
    /\ selected' = i
    /\ UNCHANGED <<drafts, download, queued>>

Edit(text) ==
    /\ drafts' = [drafts EXCEPT ![selected] = text]
    /\ UNCHANGED <<selected, download, queued>>

Export ==
    /\ download' = Document(selected, drafts[selected], OfficialSource(selected))
    /\ UNCHANGED <<selected, drafts, queued>>

Next ==
    \/ \E i \in Starters : Select(i)
    \/ \E text \in DraftText : Edit(text)
    \/ Export

Spec == Init /\ [][Next]_vars

TypeOK ==
    /\ selected \in Starters
    /\ drafts \in [Starters -> DraftText]
    /\ download \in [starter : 0..5, text : DraftText, source : 0..5]
    /\ queued \in Nat

\* P-START-01. Each draft persists during selection, editing cannot change
\* other slots, and a download captures only the selected draft and its source.
DraftSafety ==
    /\ (selected' # selected => drafts' = drafts)
    /\ (\A i \in Starters \ {selected} : drafts'[i] = drafts[i])
    /\ (download' # download =>
        /\ selected' = selected /\ drafts' = drafts
        /\ download'.starter = selected
        /\ download'.text = drafts[selected]
        /\ download'.source = OfficialSource(selected))

SafeEditing == [][DraftSafety]_vars
LocalOnly == queued = 0
=============================================================================

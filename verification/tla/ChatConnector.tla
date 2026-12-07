--------------------------- MODULE ChatConnector ---------------------------
(* P-CHATCONN-01..03.
   Connectors added or removed from chat (my_connector_add, my_connector_remove), 2026-12-06.
   brain/src/noesis_brain/rpc/handler.py   local_chat (_pending_setting, _pending_connector)
   brain-rs/server/src/brain.rs            chat_turn_with (pending_setting, pending_connector)
   apps/nous-mac/Sources/NousMac/ChatActions.swift   ChatConnector.apply
   The ChatSetting shape, extended. Chat turns follow each other; each is a stream or not, and its
   message is the confirming words or something else. A streamed turn the model answers may ask about
   one change: a setting, an add of a connector name (with or without secret names) or a removal of a
   name. Settings and connectors share the one pending slot.
   The ask is not limited by the file: the Brain's own checks (a new name, a listed name) read the file
   at ask time, and the app must not rely on them (the file can change before the app applies, e.g. by
   an earlier add's Typed step), so the app's refusals are checked for every name.
   mcp.json is `listed` (its server names) with `refs` (the secret names each references); the Keychain
   maps a secret name to a value or NoValue. Values are a separate set that enters only through Typed.
   P-CHATCONN-01: a change is shown only on a streamed turn that says the confirming words right after
   the turn that asked about it, and one question shows at most one.
   P-CHATCONN-02: no event or pending change ever holds a secret value.
   P-CHATCONN-03: the file and Keychain change only for a shown change; an add with secrets is written
   only by the owner's Typed step; a removal deletes only secrets no listed name still references. *)
EXTENDS Integers, Sequences, FiniteSets

CONSTANTS Names, Secrets, Values, MaxTurns

VARIABLES turn, pending, askedAt, shown, listed, refs, keychain, awaiting, addedBy

vars == <<turn, pending, askedAt, shown, listed, refs, keychain, awaiting, addedBy>>
None == "none"
NoValue == "novalue"
\* Nothing pending (a record, so it compares with a change).
NoChange == [kind |-> "none", name |-> None, secrets |-> {}]

SettingChange == [kind : {"setting"}, name : {None}, secrets : {{}}]
AddChange == [kind : {"add"}, name : Names, secrets : SUBSET Secrets]
RemoveChange == [kind : {"remove"}, name : Names, secrets : {{}}]
Change == SettingChange \cup AddChange \cup RemoveChange

Held(s) == keychain[s] # NoValue

\* A consistent file to start from: every secret a listed server references is in the Keychain.
\* Two servers may reference one secret, so "its own secrets only" can fail.
Init ==
    /\ turn = 0 /\ pending = NoChange /\ askedAt = 0 /\ shown = <<>> /\ awaiting = {}
    /\ listed \in SUBSET Names
    /\ refs \in [Names -> SUBSET Secrets]
    /\ \A n \in Names \ listed : refs[n] = {}
    /\ keychain \in [Secrets -> Values \cup {NoValue}]
    /\ \A n \in listed : \A s \in refs[n] : Held(s)
    /\ addedBy = [n \in Names |-> IF n \in listed THEN "init" ELSE None]

\* ChatConnector.apply, add: a listed name is refused; without secrets it is written at once; with
\* secrets the app opens its sheet and nothing is written yet.
ApplyAdd(c) ==
    IF c.name \in listed THEN UNCHANGED <<listed, refs, keychain, awaiting, addedBy>>
    ELSE IF c.secrets = {} THEN
        /\ listed' = listed \cup {c.name}
        /\ refs' = [refs EXCEPT ![c.name] = {}]
        /\ addedBy' = [addedBy EXCEPT ![c.name] = "chat"]
        /\ UNCHANGED <<keychain, awaiting>>
    ELSE
        /\ awaiting' = awaiting \cup {c}
        /\ UNCHANGED <<listed, refs, keychain, addedBy>>

\* Connectors.secretsToDelete: its own secret names that no other listed server references.
ToDelete(n) == {s \in refs[n] : \A m \in listed \ {n} : s \notin refs[m]}

\* ChatConnector.apply, remove: an unlisted name is refused; else removing + secretsToDelete.
ApplyRemove(c) ==
    IF c.name \notin listed THEN UNCHANGED <<listed, refs, keychain, awaiting, addedBy>>
    ELSE
        /\ listed' = listed \ {c.name}
        /\ refs' = [refs EXCEPT ![c.name] = {}]
        /\ keychain' = [s \in Secrets |-> IF s \in ToDelete(c.name) THEN NoValue ELSE keychain[s]]
        /\ addedBy' = [addedBy EXCEPT ![c.name] = None]
        /\ UNCHANGED awaiting

Apply(c) ==
    CASE c.kind = "add" -> ApplyAdd(c)
      [] c.kind = "remove" -> ApplyRemove(c)
      [] OTHER -> UNCHANGED <<listed, refs, keychain, awaiting, addedBy>>

\* The confirming words, on a stream, with something pending: it is shown, no model runs, the app applies.
Confirm(streamed) ==
    /\ pending # NoChange
    /\ shown' = Append(shown, [change |-> pending, at |-> turn + 1, asked |-> askedAt, stream |-> streamed])
    /\ Apply(pending)
    /\ pending' = NoChange /\ UNCHANGED askedAt

\* Any other turn: what was pending is dropped; a streamed turn's model may ask about a new change.
Other(streamed) ==
    /\ \/ pending' = NoChange /\ UNCHANGED askedAt
       \/ /\ streamed
          /\ \E c \in Change : pending' = c
          /\ askedAt' = turn + 1
    /\ UNCHANGED <<shown, listed, refs, keychain, awaiting, addedBy>>

Turn ==
    /\ turn < MaxTurns /\ turn' = turn + 1
    /\ \E streamed \in BOOLEAN, yes \in BOOLEAN :
          IF streamed /\ yes /\ pending # NoChange THEN Confirm(streamed) ELSE Other(streamed)

\* The owner types every value in the app's sheet and clicks Add; the sheet saves as the pane does
\* (a name listed by now is refused).
Typed(c) ==
    /\ awaiting' = awaiting \ {c}
    /\ IF c.name \in listed THEN UNCHANGED <<listed, refs, keychain, addedBy>>
       ELSE \E typed \in [c.secrets -> Values] :
            /\ listed' = listed \cup {c.name}
            /\ refs' = [refs EXCEPT ![c.name] = c.secrets]
            /\ keychain' = [s \in Secrets |-> IF s \in c.secrets THEN typed[s] ELSE keychain[s]]
            /\ addedBy' = [addedBy EXCEPT ![c.name] = "typed"]
    /\ UNCHANGED <<turn, pending, askedAt, shown>>

\* The owner closes the sheet without typing: nothing changes.
Cancel(c) ==
    /\ awaiting' = awaiting \ {c}
    /\ UNCHANGED <<turn, pending, askedAt, shown, listed, refs, keychain, addedBy>>

Next == Turn \/ \E c \in awaiting : Typed(c) \/ Cancel(c)
Spec == Init /\ [][Next]_vars

TypeOK ==
    /\ turn \in 0..MaxTurns
    /\ pending \in Change \cup {NoChange}
    /\ askedAt \in 0..MaxTurns
    /\ listed \subseteq Names
    /\ refs \in [Names -> SUBSET Secrets]
    /\ keychain \in [Secrets -> Values \cup {NoValue}]
    /\ awaiting \subseteq AddChange
    /\ addedBy \in [Names -> {None, "init", "chat", "typed"}]
    /\ \A i \in 1..Len(shown) : shown[i].change \in Change

\* P-CHATCONN-01
OnlyOnStream == \A i \in 1..Len(shown) : shown[i].stream
OnlyRightAfterAsking == \A i \in 1..Len(shown) : shown[i].at = shown[i].asked + 1
OncePerQuestion == \A i, j \in 1..Len(shown) : i # j => shown[i].asked # shown[j].asked

\* P-CHATCONN-02: what chat holds (pending, events) names servers and secret names, never a value.
NoValueIn(c) == c.name \notin Values /\ c.secrets \cap Values = {}
NoValueInChat ==
    /\ NoValueIn(pending)
    /\ \A i \in 1..Len(shown) : NoValueIn(shown[i].change)

\* P-CHATCONN-03: a server written straight from chat carries no secrets; one with secrets got into the
\* file only by the owner's Typed step, with every value it references in the Keychain.
AddWithSecretsWaitsForTyping == \A n \in listed : addedBy[n] = "chat" => refs[n] = {}
\* P-CHATCONN-03 (P-CONNAPP-04): no step leaves a listed server without a secret it references.
RemoveKeepsShared == \A n \in listed : \A s \in refs[n] : Held(s)
\* P-CHATCONN-03: a sheet waits only for a shown add with secrets.
AwaitingWasShown == \A c \in awaiting : c.secrets # {} /\ \E i \in 1..Len(shown) : shown[i].change = c

\* P-CHATCONN-03: the file and the Keychain change only in a Confirm step that shows an add or a removal
\* (and then only that name's entry), or in a Typed step for a shown add with secrets not yet applied.
File == <<listed, refs, keychain>>
ConfirmChanged ==
    /\ Len(shown') = Len(shown) + 1
    /\ LET c == shown'[Len(shown')].change IN
          /\ c.kind \in {"add", "remove"}
          /\ \A n \in Names \ {c.name} : (n \in listed' <=> n \in listed) /\ refs'[n] = refs[n]
          /\ c.kind = "add" => keychain' = keychain
TypedChanged ==
    /\ shown' = shown
    /\ \E c \in awaiting \ awaiting' :
          /\ c.secrets # {}
          /\ \E i \in 1..Len(shown) : shown[i].change = c
          /\ c.name \notin listed /\ listed' = listed \cup {c.name} /\ refs'[c.name] = c.secrets
          /\ \A s \in Secrets \ c.secrets : keychain'[s] = keychain[s]
FileChangesOnlyAfterShown == [][File' # File => ConfirmChanged \/ TypedChanged]_vars

\* P-CHATCONN-03 (P-CONNAPP-04): a secret leaves the Keychain only with a removed server that
\* referenced it, and only when no server still listed references it.
RemoveDeletesOnlyOwn ==
    [][\A s \in Secrets : (Held(s) /\ keychain'[s] = NoValue) =>
          /\ \E n \in listed \ listed' : s \in refs[n]
          /\ \A m \in listed' : s \notin refs'[m]]_vars
=============================================================================

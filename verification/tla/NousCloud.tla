------------------------------ MODULE NousCloud ------------------------------
EXTENDS FiniteSets
CONSTANT None

Providers == {"local", "claude", "openai"}
Cloud == {"openai"}
Legacy == Providers \ Cloud
Keys == {"claude-key", "openai-key"}
CloudKeys == Keys \ {"claude-key"}

Model(p) == CASE p = "openai" -> "gpt-5.4-mini"
               [] OTHER -> p
Key(p) == CASE p = "openai" -> "openai-key"
             [] p = "claude" -> "claude-key"
             [] OTHER -> None
Origin == "api.openai.com"

VARIABLES preference, saved, running, joined, model, exported, external, sent, pending, shown
vars == <<preference, saved, running, joined, model, exported, external, sent, pending, shown>>

Init ==
    /\ preference = "local" /\ saved = {}
    /\ running = None /\ joined = FALSE /\ model = None
    /\ exported = {} /\ external = FALSE /\ sent = None /\ pending = FALSE /\ shown = None

Select(p) ==
    /\ preference' = p
    /\ UNCHANGED <<saved, running, joined, model, exported, external, sent, pending, shown>>

ToggleKey(k) ==
    /\ saved' = IF k \in saved THEN saved \ {k} ELSE saved \cup {k}
    /\ UNCHANGED <<preference, running, joined, model, exported, external, sent, pending, shown>>

Launch ==
    /\ (preference = "local" \/ Key(preference) \in saved)
    /\ running' = preference /\ shown' = preference /\ joined' = FALSE /\ model' = Model(preference)
    /\ exported' = IF preference = "local" THEN {} ELSE {Key(preference)}
    /\ external' = (preference \in Legacy)
    /\ pending' = FALSE
    /\ UNCHANGED <<preference, saved, sent>>

Attach(gridSuggestion) ==
    /\ running \in Providers /\ ~joined /\ joined' = TRUE
    /\ model' = IF running \in Cloud THEN model ELSE gridSuggestion
    /\ UNCHANGED <<preference, saved, running, exported, external, sent, pending, shown>>

Infer ==
    /\ running \in Cloud /\ ~pending
    /\ pending' = TRUE
    /\ sent' = [provider |-> running, origin |-> Origin,
                 model |-> model, key |-> Key(running)]
    /\ UNCHANGED <<preference, saved, running, joined, model, exported, external, shown>>

Receive(result) ==
    /\ pending
    /\ pending' = FALSE
    /\ result \in {"success", "refusal", "error", "redirect"}
    /\ UNCHANGED <<preference, saved, running, joined, model, exported, external, sent, shown>>

Next ==
    \/ \E p \in Providers : Select(p)
    \/ \E k \in Keys : ToggleKey(k)
    \/ Launch \/ Infer
    \/ \E suggestion \in {"grid-model", "anthropic-model"} : Attach(suggestion)
    \/ \E result \in {"success", "refusal", "error", "redirect"} : Receive(result)

Spec == Init /\ [][Next]_vars

TypeOK ==
    /\ preference \in Providers /\ saved \subseteq Keys
    /\ running \in Providers \cup {None} /\ joined \in BOOLEAN
    /\ model \in {None, "local", "claude", Model("openai"), "grid-model", "anthropic-model"}
    /\ exported \subseteq Keys /\ external \in BOOLEAN /\ pending \in BOOLEAN /\ shown \in Providers \cup {None}
    /\ sent \in {None} \cup [provider : Cloud, origin : {Origin, "external"},
                          model : {Model("openai"), "grid-model", "anthropic-model"}, key : CloudKeys]

\* P-NOUSCLOUD-01
RequestStaysWithProvider ==
    sent # None => sent.origin = Origin
                 /\ sent.model = Model(sent.provider) /\ sent.key = Key(sent.provider)

\* P-NOUSCLOUD-02
LaunchExportsSelectedCredential ==
    IF running \in Cloud THEN exported = {Key(running)} ELSE exported \cap CloudKeys = {}

\* P-NOUSCLOUD-03
CloudKeepsItsModelAndBoundary ==
    running \in Cloud => model = Model(running) /\ ~external
\* P-NOUSCLOUD-04
DisplayMatchesRunningProvider == running # None => shown = running
=============================================================================

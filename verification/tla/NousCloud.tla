------------------------------ MODULE NousCloud ------------------------------
EXTENDS FiniteSets
CONSTANT None

Providers == {"local", "claude", "openai"}
Cloud == {"openai"}
Legacy == Providers \ Cloud
Keys == {"claude-key", "openai-key"}
CloudKeys == Keys \ {"claude-key"}

OpenAiModels == {"gpt-5.4-mini", "gpt-5.4", "gpt-5.5"}
Model(p, selected) == IF p = "openai" THEN selected ELSE p
Key(p) == CASE p = "openai" -> "openai-key"
             [] p = "claude" -> "claude-key"
             [] OTHER -> None
Origin == "api.openai.com"

VARIABLES preference, saved, running, joined, model, exported, external, sent, pending, shown, selectedModel, launchedModel, shownModel
vars == <<preference, saved, running, joined, model, exported, external, sent, pending, shown, selectedModel, launchedModel, shownModel>>

Init ==
    /\ preference = "local" /\ saved = {}
    /\ running = None /\ joined = FALSE /\ model = None
    /\ exported = {} /\ external = FALSE /\ sent = None /\ pending = FALSE /\ shown = None
    /\ selectedModel = "gpt-5.4-mini" /\ launchedModel = None /\ shownModel = None

Select(p) ==
    /\ preference' = p
    /\ UNCHANGED <<saved, running, joined, model, exported, external, sent, pending, shown, selectedModel, launchedModel, shownModel>>

SelectOpenAiModel(choice) ==
    /\ selectedModel' = choice
    /\ UNCHANGED <<preference, saved, running, joined, model, exported, external, sent, pending, shown, launchedModel, shownModel>>

ToggleKey(k) ==
    /\ saved' = IF k \in saved THEN saved \ {k} ELSE saved \cup {k}
    /\ UNCHANGED <<preference, running, joined, model, exported, external, sent, pending, shown, selectedModel, launchedModel, shownModel>>

Launch ==
    /\ (preference = "local" \/ Key(preference) \in saved)
    /\ running' = preference /\ shown' = preference /\ joined' = FALSE
    /\ launchedModel' = Model(preference, selectedModel)
    /\ model' = launchedModel' /\ shownModel' = launchedModel'
    /\ exported' = IF preference = "local" THEN {} ELSE {Key(preference)}
    /\ external' = (preference \in Legacy)
    /\ pending' = FALSE
    /\ UNCHANGED <<preference, saved, sent, selectedModel>>

Attach(gridSuggestion) ==
    /\ running \in Providers /\ ~joined /\ joined' = TRUE
    /\ model' = IF running \in Cloud THEN model ELSE gridSuggestion
    /\ UNCHANGED <<preference, saved, running, exported, external, sent, pending, shown, selectedModel, launchedModel, shownModel>>

Infer ==
    /\ running \in Cloud /\ ~pending
    /\ pending' = TRUE
    /\ sent' = [provider |-> running, origin |-> Origin,
                 model |-> model, launched |-> launchedModel, key |-> Key(running)]
    /\ UNCHANGED <<preference, saved, running, joined, model, exported, external, shown, selectedModel, launchedModel, shownModel>>

Receive(result) ==
    /\ pending
    /\ pending' = FALSE
    /\ result \in {"success", "refusal", "error", "redirect"}
    /\ UNCHANGED <<preference, saved, running, joined, model, exported, external, sent, shown, selectedModel, launchedModel, shownModel>>

Next ==
    \/ \E p \in Providers : Select(p)
    \/ \E choice \in OpenAiModels : SelectOpenAiModel(choice)
    \/ \E k \in Keys : ToggleKey(k)
    \/ Launch \/ Infer
    \/ \E suggestion \in {"grid-model", "anthropic-model"} : Attach(suggestion)
    \/ \E result \in {"success", "refusal", "error", "redirect"} : Receive(result)

Spec == Init /\ [][Next]_vars

TypeOK ==
    /\ preference \in Providers /\ saved \subseteq Keys
    /\ running \in Providers \cup {None} /\ joined \in BOOLEAN
    /\ selectedModel \in OpenAiModels
    /\ launchedModel \in OpenAiModels \cup {None, "local", "claude"}
    /\ shownModel \in OpenAiModels \cup {None, "local", "claude"}
    /\ model \in OpenAiModels \cup {None, "local", "claude", "grid-model", "anthropic-model"}
    /\ exported \subseteq Keys /\ external \in BOOLEAN /\ pending \in BOOLEAN /\ shown \in Providers \cup {None}
    /\ sent \in {None} \cup [provider : Cloud, origin : {Origin, "external"},
                          model : OpenAiModels \cup {"grid-model", "anthropic-model"},
                          launched : OpenAiModels, key : CloudKeys]

\* P-NOUSCLOUD-01
RequestStaysWithProvider ==
    sent # None => sent.origin = Origin
                 /\ sent.model = sent.launched /\ sent.key = Key(sent.provider)

\* P-NOUSCLOUD-02
LaunchExportsSelectedCredential ==
    IF running \in Cloud THEN exported = {Key(running)} ELSE exported \cap CloudKeys = {}

\* P-NOUSCLOUD-03
CloudKeepsItsModelAndBoundary ==
    running \in Cloud => model = launchedModel /\ ~external
\* P-NOUSCLOUD-04
DisplayMatchesRunningProvider == running # None => shown = running
\* P-NOUSCLOUD-05
RunningModelStaysUntilLaunch ==
    running \in Cloud => launchedModel \in OpenAiModels /\ shownModel = launchedModel /\ model = launchedModel
=============================================================================

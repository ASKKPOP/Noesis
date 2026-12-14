---------------------------- MODULE NousDeepReasoning ----------------------------
EXTENDS Naturals

VARIABLES options, sent, artifact, stage
vars == <<options, sent, artifact, stage>>

Phases == {"plan", "draft", "review"}
Providers == {"openai", "ollama"}
Families == {"qwen3", "gpt-oss", "other"}
ExplicitValues == {"unset", "true", "false"}
Options == [phase : Phases, provider : Providers, family : Families,
            loopback : BOOLEAN, cloudTag : BOOLEAN, explicitThink : ExplicitValues,
            json : BOOLEAN, hasSchema : BOOLEAN, tools : BOOLEAN, images : BOOLEAN, stop : BOOLEAN]

Deep(o) == o.phase # "draft"
Budget(o) == IF Deep(o) THEN 4096 ELSE 900
Local(o) == o.loopback /\ ~o.cloudTag

OpenAIHigh(o) == Deep(o) /\ o.json /\ ~o.tools /\ ~o.images /\ ~o.stop
OllamaDeep(o) == Local(o) /\ Deep(o) /\ o.json /\ o.explicitThink = "unset"

Effort(o) ==
    IF o.provider = "openai" THEN IF OpenAIHigh(o) THEN "high" ELSE "none"
    ELSE CASE o.explicitThink = "true" -> "on"
           [] OllamaDeep(o) /\ o.family = "qwen3" -> "on"
           [] OllamaDeep(o) /\ o.family = "gpt-oss" -> "high"
           [] o.family = "gpt-oss" -> "low"
           [] OTHER -> "none"

Format(o) ==
    IF ~o.json THEN "none"
    ELSE IF o.provider = "openai" THEN IF o.tools THEN "none" ELSE "json"
    ELSE IF o.hasSchema /\ Local(o) THEN "schema" ELSE "json"

\* OpenAI model admission is handled upstream. Each abstract OpenAI request
\* uses one of the supported models. "Thinking" models a separate response field.
Project(content, thinking) == content
FinalContents == {"artifact", "empty"}

Init == /\ options \in Options /\ sent = <<>> /\ artifact = "unwritten" /\ stage = "preparing"

Dispatch ==
    /\ stage = "preparing" /\ stage' = "sent"
    /\ UNCHANGED <<options, artifact>>
    /\ sent' = <<Effort(options), Format(options), Budget(options)>>

Record ==
    /\ stage = "sent" /\ stage' = "recorded"
    /\ UNCHANGED <<options, sent>>
    /\ \E content \in FinalContents, thinking \in {"private", "absent"} :
         artifact' = Project(content, thinking)

Finish == /\ stage = "recorded" /\ UNCHANGED vars

Spec == Init /\ [][Dispatch \/ Record \/ Finish]_vars

\* P-NAUTO-10
AllowedDeepReasoning == stage # "preparing" =>
    /\ IF options.provider = "openai"
       THEN ((sent[1] = "high") <=> (Deep(options) /\ options.json /\ ~options.tools /\ ~options.images /\ ~options.stop))
       ELSE /\ (sent[1] = "high") <=> (OllamaDeep(options) /\ options.family = "gpt-oss")
            /\ (sent[1] = "on") <=> (options.explicitThink = "true" \/
                                      (OllamaDeep(options) /\ options.family = "qwen3"))
WritingBudget == stage # "preparing" =>
    /\ (Deep(options) => sent[3] = 4096)
    /\ (~Deep(options) => sent[3] = 900)
StructuredOutputUnchanged == stage # "preparing" =>
    (sent[2] # "none") <=> (options.json /\ (options.provider = "ollama" \/ ~options.tools))
FinalContentOnly == stage = "recorded" => artifact \in FinalContents
=============================================================================

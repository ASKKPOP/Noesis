------------------------------ MODULE HomeWired ------------------------------
(* NOUS.md and skill files in the running Rust Brain (2026-12-07, D-MIND-12).
   docs/superpowers/specs/2026-12-02-nous-md-and-skills-design.md
   brain-rs/server/src/brain.rs      Brain::with_home, home_skills, is_home_skill, local_tools
   brain-rs/server/src/tool_loop.rs  run_tools_with (composes, wraps the tools in WithSkill), use_grid
   the plain model calls             chat, chat_without_tools (brain.rs), decision (mind.rs), economic,
                                     property, social, work_think; conversation.rs composes nothing

   A system prompt is a sequence of parts: "frozen" (the builder's prompt), then the call's notes ("note":
   the tool notes, recap, plan, connectors section, Grid note), then the home layer ("home"). The home the
   Brain started with is fixed; Init takes every kind. `last` is the request that last left for the model.

   P-NOUSMD-03 a request outside the conversation cycle carries "home" exactly once and last when the home
               is not empty, and none when it is.
   P-NOUSMD-04 a conversation-cycle request (a reply to another person on the Grid) carries no "home".
   P-SKILLFILE-04 every tool-loop request offers Skill exactly once, first, when the home has a skill, and the
               loop's own tools unchanged when it has none; GET /local/tools lists what a stream turn offers.
   P-SKILLFILE-02 a body is in a loop's context only after a Skill call naming that skill.
   P-SKILLFILE-05 a use_grid loop leaves "Used my Grid" only when a call other than the home's Skill ran. *)
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS Skills,     \* the skills a home with skills holds
          Asks,       \* every name the model might give the Skill tool (Skills \subseteq Asks)
          MaxTurns,   \* model turns of one loop
          MaxParts    \* parts of a prompt before it leaves (frozen + notes)

\* A loop's own tools, in order (a bound; TLC's cfg takes no sequence): one tool and a Grid tool named "Skill".
LoopTools == <<"own", "Skill">>

Sites == {"chat", "chat_no_tools", "decision", "economic", "property", "social", "work_think", "conversation"}
Loops == {"chat_stream", "tool_cycle", "work_act", "use_grid"}
Homes == SUBSET {"md", "skills"}

VARIABLES home, phase, site, sys, turns, ctx, called, ran, gridUse, wrote, last, listed

vars == <<home, phase, site, sys, turns, ctx, called, ran, gridUse, wrote, last, listed>>

Range(s) == {s[i] : i \in DOMAIN s}
Count(s, x) == Cardinality({i \in DOMAIN s : s[i] = x})

HasLayer == home # {}             \* Home::is_empty is false
HasSkills == "skills" \in home     \* Brain::home_skills is some

\* Brain::with_home
WithHome(s) == IF HasLayer THEN Append(s, "home") ELSE s
\* where a plain generate's prompt leaves: every site composes, the conversation cycle does not
ToModel(st, s) == IF st = "conversation" THEN s ELSE WithHome(s)
\* WithSkill::specs
Offer(tools) == IF HasSkills THEN <<"Skill">> \o SelectSeq(tools, LAMBDA t : t # "Skill") ELSE tools
\* Brain::is_home_skill
HomeSkill(t) == t = "Skill" /\ HasSkills

NoRequest == [site |-> "none", sys |-> <<>>, tools |-> <<>>]

Init == /\ home \in Homes
        /\ phase = "idle" /\ site = "none" /\ sys = <<>> /\ turns = 0
        /\ ctx = {} /\ called = {} /\ ran = {} /\ gridUse = FALSE
        /\ wrote = FALSE /\ last = NoRequest /\ listed = <<>>

\* A call site builds its frozen prompt (build_system_prompt, work_system, TOOL_SYSTEM, ...).
Build(st) == /\ phase = "idle"
             /\ phase' = "built" /\ site' = st /\ sys' = <<"frozen">>
             /\ UNCHANGED <<home, turns, ctx, called, ran, gridUse, wrote, last, listed>>

\* A loop's notes: tools note, recap, plan, the connectors section, the Grid note.
AddNote == /\ phase = "built" /\ site \in Loops /\ Len(sys) < MaxParts
           /\ sys' = Append(sys, "note")
           /\ UNCHANGED <<home, phase, site, turns, ctx, called, ran, gridUse, wrote, last, listed>>

\* A plain model call: the prompt leaves through with_home (Generate), or as is in the conversation cycle.
Generate == /\ phase = "built" /\ site \in Sites
            /\ last' = [site |-> site, sys |-> ToModel(site, sys), tools |-> <<>>]
            /\ phase' = "idle"
            /\ UNCHANGED <<home, site, sys, turns, ctx, called, ran, gridUse, wrote, listed>>

\* finish_decision: the decision's own prompt (not the one that left) goes on to use_grid.
DecideThenUseGrid == /\ phase = "idle" /\ last.site = "decision" /\ site = "decision"
                     /\ phase' = "built" /\ site' = "use_grid" /\ sys' = sys
                     /\ UNCHANGED <<home, turns, ctx, called, ran, gridUse, wrote, last, listed>>

\* run_tools_with starts: the system prompt is composed once for the whole loop.
StartLoop == /\ phase = "built" /\ site \in Loops
             /\ phase' = "loop" /\ sys' = WithHome(sys) /\ turns' = 0
             /\ ctx' = {} /\ called' = {} /\ ran' = {} /\ gridUse' = FALSE /\ wrote' = FALSE
             /\ UNCHANGED <<home, site, last, listed>>

\* One model turn: the request offers WithSkill's specs.
Turn == /\ phase = "loop" /\ turns < MaxTurns
        /\ turns' = turns + 1
        /\ last' = [site |-> site, sys |-> sys, tools |-> Offer(LoopTools)]
        /\ phase' = "answer"
        /\ UNCHANGED <<home, site, sys, ctx, called, ran, gridUse, wrote, listed>>

\* The model calls an offered tool; Skill(a) answers from the home when it has a skill (WithSkill::execute).
Call(t, a) == /\ phase = "answer" /\ t \in Range(last.tools)
              /\ IF HomeSkill(t)
                    THEN /\ called' = called \cup {a}
                         /\ ctx' = IF a \in Skills THEN ctx \cup {a} ELSE ctx
                    ELSE UNCHANGED <<called, ctx>>
              /\ ran' = ran \cup {t}
              /\ gridUse' = (gridUse \/ (site = "use_grid" /\ ~HomeSkill(t)))
              /\ phase' = "loop"
              /\ UNCHANGED <<home, site, sys, turns, wrote, last, listed>>

\* chat_turn: a model without tools, before anything ran, gets the plain chat with the prompt before notes.
NoToolsFallback == /\ phase = "answer" /\ site = "chat_stream" /\ ran = {}
                   /\ phase' = "built" /\ site' = "chat_no_tools" /\ sys' = <<"frozen">>
                   /\ UNCHANGED <<home, turns, ctx, called, ran, gridUse, wrote, last, listed>>

\* The loop ends (a final word, or out of turns). use_grid remembers only a call that was not the home's Skill.
End(said) == /\ \/ phase = "answer"
                \/ phase = "loop" /\ turns = MaxTurns
             /\ wrote' = (site = "use_grid" /\ said /\ (\E t \in ran : ~HomeSkill(t)))
             /\ phase' = "idle" /\ site' = "none"
             /\ UNCHANGED <<home, sys, turns, ctx, called, ran, gridUse, last, listed>>

\* GET /local/tools: WithSkill over the stream turn's tools; runs nothing.
ListTools == /\ phase = "idle"
             /\ listed' = Offer(LoopTools)
             /\ UNCHANGED <<home, phase, site, sys, turns, ctx, called, ran, gridUse, wrote, last>>

Next == \/ \E st \in Sites \cup Loops : Build(st)
        \/ AddNote \/ Generate \/ DecideThenUseGrid \/ StartLoop \/ Turn
        \/ \E t \in Range(LoopTools) \cup {"Skill"}, a \in Asks : Call(t, a)
        \/ NoToolsFallback
        \/ \E said \in BOOLEAN : End(said)
        \/ ListTools

Spec == Init /\ [][Next]_vars

TypeOK == /\ home \in Homes
          /\ phase \in {"idle", "built", "loop", "answer"}
          /\ turns \in 0..MaxTurns
          /\ ctx \subseteq Skills /\ called \subseteq Asks
          /\ wrote \in BOOLEAN /\ gridUse \in BOOLEAN

\* P-NOUSMD-03
HomeOnceLast == last.site \notin {"none", "conversation"} =>
                    IF HasLayer THEN Count(last.sys, "home") = 1 /\ last.sys[Len(last.sys)] = "home"
                                ELSE Count(last.sys, "home") = 0
\* P-NOUSMD-04
NoHomeToStrangers == last.site = "conversation" => Count(last.sys, "home") = 0
\* P-SKILLFILE-04
SkillOffered == /\ last.site \in Loops =>
                     IF HasSkills THEN Count(last.tools, "Skill") = 1 /\ Head(last.tools) = "Skill"
                                  ELSE last.tools = LoopTools
                /\ (listed # <<>> /\ last.site = "chat_stream") => listed = last.tools
\* P-SKILLFILE-02
OnlyByName == ctx \subseteq (called \cap Skills) /\ (~HasSkills => ctx = {})
\* P-SKILLFILE-05 (`wrote`: the loop that ended last wrote "Used my Grid"; gridUse: a call in it that was not
\* the home's Skill)
SkillAloneIsNotGridUse == wrote => gridUse
=============================================================================

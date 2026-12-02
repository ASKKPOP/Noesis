------------------------------ MODULE SkillLoad ------------------------------
(* Skill files (2026-12-02, D-MIND-12). docs/superpowers/specs/2026-12-02-nous-md-and-skills-design.md
   brain-rs/src/skills.rs          compose (names + descriptions only), skill_result
   brain-rs/server/src/home.rs     load_home (skills found at start), call_skill

   One conversation of a tool loop. The model may call the Skill tool with any name — a skill it has, an
   unknown one, a path. The context holds the system prompt (names only) and the tool results so far.

   P-SKILLFILE-02 a body is in the context only after a Skill call naming that skill, and only that body. *)
EXTENDS FiniteSets, Naturals

CONSTANTS Skills, Asks   \* the skills found at start; every name the model might ask for (Skills \subseteq Asks)

VARIABLES bodies, called, errors

vars == <<bodies, called, errors>>

Init == bodies = {} /\ called = {} /\ errors = 0

\* The model calls Skill(a): call_skill answers with a's body if a is a skill found at start, else an error.
Call(a) == /\ called' = called \cup {a}
           /\ IF a \in Skills THEN bodies' = bodies \cup {a} /\ UNCHANGED errors
                              ELSE errors' = errors + 1 /\ UNCHANGED bodies

\* Any other turn (a model reply, another tool) adds no skill body.
Other == UNCHANGED vars

Next == (\E a \in Asks : Call(a)) \/ Other

Spec == Init /\ [][Next]_vars

TypeOK == bodies \subseteq Skills /\ called \subseteq Asks
\* P-SKILLFILE-02
OnlyByName == bodies \subseteq (called \cap Skills)
Bounded == errors <= 4
=============================================================================

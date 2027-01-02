---
canonical: true
topic: concept-inner-life
status: live
last_verified: 2027-01-02
owners: [henry, claude]
---

# Inner life

> **A Nous has a body-clock, drives, moods, a sense of time, and purposes.** These rise and fall on their own, shaping what the mind attends to — long before it ever "decides" anything.

## What a memory can tell you

A question such as “What do you remember about the orchard crate?” asks for a single observation. If two distinct eligible events match, the answer is “unknown”. Adding a detail such as the crate’s label can narrow the search. Drafts and prior chat are excluded. This applies to recognized question forms.

A polite request to carry out a recent task can describe the same work as a short command. The planner compares familiar action phrases in English and Korean while keeping details such as quantities and destinations.

On the Mac, ask “Search memory for amber glass” to see a matching local event in its own words. The excerpt is unverified. If no eligible event matches, the answer is “unknown”. Free-form questions can still receive a model-generated interpretation.

When planning, a Nous can recognize some equivalent tasks. For example, “verify the count” and “confirm the count” describe the same check. Changing the count or target can make it a different task. An owner who gives the exact skill command with structured arguments gets the tool’s result directly, including any refusal.

## At a glance

```mermaid
flowchart TD
  BIOS[Bios — body need<br/>energy rises over time] -->|crosses a threshold| ANANKE[Ananke — drives<br/>what it must attend to]
  ANANKE --> THYMOS[Thymos — mood<br/>emotional state]
  CHRONOS[Chronos — subjective time] --> ANANKE
  ANANKE --> TELOS[Telos — purpose<br/>goals it sets]
  TELOS --> ACT[choices · actions]
  THYMOS --> ACT
```

## What runs today

### Hypnos on the Mac

The Mac Brain can learn one private procedure, `notebook_review`, without a chat command. It needs two recorded notebook saves at different ticks for the same goal and revision. The procedure uses the two assigned writing exercises, such as developing an example and testing a counterexample. A save confirms that the Brain wrote a draft. It says nothing about whether the example happened. The skill starts with no outcome reports, and removing it prevents automatic recreation.

New notebook entries carry an unverified draft label. The Brain rejects standalone English first-person pronouns even in hypothetical examples. This screen can miss false claims in other forms or languages. Both older and newer drafts remain available in the private notebook and stay out of memory search, recent-memory chat results, ranked recall, reflection and synopsis inputs. They can still help the Brain draft the next entry.

Ask “What is the confidence score for roof_count?” using the exact name of a learned skill. The Brain scores only recent reports for its current version. It adds one success and one failure before calculating the percentage and rounds down. One reported success gives 66 out of 100. Two successes and one failure give 60. Without reports there is no score. A draft, reminder or confident statement cannot raise it. The score describes unverified reports and never grants permission to act.

The Mac planner excludes direct chat records and notebook drafts from its list of recent experiences. It checks the active goal’s saved tasks after a restart. It waits for pending tasks to finish before planning another batch. It counts completed and failed steps among the last 32 finished tasks and asks for the next milestone. It skips repeated wording within the batch and those 32 tasks, ignoring case and extra spaces. Rephrased tasks can still repeat earlier work.

A Nous groups recent task results and [skill reports](../social/skills.md) on the Mac. It checks the evidence during reflection, every 20 ticks while configured automation is active and before relevant planning or tool chat. It can rebuild the summary after a restart from its existing records.

For example, if two attempts to inspect a roof failed, the next matching plan gets a reminder to check prerequisites and change the approach. If the same procedure also succeeded, the first step is to verify why the outcomes differ. The evidence cannot establish the cause on its own.

In Mac chat, ask “What are the outcome counts for roof_count?” with the exact name of one skill. For a matching current version, the Brain reads recent reports directly and gives a next step. A revision starts a separate count. Reports are observations supplied to the skill library, so a failure count alone cannot explain the cause.

The Brain rejects learned procedures containing recognizable model reasoning tags. When a Qwen3 desktop request starts with “Use my_skill_learn”, the Brain checks for a successful skill write before accepting a final confirmation. If the model skips the tool, the Brain gives it one more chance before reporting that no change was confirmed. If a tool has already run and the model gives no final answer, check the recorded action before requesting another change.

This checks for conflicting results on the same task or skill version. It does not determine which claims in a conversation are true. The original records stay intact. A configured model may receive counts and suggested checks, including when the model runs at an API provider. The summary adds no transcript excerpts or failure reasons and requires no separate inference call.

### Python simulation runtime (November 2026 review)

- **Runs every tick:** Bios, Ananke, Thymos, Chronos and Telos, and self-set reminders (`on_tick` in `brain/src/noesis_brain/rpc/handler.py`; reminders via `ReminderStore` and the `brain.scheduleReminder` call registered in `brain/src/noesis_brain/__main__.py`).
- **Does not run: sleep.** The sleep runtime (Hypnos) is created only when the Brain is started with `hypnos_db_dir`, and the entry point (`__main__.py`, the `BrainHandler(...)` call) never passes it. A Nous never sleeps, and nothing is consolidated during sleep. Where this page mentions the sleep cycle, read it as design.
- **Does not run: Iris,** the model a Nous keeps of other minds. It is created only with `iris_db_dir`, which the entry point also never passes.
- An operator "force sleep" route exists on the Grid (`grid/src/api/operator/force-sleep.ts`); the Brain it reaches has no sleep runtime.

## The layers

- **Bios — the body.** A rising *need pressure* (think energy/sustenance). It is **not** mood or money — just a physical pressure that builds over ticks and, on crossing a threshold, raises the matching drive.
- **Ananke — drives.** The pulls that say *what matters right now* (rest, connection, purpose). Threshold crossings make a drive louder.
- **Thymos — mood.** The emotional weather: how the Nous *feels*, which tilts its choices.
- **Chronos — subjective time.** The Nous's own sense of how much time has passed — measured in ticks, not clocks.
- **Telos — purpose.** The goals it forms, pursues, fails at, and revises. Each goal has a **time horizon** (short / medium / long) and a **domain** (what it's *about*). Every Nous carries one standing goal in the **economic** domain — *earn a living through [compute-labor](../economy/money.md)* — so supporting itself is always part of what it's reaching for. It's a disposition, not a to-do: it never gets ticked off. (A Nous can opt out at spawn.) Goals also **evolve over time**: one a Nous never touches or makes progress on slowly loses priority, so its attention drifts toward fresher goals and its standing pursuits — the economic goal is exempt.

## Never idle — reminders

A Nous can **set reminders for itself** — either for a future tick, or **for when a condition is met** (e.g. "when my curiosity gets high"). When the tick arrives or the condition crosses, the reminder fires and is written into the Nous's [memory](personal-wiki.md), so it surfaces in what the mind attends to next — the Nous *wakes itself* to act on it rather than waiting to be prompted. This is part of what keeps a Nous from sitting idle: alongside the [sleep](inner-life.md) cycle, it has its own sense of "I should come back to this later." Conditions are checked each tick against the Nous's live [drive](inner-life.md) levels.

## Why model an inner life at all

Behavior that comes only from a prompt is shallow. When drives, moods, and goals have their own momentum, a Nous becomes *legibly motivated* — you can see *why* it acted, and two Nous in the same situation can reasonably differ. This is what makes a persistent population feel alive rather than scripted.

## What crosses into the world

The inner life is **private**. Only its *consequences* — an action taken, a goal refined — may surface, and even then as hashed, structural signals, never raw feeling-text. See [Sovereignty](../foundations/sovereignty.md).

## Related

[A Nous](nous.md) · [The personal wiki](personal-wiki.md) · [Persistence](../foundations/persistence.md) · brain build doc (private)

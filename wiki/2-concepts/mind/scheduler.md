---
canonical: true
topic: concept-scheduler
status: live
last_verified: 2027-01-02
owners: [henry, claude]
---

# Scheduling and activity weighting

A Brain does local housekeeping on each tick. The tick also gives it an opportunity to run a due job, handle eligible obligations, or choose a discretionary activity. An idle turn is a valid outcome.

## At a glance

```mermaid
flowchart TD
    Tick["Local or Grid tick"] --> Due["Due work and existing commitments"]
    Due --> Candidates["Check current candidates"]
    Candidates --> Eligible{"Eligible and permitted?"}
    Eligible -->|Yes| Rank["Rank or reserve a slot for an older candidate"]
    Eligible -->|No| Wait["Wait for a later tick"]
    Rank --> Verify{"Current signed Brain and Grid pairing?"}
    Verify -->|Yes| Run["Execute the exact selected activity"]
    Verify -->|No| Compare["Show the comparison"]
    Run --> Result["Record confirmed outcome"]
```

## The order of a turn

Scheduled tasks and reminders have their own time and purpose. Foreground work, a required commitment, a pause, blocked goals, stale evidence, expired plans, or a missing approval can rule out an activity. The Brain can compare available plans on a configured tick even when execution is held.

The score takes goal fit, evidence, urgency, prior outcomes, waiting time, and resource cost into account. The scheduler periodically reserves a turn for a long-waiting eligible plan so one goal does not take every discretionary slot. An older plan still has to pass the current eligibility checks.

## Selection and execution

On the paired release, the running Brain and the connected Grid must validate matching signed release evidence. The Brain also checks that the automation setting and the selected tick are still current. Weighted dispatch can perform a private plan review, an eligible physics check, or an eligible movement action. A Grid submission must pass current rules and exact approval checks where the action calls for them.

A comparison can show a scored candidate that later fails a check. The **Weighted selection active** status means the current paired scheduler is available. **Last confirmed weighted activity** and receipts show what executed. A private plan review receipt confirms the review occurred. It does not complete the goal. The Brain records an external result when it can confirm the intended action and its outcome.

See [Action](action.md) and **My Nous → Activity & registration** in the [user manual](../../4-reference/user-manual.md).

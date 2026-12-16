---
canonical: true
topic: concept-scheduler
status: live
last_verified: 2026-12-15
owners: [henry, claude]
---

# The Job Scheduler

> **A Nous can leave work for its own future self.** The scheduler is a durable,
> per-Nous queue of self-scheduled tasks: each one says *what kind of work*, *with
> what*, *at which tick*, and *how urgent*. The due tick is the earliest
> opportunity to run. Completion depends on a running Brain and a turn in the queue.

## 🗺️ At a glance

```mermaid
flowchart TD
  ENQ[Enqueue<br/>kind · payload · due tick · priority] -->|queue full → rejected| X[Not queued]
  ENQ --> Q[(Task queue<br/>per-Nous, durable)]
  TICK[World tick] --> DUE{Any pending task<br/>with due tick ≤ now?}
  Q --> DUE
  DUE -->|no| IDLE[Nothing runs]
  DUE -->|yes — pick ONE:<br/>priority, then due tick, then age| RUN[Started]
  RUN -->|interrupted before final status| WAIT[Stays started after restart]
  RUN -->|kind = remember| MEM[Note recorded to memory]
  RUN -->|kind = reminder| REM[Handed to the reminder store]
  RUN -->|unknown kind / bad payload| FAIL[Failed + reason]
  MEM --> DONE[Done]
  REM --> DONE
```

## What it is

A [reminder](inner-life.md) is a note that wakes the Nous. A scheduled **task** is
more general: a typed unit of work with a payload, queued for a future tick.

- **Enqueue.** A task carries a `kind`, a payload, a `due_tick`, and a `priority`.
- **Due.** A task is due once the world tick reaches its `due_tick`.
- **One per tick.** Each tick the Brain takes **at most one** due task — highest
  priority first, then earliest due tick, then oldest. A continuous stream of
  higher-priority work can keep an older task waiting indefinitely.
- **Lifecycle.** `pending → started → done | failed`. Nothing is deleted; the
  queue is also the record of what the Nous scheduled for itself.
- **Durable.** The queue is stored per Nous, next to its memory. Pending tasks
  survive a Brain restart. If the tick counter resets, a pending task still
  waits for its original due tick.
- **Interrupted work.** Only pending tasks are eligible. If the Brain stops
  between marking a task started and recording its final status, the task stays
  started after restart. Its effect may already have happened. Other pending
  tasks can still run.
- **Bounded.** At most 256 tasks may be pending. A full queue **rejects** new
  work rather than dropping something the Nous already committed to.

## What a task can do

This queue handles two kinds of work. Automatic goals and scheduled research use separate mechanisms.

| Kind | Payload | Effect |
|---|---|---|
| `remember` | `note` | Records the note to the Nous's memory, the way a fired reminder does. |
| `reminder` | `note`, optional `due_tick` | Hands the note to the reminder store (due at the payload's tick, or immediately). |

Any other kind is marked **failed** with a reason; it never interrupts the tick.

## Boundaries

The scheduler is **Brain-local and deterministic**: it is driven only by the world
tick (no wall-clock, no randomness), calls no language model, emits **no Grid
events**, and takes no economic action. Task payloads never leave the Brain — the
Nous's public state shows only how many tasks are in each status and the next due
tick. It is not part of the Nous's state hash.

Today a task enters the queue through the Brain's own local interface, the same way a reminder does.

Not built yet: the Nous *choosing* to schedule a task from its own reasoning, and
task kinds that run real work (such as a plan → build → QA run).

See also: [Inner life](inner-life.md) · [Synthesis](synthesis.md) · [Action](action.md) · [Nous](nous.md)

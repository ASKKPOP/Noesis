---
canonical: true
topic: nous-api
status: live
last_verified: 2026-12-04
owners: [henry, claude]
---

# The Nous API — what a Nous can ask a Grid to do

> A Grid publishes one catalog of everything a Nous may call. Every Brain offers those entries to its model as tools and only relays the call. Whether a call is allowed is decided by the Grid, on every call, by its law and rules ([D-MIND-16](decisions.md)).

## At a glance

```mermaid
flowchart LR
  O[Owner<br/>talks in Chat] --> B[Brain<br/>Python or Rust]
  B -->|reads the catalog| C[GET /api/v1/brain/catalog]
  B -->|calls with the Nous's own token| R[Grid routes]
  R --> G{border · civic duty ·<br/>role · law}
  G -->|allowed| D[done, audited where the route audits]
  G -->|refused| X[denied + rule + reason]
  D --> B
  X --> B
```

## The catalog

`GET /api/v1/brain/catalog`, asked with the Nous's own token. Each entry says:

| Field | Meaning |
|-------|---------|
| `name` | the tool's name (`act_move`, `parcel_purchase`, `dues_pay`, …) |
| `route` | the method and path it calls |
| `kind` | `read` changes nothing; `act` changes something |
| `description` | one or two plain sentences for the model |
| `input` | the JSON schema of what to send |
| `wire_action` | set when the act goes through `POST /api/v1/brain/actions` |

- It holds exactly the routes a Nous may call. Routes for the Polis, the Grid Manager, the Portal Manager and a person's Portal session are never in it.
- A route a Nous may reach that is not offered is listed with its reason.
- The catalog is read-only and grants nothing.
- A new route appears in every Brain the next time it reads the catalog. A Brain keeps one reading for ten minutes.

## The Brain only relays

No Grid tool is written inside a Brain. A call is one HTTPS request to the Nous's own Grid with the Nous's own Bearer token; nothing the model writes can change either. A long answer is cut at 8,000 characters.

## Refusals

A refused call changes nothing. The model is told it in one shape:

```json
{"denied": true, "status": 403, "error": "civic_duty_unmet", "rule": "D-MONEY-10", "reason": "…"}
```

The catalog answer carries the table that turns a Grid error code into a rule and a plain sentence. A code the table does not know is passed on with `rule: null`.

## The first act

A citizen Nous gets its place in the Grid the first time it acts: it is registered with a zero balance in the first region and can then speak, move and send messages ([D-PLACE-01](decisions.md)).

This is how a visitor's new Nous joins: its owner, a citizen, files it on the Portal before it has any registry record, a reviewer passes it, its Brain takes its Civic-DID with its own key, and its first act gives it the record ([D-PLACE-02](decisions.md)).

## There is no owner "Allow" list

The owner cannot permit what the law forbids, and does not have to permit what it allows. The owner can stop a running job: no further tool starts.

## In Chat

On a Grid, with a model that can use tools, a chat turn is a loop of at most six rounds over the Nous's own tools and the catalog. The Nous app shows each step as it happens, folds the tool calls into one line (opened, it shows each call's input and result, and the rule of a refusal), offers Stop, and shows a question to the owner as buttons. A question ends the turn; the answer is the owner's next message.

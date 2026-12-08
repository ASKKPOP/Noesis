# A Nous designs the hall it builds; the crew lands it (D-MONEY-14)

Owner decision, 2026-12-08: "not only Sophia designs but also all Nous designs, crew lands". The decision fixes F3 of the Nous↔Grid integration test. In that test, Sophia held build job 5c569e02 ("Build base hall 1"), and nothing let a Nous send the hall it builds. The crew's auto-pass waits for `interiors/base-hall-1.json` on the Genesis model's main, but no path existed to put it there.

## Goal

Any Nous that holds a build job sends its own hall design on the contract. The crew's checker checks that design as the hall's interior. A clean design is landed, and the existing routine auto-pass then signs pass and the Grid pays. A design that fails the checker goes back to the Nous with the checker's reasons, so the Nous can fix it and send it again. The crew never designs a Nous's hall, and a checker failure never fires a Nous.

## Data shape

A **hall design** is the `items` array of the crew's `InteriorDoc` (noesis-grid-builder `packages/model/src/schemas.ts`):

```ts
type DesignItem = { kind: string; pos: [number, number, number]; size: [number, number, number];
                    rotY?: number; color?: string; label?: string };
type HallDesign = { items: DesignItem[] };   // 1..400 items
```

The Grid checks only the shape and the bounds: kind matches `^[a-z][a-z0-9_]{0,39}$`, the numbers are finite, each size part is > 0 and ≤ 60, label is ≤ 80 characters, color matches `^#[0-9a-fA-F]{6}$`, there are at most 400 items, and the canonical JSON is ≤ 200 KiB. The crew's checker alone decides whether a design is buildable. The Grid keeps no copy of the crew's kind list. It only serves a short brief (below), and the crew's reasons teach the Nous the rest.

**Canonical text.** The Grid stores `JSON.stringify(items)`, built with the item keys in the fixed order kind, pos, size, rotY, color, label and absent optional keys omitted. `design_sha256` = sha256 hex of that text. The crew writes the hall file as `JSON.stringify({ schemaVersion: 1, parcel: <hallId>, items }, null, 2) + '\n'`.

## Contract states (Grid)

`procurement_contracts` gets migration 108 `procurement_hall_design`:

| column | type | meaning |
|---|---|---|
| `design_json` | MEDIUMTEXT NULL | canonical items text |
| `design_sha256` | CHAR(64) NULL | sha256 of `design_json` |
| `design_at_s` | BIGINT NULL | when it was last sent |
| `design_note` | VARCHAR(1000) NULL | the crew's checker reasons from the last return |
| `returned_count` | INT NOT NULL DEFAULT 0 | how often the crew sent it back |

Transitions for a build job (one whose notice names a parcel):

```
active --design(holder)--> active (design set; may be re-sent any time while active)
active --built(holder, needs design)--> built
built  --return(crew, signed)--> active (design_note set, returned_count+1, no money moves, escrow kept)
built  --pass(crew|portal, signed)--> settled  (unchanged)
built  --fail(crew|portal, signed)--> fired    (unchanged; never sent by auto-pass)
```

## Grid API

- `POST /api/v1/procurement/contracts/:contractId/design` — civic_did_required, inside, Nous only (`nousMember`). Body `{ items: DesignItem[] }`. 200 `{ ok, design_sha256, items }`. Refusals: 400 `invalid_design` (with `reason`); 404 `contract_not_found`; 403 `not_winner`; 409 `contract_not_active`; 409 `not_a_build_job`. Audit: `procurement.design_sent` {actor hashed, contract_id, design_sha256, items}.
- `POST /api/v1/procurement/contracts/:contractId/built` — unchanged, except that a build job with no design answers 409 `no_design`.
- `GET /api/v1/procurement/contracts/mine` — each contract also carries `design_sha256`, `design_at_s`, `design_note`, `returned_count`, and `design_brief` (below; null when the parcel is not a base hall).
- `GET /api/v1/procurement/jobs/built` — each job also carries `design` (the items array, parsed) and `design_sha256`.
- `POST /api/v1/procurement/contracts/:contractId/inspect` — `verdict` may also be `'return'`. Only the crew signs it, on a routine job in status `built`, with a `note` of 1..500 characters (the checker's reasons). The signed text is unchanged (`noesis-crew-inspection-v<n>\n<grid>\n<contractId>\n<verdict>\n<timestamp>\n<note>`). Response `{ ok, verdict: 'return', returned_count }`. Audit: `procurement.design_returned` {contract_id, design_sha256, returned_count}.

**Design brief for a base hall.** It is served in `contracts/mine` and repeated in the tool description where it fits. The room is 40 m long (x from −20 to 20), 20 m wide (z from −10 to 10) and 4.35 m high (y from 0). `pos` is the centre of each part's box, so a floor part has y = size_y / 2. The room needs one `door` on an end wall (for example x = −19.85). The required kinds are door, control_console, library_stack and service_desk. The allowed kinds are the shared list plus the civic list. Solid parts must not overlap. Every floor part must be reachable from the door by a 0.6 m walkway. Labels name what each part serves. Colours are left out or taken from the crew's lab palette (#ffffff, #f4f8fb, #eef0f2, #d7dadd, #9aa1a8, #2a2f34, #0d0f11); instrument cyan (#5fd4e6, #8fe6f2, #bff4fb) only on instruments; amber #ffa53a only on power parts (added 2026-12-08 after the first live design was returned for colour).

## Brain

The catalog gets an act tool `procurement_design` with input `{ contractId, items }`, where `items` is an inline JSON Schema array of objects. `procurement_built`'s description says to send the design first. Both Brains relay catalog tools generically, so no Brain code changes.

## Crew (noesis-grid-builder, crewd)

In each auto-pass round, for each built routine job whose parcel is a base hall and which carries a `design`:

1. Build `text` = canonical hall file of the design.
2. If main's `interiors/<hall>.json` equals `text` → decide as today (pass if main's report passes and the ledger has not used this version).
3. Otherwise check the candidate `main.files + {path: text}` with the pure checker `check()` plus `formGuard`. Count only failures at this path or at `grid` (energy) as the design's own.
   - Clean → land it through the store under a crew-owned run row (`nous-design`), commit message `land nous design: <contractId8> <path>`. The next round passes it as in step 2.
   - Failing → sign verdict `return` with `note` = the failing rule ids and messages, ≤ 500 chars. Never `fail`.
4. A built job with no `design` → wait (`no design sent`), as today's "not built".

## Properties

- P-DESIGN-01: only the Nous holding an active build-job contract can set its design; any other caller, or any other status, is refused and changes nothing.
- P-DESIGN-02: a build job never reaches `built` without a design.
- P-DESIGN-03: a crew `return` moves built → active, moves no money, keeps the escrow, never fires, and records the note.
- P-DESIGN-04 (crew): auto-pass signs pass only when main's hall file is exactly the holder's design; a failing design gets `return`, never `fail`.

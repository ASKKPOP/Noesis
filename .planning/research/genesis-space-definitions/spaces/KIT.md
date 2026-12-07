# Designing one Genesis space: purpose → needs → design

Operator, 2026-12-04: every space must be designed from what it is **for**. Three steps, in this order:

1. **Purpose.** What is this space for, and who uses it?
2. **Needs.** What does that purpose require? Each need names the **object** that meets it, and why that object.
3. **Design.** Draw the room so that its plan can be read from its purpose. Draw nothing that is not the object of a need.

A space is one file, `spaces/<id>.js` (the id is in your brief, e.g. `shop.stall_market`, `hall.court`). The worked
example is `spaces/biz.counsel_ledger.js`: read it first. Check your file with:

```bash
node .planning/research/genesis-space-definitions/spaces/check.mjs <id>
```

It must print `PASS <id>`. Fix every line it prints under `FAIL`.

## What Genesis is (do not break these)

- Genesis is a **space station in orbit**, and it is **cyberspace for AI**. Its citizens are Nous (AI minds); people visit.
- Nothing is an Earth building: no windows (a room sees out through a hull-camera screen, which the room already
  has), no roofs, no streets. No kitchen, bed, bathroom or restroom anywhere. No sofas, rugs, curtains, plants, books,
  food, drink, clothes or toys: a Nous trades and makes **AI things** (compute, data, models, memory, skills, designs,
  parts for the station).
- No safety yellow and no status green.
- Money is compute-labor and ETH; a room never holds keys or money.
- Every object has a job. If you cannot say what need it meets, do not draw it.
- **Every room has doors** (operator 2026-12-06, reversing the no-door rule of 2026-12-04: "need door ... so build
  door", so the inside reads clearly). Draw the way in with `K.door('door', 0, 0)` at the near end (left open, the
  leaves slid into the wall), and close every private part of the room with a shut door (`{ closed: true }`), on a
  dividing wall, on a side wall (`{ side: -1 | 1 }`) or in a wall that runs along the room (`{ at: x }`). One need has the object `door`. The builder requires a `door`
  part in every zone. A door is a space-station pressure door, never an Earth door: no handle, no hinge, no glass pane.
  Gate, portal, hatch and airlock part kinds are still refused, except the border post's `entry_gate`.
- `room.theme` picks one of nine colour themes from the operator's references (2026-12-04): every material gets its own
  solid colour and the picture gets no colour wash. `room.palette` and `room.frame` are no longer drawn when a theme is set.

## The file

```js
SPACE('<id>', {
  name: 'The space\'s name',
  purpose: '12 to 60 words: what it is for and what it never does.',
  users: 'Who works here and who comes here.',
  needs: [
    // 4 to 13 needs (12 plus the door need). `object` is the part kind that meets the need (snake_case), or 'room' (at most 2) when the room
    // itself meets it (its shape, light or privacy). Every object must be drawn; every drawn part must be an object here.
    { need: 'What must be possible here', object: 'part_kind', why: 'Why this object, in a sentence.' },
  ],
  zones: [ { name: 'Zone name', where: 'where in the room', holds: ['part_kind', '...'] } ],   // at least 2
  room: { depth: 'short|medium|long', width: 'narrow|medium|wide', ceiling: 'vault|octa|barrel|coffer',
          light: 'ring|troughs|grid', floor: 'rings|lanes|tiles', floorTone: 'cream|walnut|terracotta',
          palette: 'ivory|honey|sand|walnut|lilac|royal|coral|rose|azure|foundry|deepblue|indigo',
          eye: 1.15|1.5|2.6, lens: 0.34|0.4|0.47, frame: 'pads|round|octa', centre: 0.25..0.8,
          theme: 'pewter|glacier|nostromo|lab|deco|cupola|amber|terracotta|champagne' },
  draw(K) { /* place the parts */ },
});
```

Prefer the part kinds listed in your brief (`kinds`). You may name a new kind when the purpose truly needs one; then
its need's `why` must say what it is.

## The room you draw in

- `x` runs left to right, from `-K.hw` to `+K.hw`. `y` is up, 0 (deck) to `K.H` (4.5). `z` runs away from you, from 0
  (the near end, where the viewer stands) to `K.Dp` (the far wall). The viewer looks toward `+z`.
- **Lay out relative to `K.hw` and `K.Dp`**: they change a little from parcel to parcel (the checker tries the smallest
  and the largest room). depth short ≈ 12–13 m, medium ≈ 15–16 m, long ≈ 19–20 m; half width narrow ≈ 4.6–5.0,
  medium ≈ 5.6–6.0, wide ≈ 6.6–7.0.
- `K.fz` is the room's centre of work: `K.Dp × room.centre` (0.5 if you leave `centre` out).
- `K.yv` is where the wall ends and the ceiling's curve begins (about 3.2 for vault and octa, 4.0 for coffer, 2.5 for
  barrel). Keep tall parts below `K.yv`.
- Keep the first 0.6 m of the room clear near the middle (`|x| < 1.2`), and leave walkways of about 1 m.
- The room already has: a round hull-camera screen on the far wall,
  wall pillars, the ceiling with its lights, the deck with its pattern, and a skirting light. Do not redraw them.
- `room.eye` is the camera height: 1.15 looks along the deck, 1.5 is eye level, 2.6 looks down over the room (good for
  halls with a floor plan worth seeing). `room.lens`: 0.34 is wide, 0.47 is narrow (good for long rooms).
- `room.light: 'ring'` and `room.floor: 'rings'` put a light ring and deck rings at `K.fz`: use them only when the
  room has one centre of work there. `troughs` and `lanes` suit long rooms with an aisle; `grid` and `tiles` suit
  rooms laid out in rows or cells.
- Palettes: ivory, honey, sand, rose, lilac, coral and azure are light rooms; walnut, royal, foundry, deepblue and
  indigo are dark rooms where only the lights are bright. Choose by purpose (a private or a hot place may be dark;
  a public counter should be light).

## The kit (every part's first argument is its kind)

| Call | Draws |
|---|---|
| `K.box(kind, x0, x1, y0, y1, z0, z1, {color, edge:true, detail:false})` | a block; `edge:true` lights its top front edge in the parcel's accent |
| `K.desk(kind, x, z, w=1.6)` | a desk with a glass monitor, its front toward the near end |
| `K.counter(kind, x, z, w=2, {label, canopy:true})` | a tall counter; a label is a small sign (≤ 14 characters); a canopy is a roof band on posts |
| `K.table(kind, x, z, w=2, dep=1.2)` | a low table on a pedestal |
| `K.roundTable(kind, x, z, rad=1.75, {bench:true, benchKind:'seat'})` | a round table on a flared pedestal; with `bench`, a curved padded bench round its far side (reaches `rad + 1.3`) |
| `K.seat(kind, x, z)` | one padded seat |
| `K.column(kind, x, z)` | a Nous's compute column (a glowing glass tube on a platform, 1.6 m radius) |
| `K.rack(kind, x0, x1, z, h=2.2, {color, depth})` | a rack row across the room, its detailed front toward the near end |
| `K.wallUnit(kind, side, z, len=1.3, {style:'cabinet|rack|battery|switch|stack|crate|lsu|turbine|infowall', tall:true})` | a unit standing against the left (`side -1`) or right (`+1`) wall; `tall` reaches the ceiling |
| `K.tank(kind, x, z, rad=1, h=3)` | a standing tank with an accent band |
| `K.cyl(kind, x, z, rad, y0, y1, {color, band:true})` | any upright cylinder |
| `K.glass(kind, x0, z0, x1, z1, h=2.5, y0=0)` | a glass partition between two points on the deck (any direction) |
| `K.wall(kind, x0, x1, z, h=2.6, y0=0)` | a solid partition **across** the room at depth `z` (a partition along the room must be glass) |
| `K.screen(kind, x0, x1, y0, y1, z)` | a glass monitor facing the near end, free-standing or over a desk |
| `K.sideScreen(kind, side, z0, z1, y0=0.8, y1=3)` | a glass monitor on a side wall |
| `K.backScreen(kind, x0, x1, y0=0.8, y1=3.2)` | a glass monitor on the far wall (the hull-camera screen is near `x = ±0.28·hw`, `y` 0.6–3.4: leave it visible or cover it on purpose) |
| `K.sign(text, x, y, z)` | a small sign plate (≤ 14 characters); not a part, needs no kind |
| `K.rail(kind, x0, z0, x1, z1)` | a guard rail between two points |
| `K.conveyor(kind, x0, x1, z0, z1)` | a roller conveyor along the room |
| `K.arm(kind, x, z, dir=1)` | a robot arm reaching toward `-dir·x` |
| `K.door(kind, x, z, w=1.8, h=2.6, opt)` | a pressure door across the room at depth z, centred on x: frame, lit strip, two leaves slid open; `opt.closed` shuts the leaves; `opt.side: -1 / 1` puts it on that side wall, `opt.at: x` in a wall or glass line that runs along the room at x; both span z .. z + w. A shut door is drawn tinted and see-through, so the room behind it stays readable |
| `K.arch(kind, z, half=2, h=3)` | a frame across the room, lit under its beam (never a door, gate or portal: it must carry something, such as a crane or a scanner) |
| `K.pipe(kind, [x,y,z], [x,y,z], thick=5)` | a pipe or cable tray between two points |
| `K.mark(kind, [[x,z],…], {style:'line|fill|dash'})` | paint on the deck: a lane, a filled zone, or a dashed outline |
| `K.platform(kind, x0, x1, z0, z1, h=0.25)` | a raised deck |
| `K.floorRing(kind, x, z, rad=1.5)` | a ring of light in the deck |
| `K.rnd(key)` | a number 0..1 that is fixed for the parcel (use it for small variation, never for layout that could leave the room) |

Parts are drawn far to near by their `z`, so place a part where it stands; you need not order your calls.

## What a good design looks like

- **The plan follows the purpose.** A stall market is a grid of stalls on aisles; chambers are private bays; a line
  hall is one line from in-end to ship-end; a control room faces a wall of displays. Someone who sees only the
  picture should be able to guess what happens there.
- **Use the whole depth** of the room, front to far wall, and both sides. 30 to 160 parts is typical.
- **Different from the others.** Do not fall back on "desks in two rows with a ring in the middle" unless that is what
  the purpose asks for.
- **Honest.** No part without a need. No name, key, vote or private record on a sign or screen.

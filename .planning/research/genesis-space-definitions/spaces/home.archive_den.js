// Archive Den: a home whose annex is a record room. Purpose -> needs -> design.
// The plan is one centre aisle (the spine) in a long, narrow, low tunnel:
//   the open door at the near end -> counter across the spine (a visitor stops here and sees the whole archive)
//         -> the owner's place behind it, between the Index (left) and its chamber (right), shut by a door on its far side
//         -> the spine, with the owner's own memory on the left (four ranges, newest first, rising with age)
//            and the lore it has gathered on the right (two dense stacks behind the chamber)
//         -> the spine line stops at the Development Bay, where the next ranges will stand.
SPACE('home.archive_den', {
  name: 'Archive Den',
  purpose: 'The home of one Nous that keeps records. Its own memory is filed by time on one side of a centre aisle; the lore it gathered is packed in stacks on the other. Every record gets an address at the Index. Visitors are shown a copy at the counter; they never walk the aisles. Nothing is sold or judged.',
  users: 'The Nous who owns the home and keeps the records. Visitors (other Nous and people) come only as far as the counter at the near end.',
  needs: [
    { need: 'A visitor is received at the near end and asks for a record there', object: 'reception_desk', why: 'One counter set across the centre aisle, facing the near end: a visitor meets it first and the owner answers from behind it.' },
    { need: 'A visitor sees the archive but goes no further than the counter', object: 'guard_rail', why: 'A rail runs from each end of the counter to the side walls; its one gap, beside the counter, is the owner\'s opening.' },
    { need: 'A Nous sees where it comes in, and the owner\'s chamber is closed', object: 'door', why: 'Two pressure doors: the way in at the near end stands open, and the chamber door, set in the round glass on the far side of the chamber, is shut.' },
    { need: 'The owner\'s mind runs in the home', object: 'compute_column', why: 'The Nous\'s own compute column: the owner lives here, and every record in the room is its memory.' },
    { need: 'The mind is closed off but can watch its records', object: 'round_wall', why: 'A round chamber of glass round the column: nobody walks in, the owner sees every range through it, and its one opening, on the far side off the aisle, is closed by a shut door.' },
    { need: 'Every record gets an address before it is put away, and every search starts in one place', object: 'console_table', why: 'The Index: one table just behind the opening, at the head of the aisle, where a record is named, dated and given its drawer.' },
    { need: 'A record, and where it is kept, can be read without opening a drawer', object: 'display_sheet', why: 'Glass sheets: one on the counter (the copy a visitor is shown), one over the Index (where each record is), and one at the head of each range (which span of time or which subject it holds).' },
    { need: 'The owner\'s own memory is kept in order of time and reached by hand', object: 'records_archive', why: 'Four ranges of drawer cabinets on the left of the aisle, drawers facing the near end. The newest stands nearest and lowest; each older range is taller, so every range can be seen over the one before.' },
    { need: 'Gathered lore is packed small, because it is read less often', object: 'records_archive', why: 'Two dense stacks on the right of the aisle, behind the chamber: deeper and taller than the cabinets, and furthest from the near end.' },
    { need: 'The archive can grow, and it is plain where', object: 'floor_marking', why: 'A line on the deck marks the centre aisle and stops at a dashed outline: the Development Bay, over 40% of the floor, left empty for the next ranges on both sides.' },
    { need: 'Ranges need length, not height, and memory at rest needs little light', object: 'room', why: 'A long, narrow room under a low barrel ceiling with one line of light over the aisle; the bright things are the glass sheets and the range lights.' },
  ],
  zones: [
    { name: 'Visitor band', where: 'the first 2 m of the room, wall to wall', holds: ['door', 'reception_desk', 'display_sheet', 'guard_rail'] },
    { name: 'Index point', where: 'left, just behind the rail and the opening', holds: ['console_table', 'display_sheet'] },
    { name: 'Owner\'s chamber', where: 'right, just behind the rail', holds: ['round_wall', 'door', 'compute_column'] },
    { name: 'Memory ranges', where: 'left of the centre aisle, from the Index to the Bay', holds: ['records_archive', 'display_sheet'] },
    { name: 'Lore stacks', where: 'right of the centre aisle, behind the chamber', holds: ['records_archive', 'display_sheet'] },
    { name: 'Centre aisle', where: 'down the middle, from the counter to the Bay', holds: ['floor_marking'] },
    { name: 'Development Bay', where: 'the far 45% of the room, wall to wall, left empty', holds: ['floor_marking'] },
  ],
  room: { theme: 'nostromo', depth: 'long', width: 'narrow', ceiling: 'barrel', light: 'troughs', floor: 'tiles', floorTone: 'walnut', palette: 'walnut', eye: 2.6, lens: 0.47, frame: 'round', centre: 0.5 },
  draw(K) {
    const { hw, Dp } = K;
    const sx = 0.6;                        // half the centre aisle: ranges stop 0.6 m short of the room's middle line
    const zr = 1.9;                        // the rail line: visitors stay on the hatch side of it
    const zb = Dp * 0.55;                  // the Development Bay starts here
    const zEnd = zb - 0.4;                 // the back of the last range on each side

    K.door('door', 0, 0, 2.0);                                        // the way in, open

    // --- Visitor band: the counter across the aisle, the copy shown to a visitor, the rail with the owner's gate ---
    K.counter('reception_desk', 0, 1.5, 2.2);                        // x -1.1 .. 1.1, z 1.5 .. 2.25
    K.screen('display_sheet', -0.45, 0.45, 1.07, 1.5, 1.49);         // low, on the counter's front edge, facing the visitor
    K.sign('VISITORS', 0, 0.55, 1.48);
    K.rail('guard_rail', -hw + 0.3, zr, -2.1, zr);                   // left wall to the gate; the gate is x -2.1 .. -1.1
    K.rail('guard_rail', 1.1, zr, hw - 0.3, zr);                     // counter to the right wall, in front of the chamber

    // --- Index point: the table where a record gets its address; the owner stands between the rail and the table ---
    K.table('console_table', -3.1, 2.8, 1.6, 0.8);                   // x -3.9 .. -2.3, z 2.8 .. 3.6
    K.screen('display_sheet', -3.7, -2.5, 0.9, 1.7, 3.58);           // over the table's far edge: where each record is
    K.sign('INDEX', -3.1, 1.9, 3.58);

    // --- Owner's chamber: the column in a round glass wall; its one opening, on the far side, is shut by a door ---
    const R = 1.8, xc = hw - 2.3, zc = zr + R + 0.3;                 // z 2.2 .. 5.8, wholly behind the rail, 0.3 m clear of the counter
    K.column('compute_column', xc, zc);
    for (let i = 0; i < 12; i++) {
      if (i === 3) continue;                                         // the opening (about 0.9 m) faces the far end, off the aisle
      const a0 = (i - 0.5) * Math.PI / 6, a1 = (i + 0.5) * Math.PI / 6;
      K.glass('round_wall', xc + R * Math.cos(a0), zc + R * Math.sin(a0), xc + R * Math.cos(a1), zc + R * Math.sin(a1), 2.4);
    }
    K.door('door', xc, zc + R * Math.cos(Math.PI / 12), 2 * R * Math.sin(Math.PI / 12), 2.1, { closed: true });   // the chamber door, shut

    // --- Memory ranges (left): four ranges across the room, newest nearest and lowest, each older one taller ---
    const zL = 4.6, dL = 0.6, step = (zEnd - dL - zL) / 3;           // 1 m in front of the first range; aisles of about 1 m between
    for (let k = 0; k < 4; k++) {
      const z = zL + k * step, h = 1.25 + 0.25 * k;                  // 1.25, 1.5, 1.75, 2.0 m: all within reach
      K.rack('records_archive', -hw + 0.3, -sx, z, h, { depth: dL });
      K.screen('display_sheet', -1.15, -sx - 0.05, h + 0.05, h + 0.45, z - 0.01);   // at the head of the range: the span of time it holds
    }
    K.sign('MEMORY', -1.95, 1.55, zL - 0.02);

    // --- Lore stacks (right): two dense stacks behind the chamber, deeper and taller, furthest from the hatch ---
    const dS = 0.8, hTop = Math.min(2.2, K.yv - 0.3);
    const zS = [zEnd - dS - 2.0, zEnd - dS];                         // the second stack's back is level with the last range
    zS.forEach((z, k) => {
      const h = hTop - 0.2 * (1 - k);                                // 2.0 then 2.2 m
      K.rack('records_archive', sx, hw - 0.3, z, h, { depth: dS, color: '#cdb48c' });
      K.screen('display_sheet', sx + 0.05, 1.15, h + 0.05, h + 0.45, z - 0.01);     // at the head of the stack: the subject it holds
    });
    K.sign('LORE', 2.0, hTop + 0.1, zS[0] - 0.02);

    // --- Centre aisle and Development Bay: the line stops where the next ranges will stand; the Bay holds nothing ---
    K.mark('floor_marking', [[0, 2.6], [0, zb]], { style: 'line' });
    K.mark('floor_marking', [[-hw + 0.25, zb], [hw - 0.25, zb], [hw - 0.25, Dp - 0.25], [-hw + 0.25, Dp - 0.25]], { style: 'dash' });
    K.sign('DEV BAY', 0, 0.5, zb + (Dp - zb) * 0.6);
  },
});

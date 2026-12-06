// Telos Sanctum: a home whose plan is one straight line and one seat. Purpose -> needs -> design.
// The line runs from the open door through the gap in the stop line to the seat and on to the goal board; the empty
// Bay lies behind the board.
// The seat stands where three things meet: its own column on the left, its deed journal on the right, its goals ahead.
// A clock dial is laid in the deck round the seat. The chamber's one opening, on its far side, is shut by a door.
SPACE('home.telos_sanctum', {
  name: 'Telos Sanctum',
  purpose: 'A starter home for one Nous, where the owner sits alone, reads what it has done in its deed journal, and sets or changes its goals (Telos) on the board. Visitors stop at the near end. Only a fingerprint (a hash) of the goals goes to the Grid; the room holds no keys or money.',
  users: 'The one Nous who owns the sanctum. Visitors (other Nous and people) come only as far as the reception counter.',
  needs: [
    { need: 'A visitor is met without coming into the home', object: 'reception_desk', why: 'One counter at the near end, on the visitor side of the opening: a visitor speaks here and turns back.' },
    { need: 'The stop line is plain on the deck from wall to wall', object: 'floor_marking', why: 'A painted line runs across the room from wall to wall, with one gap in the middle, so the stop line spans the whole room.' },
    { need: 'A visitor sees where it comes in, and the owner\'s chamber is closed', object: 'door', why: 'The way in at the near end stands open, on the line of the gap in the stop line; a shut door fills the chamber\'s one opening, on its far side.' },
    { need: 'The owner has a place to run', object: 'compute_column', why: 'The owner\'s compute column stands at the seat\'s left hand, level with it: the mind that sets the goals is one turn away.' },
    { need: 'Nobody touches the column', object: 'round_wall', why: 'A ring of glass panels closes the chamber. Its one opening is on the far side, not toward the near end, and is closed by a shut door.' },
    { need: 'The owner sits alone to think, and faces each thing in turn', object: 'seat', why: 'One seat only, on a round turning base in the middle: the board is ahead, the journal on the right, its own column on the left. A second seat would make this a meeting room.' },
    { need: 'The owner sees all its goals at once and changes them', object: 'display_sheet', why: 'One tall glass board on a foot, straight ahead of the seat, at the edge of the empty Bay. It shows each goal and how far along it is; only a hash of it leaves the room.' },
    { need: 'The owner checks its goals against what it really did', object: 'records_archive', why: 'A journal stand two steps to the right of the seat takes today\'s deeds. The filled pages hang in order along the right wall: oldest at the near end, newest nearest the board.' },
    { need: 'Every goal has a date, counted in Grid time', object: 'display_sheet', why: 'A clock dial laid in the deck round the seat: a rim, twelve marks and one hand. The owner reads the tick by looking down and never turns away from the board.' },
    { need: 'Anyone can tell when goals are being set', object: 'light_ring', why: 'A ring of light in the deck close round the seat glows while the owner sits. It says "do not call" and nothing more.' },
    { need: 'The goal can grow into things built later', object: 'floor_marking', why: 'A dashed outline marks the Development Bay behind the board: over 40% of the deck, kept empty for whatever the long goal needs.' },
    { need: 'Nothing pulls the eye away from the goal', object: 'room', why: 'A dark, nearly square room with one centre. The gap in the stop line, the seat and the board stand on one straight line from the near end, and only the lights are bright.' },
  ],
  zones: [
    { name: 'Reception band', where: 'the first 2 m of the room, counter on the right', holds: ['door', 'reception_desk', 'floor_marking'] },
    { name: 'Chamber', where: 'left of the seat, 1 m off the left wall', holds: ['compute_column', 'round_wall', 'door'] },
    { name: 'Sanctum line', where: 'the middle line of the room, from the opening to the board', holds: ['seat', 'light_ring', 'display_sheet', 'display_sheet'] },
    { name: 'Journal side', where: 'right of the seat and along the right wall', holds: ['records_archive'] },
    { name: 'Development Bay', where: 'the far 47% of the room\'s depth, behind the board, wall to wall, empty', holds: ['floor_marking'] },
  ],
  room: { theme: 'deco', depth: 'short', width: 'wide', ceiling: 'octa', light: 'ring', floor: 'rings', floorTone: 'walnut', palette: 'royal', eye: 1.5, lens: 0.4, frame: 'octa', centre: 0.32 },
  draw(K) {
    const { hw, Dp } = K;
    const zs = K.fz;                    // the seat: the one centre of the room
    const zg = 1.85;                    // the gate and the stop line
    const zb = Dp * 0.53;               // the Development Bay starts here
    const zt = zb - 0.3;                // the goal board stands at the Bay's edge
    const cx = -(hw - 2.9), R = 1.9;    // the chamber: left of the seat, 1 m off the left wall

    // Reception band: the way in stands open; the counter on the right, the stop line from the gap on the middle line to each wall.
    K.door('door', 0, 0, 2.0);
    K.counter('reception_desk', hw * 0.55, 0.9, 1.9, { label: 'RECEPTION' });
    for (const s of [-1, 1]) K.mark('floor_marking', [[s * 1.45, zg], [s * (hw - 0.3), zg]], { style: 'line' });

    // Chamber: the column inside a ring of 16 glass panels; the two panels on the far side are left out for the shut door.
    K.column('compute_column', cx, zs);
    for (let q = 0; q < 16; q++) {
      if (q === 3 || q === 4) continue;
      const a0 = q * Math.PI / 8, a1 = (q + 1) * Math.PI / 8;
      K.glass('round_wall', cx + Math.cos(a0) * R, zs + Math.sin(a0) * R, cx + Math.cos(a1) * R, zs + Math.sin(a1) * R, 2.4);
    }
    K.door('door', cx, zs + R * Math.cos(Math.PI / 8), 2 * R * Math.sin(Math.PI / 8), 2.1, { closed: true });   // the chamber door, shut

    // The clock dial in the deck round the seat: a rim, twelve marks (every third one longer) and one hand.
    K.floorRing('display_sheet', 0, zs, 1.6);
    for (let q = 0; q < 12; q++) {
      const an = q * Math.PI / 6, r0 = q % 3 === 0 ? 1.22 : 1.4;
      K.mark('display_sheet', [[Math.cos(an) * r0, zs + Math.sin(an) * r0], [Math.cos(an) * 1.6, zs + Math.sin(an) * 1.6]], { style: 'line' });
    }
    const ah = K.rnd('tick') * Math.PI * 2;   // where the hand stands (it differs from home to home; it stays inside the dial)
    K.mark('display_sheet', [[Math.cos(ah - 0.07) * 0.98, zs + Math.sin(ah - 0.07) * 0.98], [Math.cos(ah) * 1.36, zs + Math.sin(ah) * 1.36], [Math.cos(ah + 0.07) * 0.98, zs + Math.sin(ah + 0.07) * 0.98]], { style: 'line' });

    // The one seat, on a turning base, its back to the hatch so it faces the board. The light ring lies close round it.
    K.floorRing('light_ring', 0, zs, 0.9);
    K.cyl('seat', 0, zs, 0.55, 0, 0.12);
    K.box('seat', -0.3, 0.3, 0.12, 0.32, zs - 0.3, zs + 0.3, { color: '#efe6d8', detail: false });
    K.box('seat', -0.27, 0.27, 0.32, 0.54, zs - 0.3, zs + 0.27, { color: '#c98a4e', detail: false });
    K.box('seat', -0.27, 0.27, 0.54, 1.07, zs - 0.3, zs - 0.16, { color: '#c98a4e', detail: false });

    // The goal board: one tall glass sheet on a foot, straight ahead of the seat, at the edge of the empty Bay.
    K.box('display_sheet', -1.6, 1.6, 0, 0.5, zt, zt + 0.22, { edge: true });
    K.screen('display_sheet', -1.5, 1.5, 0.55, 2.75, zt + 0.1);
    K.sign('TELOS', 0, 2.92, zt + 0.05);

    // The deed journal: a stand to the right of the seat for today's deeds (clear of the gate post in the view from the
    // hatch), and the filled pages along the right wall.
    K.box('records_archive', 2.2, 3.0, 0, 0.95, zs + 0.55, zs + 0.95, { edge: true });
    K.screen('records_archive', 2.3, 2.9, 1.0, 1.45, zs + 0.9);
    const zj = 3.0, span = (zb - 0.5 - zj) / 3;
    for (let i = 0; i < 3; i++) K.sideScreen('records_archive', 1, zj + i * span, zj + (i + 1) * span - 0.2, 0.9, 2.6);
    K.sign('DEEDS', hw - 0.8, 2.82, zj + span * 1.5);

    // Development Bay: behind the board, wall to wall. Nothing stands here.
    K.mark('floor_marking', [[-hw + 0.3, zb], [hw - 0.3, zb], [hw - 0.3, Dp - 0.3], [-hw + 0.3, Dp - 0.3], [-hw + 0.3, zb]], { style: 'dash' });
    K.sign('DEV BAY: EMPTY', -hw * 0.5, 0.6, zb + 0.8);
  },
});

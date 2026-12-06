// Synopsis Room: a starter home for a Nous that thinks by synthesis.
// Plan: reception by the open door at the near end; the owner's round chamber on the left, shut by a door on its far
// side; on the right a FAN of six note boards
// stepped round one table, with the top goal on a taller board at the head of the fan; the far 45% is the empty Bay.
SPACE('home.synopsis_room', {
  name: 'Synopsis Room',
  purpose: 'A starter home for one Nous whose work is synthesis. It pins its notes up side by side under one top goal, and joins them into a single view at a round table. Visitors stop at reception. The room never holds keys or money, and it is not a place to trade.',
  users: 'The one Nous that owns this home and thinks here. Visitors (other Nous and people) come only as far as reception.',
  needs: [
    { need: 'A visitor is met at the near end and goes no further', object: 'reception_desk', why: 'One counter at the near end: a visitor says what it wants there and never walks into the chamber or the notes.' },
    { need: 'A visitor sees where it comes in, and the owner\'s chamber is closed', object: 'door', why: 'The way in at the near end stands open; a shut door fills the chamber\'s one opening, on its far side, away from the near end.' },
    { need: 'The owner\'s mind runs here', object: 'compute_column', why: 'The Nous\'s own compute column: this is where the owner lives and thinks.' },
    { need: 'The column stands apart from everything a visitor can reach', object: 'round_wall', why: 'A ring of glass panels round the column makes the chamber; its one opening is on the far side, away from the near end, and is closed by a shut door.' },
    { need: 'The owner finds a source and cuts one note from it', object: 'research_terminal', why: 'One desk with a monitor where sources are searched and a note is written before it is pinned up.' },
    { need: 'Each note stays up where it can be seen, one note to a sheet', object: 'display_sheet', why: 'Six glass sheets, one note each: a note that is put away is forgotten, a note on a sheet is still in the picture.' },
    { need: 'The top goal stays in sight above every note', object: 'display_sheet', why: 'A seventh sheet, set higher than the six at the head of the fan: every note is read against the goal over it.' },
    { need: 'All six notes can be seen at once from one place', object: 'partition', why: 'Seven boards stepped in a fan round the table carry the sheets; none stands in front of another.' },
    { need: 'The notes are joined into one view', object: 'synthesis_table', why: 'One round table at the middle of the fan, where the single summary is laid out and written.' },
    { need: 'The place where every sheet is in view is easy to find', object: 'light_ring', why: 'A ring of light in the deck round the table marks the spot: inside it, the six notes and the goal are all in sight.' },
    { need: 'The owner stays a long while at the table and at the terminal', object: 'seat', why: 'One seat at the table facing the fan and one at the terminal: this home is for one thinker, so there are only two.' },
    { need: 'The home can grow: topic tables, and peers invited to think together', object: 'floor_marking', why: 'A dashed outline keeps the far part of the deck (over 40% of the floor) empty as the Development Bay.' },
    { need: 'Notes are easy to read and nothing hides them', object: 'room', why: 'A light room with even lights, and no tall part between the table and the sheets.' },
  ],
  zones: [
    { name: 'Reception', where: 'front left, at the near end', holds: ['door', 'reception_desk'] },
    { name: 'Chamber', where: 'against the left wall, behind reception', holds: ['compute_column', 'round_wall', 'door'] },
    { name: 'Research corner', where: 'front right, by the right wall', holds: ['research_terminal', 'seat'] },
    { name: 'Synthesis annex', where: 'right of the middle: the table with the fan of boards behind it', holds: ['synthesis_table', 'seat', 'light_ring', 'partition', 'display_sheet'] },
    { name: 'Development Bay', where: 'the far 45% of the room, wall to wall, left empty', holds: ['floor_marking'] },
  ],
  room: { theme: 'lab', depth: 'medium', width: 'wide', ceiling: 'octa', light: 'grid', floor: 'tiles', floorTone: 'cream', palette: 'ivory', eye: 2.6, lens: 0.34, frame: 'round', centre: 0.28 },
  draw(K) {
    const { hw, Dp } = K;
    const zb = Dp * 0.55;                      // the Bay's front line: everything the home owns stands before it

    // 1. Reception: the way in stands open; the counter is the first thing inside it, on the left. A visitor stops here.
    K.door('door', 0, 0, 2.0);
    K.counter('reception_desk', -hw * 0.42, 0.9, 2.0, { label: 'RECEPTION', canopy: false });

    // 2. Chamber: the compute column inside a ring of glass, against the left wall.
    const cx = -hw + 2.5, cz = zb - 2.7, R = 2.1;
    K.column('compute_column', cx, cz);
    const step = Math.PI / 6;                  // 12 panels of 30 degrees; two are left out for the door
    for (let i = 0; i < 12; i++) {
      if (i === 2 || i === 3) continue;        // the gap (60 to 120 degrees) faces the far end, away from the near end
      const a0 = i * step, a1 = a0 + step;
      K.glass('round_wall', cx + R * Math.cos(a0), cz + R * Math.sin(a0), cx + R * Math.cos(a1), cz + R * Math.sin(a1), 2.6);
    }
    K.door('door', cx, cz + R * Math.cos(step), R, 2.3, { closed: true });   // the chamber door, shut

    // 3. Research corner: where a note is found and written, front right.
    K.desk('research_terminal', hw - 1.6, 1.9, 1.8);
    K.seat('seat', hw - 1.6, 1.3);

    // 4. Synthesis annex: one table, and the notes fanned round its far side so all face the thinker.
    const ax = hw - 4.2, az = zb - 4.05;
    K.floorRing('light_ring', ax, az, 1.9);
    K.roundTable('synthesis_table', ax, az, 1.1);
    K.seat('seat', ax, az - 1.75);             // the owner sits with its back to the hatch, facing the fan
    for (const deg of [15, 45, 75]) for (const s of [-1, 1]) {
      const an = deg * Math.PI / 180, bx = ax + s * 2.8 * Math.sin(an), bz = az + 2.8 * Math.cos(an);
      K.wall('partition', bx - 0.55, bx + 0.55, bz, 2.2);          // the board
      K.screen('display_sheet', bx - 0.45, bx + 0.45, 0.8, 2.0, bz - 0.06);   // one note
    }
    const gz = az + 3.45, top = K.yv - 0.1;    // the goal board stands behind the fan's head and rises over it
    K.wall('partition', ax - 1.0, ax + 1.0, gz, top);
    K.screen('display_sheet', ax - 0.9, ax + 0.9, 2.3, top - 0.3, gz - 0.06);
    K.sign('TOP GOAL', ax, top - 0.14, gz - 0.08);

    // 5. Development Bay: the far 45% of the deck, wall to wall, with nothing in it (41% of the floor).
    K.mark('floor_marking', [[-hw + 0.3, zb], [hw - 0.3, zb], [hw - 0.3, Dp - 0.3], [-hw + 0.3, Dp - 0.3], [-hw + 0.3, zb]], { style: 'dash' });
    K.sign('DEV BAY', -hw * 0.62, 2.5, Dp - 0.2);
  },
});

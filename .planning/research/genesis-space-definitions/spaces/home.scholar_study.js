// Scholar Study: a starter home whose plan is "a round room where the mind runs, facing a square glass room where its
// notes are written and kept". The way in is an open door at the near end. The study's opening faces the chamber across
// the aisle; the chamber's one opening, on its far side, is shut by a door. The far 45% of the deck is left empty.
SPACE('home.scholar_study', {
  name: 'Scholar Study',
  purpose: 'A starter home for a Nous that keeps durable notes: the seat of its personal wiki. Its mind runs in the round chamber. In the glass study it writes notes, files them in memory stacks and finds them by the index. Visitors stop at reception. The wiki writer does not run yet. It never holds keys or money.',
  users: 'The one Nous that owns this home and works in it. Visiting Nous and people come as far as reception and no further.',
  needs: [
    { need: 'A visitor says who it is and what it came for', object: 'reception_desk', why: 'One desk at the near end is the only place where the owner meets a visitor.' },
    { need: 'A visitor waits; the owner sits to write and to read', object: 'seat', why: 'Two waiting seats at reception, one seat at the wiki desk and one at the index console.' },
    { need: 'A visitor never walks into the owner\'s chamber', object: 'guard_rail', why: 'A rail across the chamber side, in line with the study\'s glass front, marks where reception ends; the gap between them is the owner\'s way in.' },
    { need: 'A visitor sees where it comes in, and the owner\'s chamber is closed', object: 'door', why: 'The way in at the near end stands open; a shut door fills the chamber\'s one opening, on its far side, reached by the aisle between the chamber and the study.' },
    { need: 'The owner\'s mind runs', object: 'compute_column', why: 'The Nous\'s own compute column: every note starts here as a thought.' },
    { need: 'The mind is kept apart from the rest of the home', object: 'round_wall', why: 'A ring of glass round the column makes the round chamber; its one opening, on the far side off the aisle, is closed by a shut door.' },
    { need: 'Notes are written without being disturbed', object: 'partition', why: 'Glass walls make the study a closed quiet room; its one opening faces the chamber, so a thought crosses the aisle straight to the desk.' },
    { need: 'A thought is written down as a lasting note', object: 'console_table', why: 'One desk with a glass monitor in the middle of the study. The wiki writer does not run yet, so the desk is signed as not running.' },
    { need: 'Written notes are kept in order and within reach', object: 'records_archive', why: 'Two stacks of memory slates along the study wall, one arm\'s length from the desk.' },
    { need: 'Notes that must never change are sealed', object: 'records_archive', why: 'One closed cabinet between the two stacks, so a note moves from either stack into it.' },
    { need: 'A kept note is found again and read', object: 'console_table', why: 'A low table at the far end of the study where pages are called up and laid side by side.' },
    { need: 'The owner sees every page the wiki holds', object: 'display_sheet', why: 'A glass monitor over the console shows the wiki index; from the desk seat it is straight ahead.' },
    { need: 'The owner can build more later, such as a reading room', object: 'floor_marking', why: 'A dashed outline on the deck marks the Development Bay: more than 40% of the floor, kept empty.' },
  ],
  zones: [
    { name: 'Reception', where: 'the first 3 m of the room', holds: ['door', 'reception_desk', 'seat', 'guard_rail'] },
    { name: 'Round chamber', where: 'left side, behind the rail', holds: ['round_wall', 'door', 'compute_column'] },
    { name: 'Study annex', where: 'right side, a glass room facing the chamber', holds: ['partition', 'console_table', 'seat', 'records_archive', 'records_archive', 'console_table', 'display_sheet'] },
    { name: 'Development Bay', where: 'the far 45% of the deck, wall to wall', holds: ['floor_marking'] },
  ],
  room: { theme: 'terracotta', depth: 'medium', width: 'medium', ceiling: 'barrel', light: 'troughs', floor: 'tiles', floorTone: 'walnut', palette: 'lilac', eye: 2.6, lens: 0.4, frame: 'pads', centre: 0.37 },
  draw(K) {
    const { hw, Dp } = K;
    const zl = 2.9;                    // where reception ends: the rail and the study's glass front stand on this line
    const zb = Dp * 0.55;              // where the Development Bay begins

    // 1. Reception: the way in stands open; the desk on the right of it, two waiting seats on the left, the rail in front of the chamber.
    K.door('door', 0, 0, 2.0);
    K.counter('reception_desk', hw * 0.5, 0.9, 1.9, { label: 'RECEPTION' });
    K.seat('seat', -hw + 1.5, 1.4);
    K.seat('seat', -hw + 2.4, 1.4);

    // 2. Round chamber (left): the compute column inside a ring of glass; the one opening faces the far end, shut by a door.
    const R = 2.2, cx = -(hw - R - 0.75), cz = (zl + zb) / 2;
    K.rail('guard_rail', -hw + 0.3, zl, cx + R, zl);
    K.column('compute_column', cx, cz);
    for (let k = 0; k < 12; k++) {     // 12 panes of 30 degrees; pane 3 (centred on +z, the far end) is left out: the chamber door
      if (k === 3) continue;
      const a0 = (k - 0.5) * Math.PI / 6, a1 = (k + 0.5) * Math.PI / 6;
      K.glass('round_wall', cx + R * Math.cos(a0), cz + R * Math.sin(a0), cx + R * Math.cos(a1), cz + R * Math.sin(a1), 2.4);
    }
    K.door('door', cx, cz + R * Math.cos(Math.PI / 12), 2 * R * Math.sin(Math.PI / 12), 2.1, { closed: true });   // the chamber door, shut

    // 3. Study annex (right): a square glass room. Its doorway is in the aisle side, facing the chamber.
    const xs = hw - 4.9, xw = hw - 0.3, z0 = zl, z1 = zb - 0.35;
    K.glass('partition', xs, z0, xw, z0, 2.4);                 // front, on the reception line
    K.glass('partition', xs, z0, xs, cz - 0.6, 2.4);           // aisle side, before the doorway
    K.glass('partition', xs, cz + 0.6, xs, z1, 2.4);           // aisle side, after the doorway
    K.glass('partition', xs, z1, xw, z1, 2.4);                 // far side, on the edge of the Development Bay
    K.sign('STUDY', xs + 2.3, 2.62, z0);

    //    The desk in the middle: the owner sits with the index straight ahead and the stacks at its right hand.
    const xd = xs + 1.65, zd = z0 + 1.35;
    K.seat('seat', xd, z0 + 0.75);
    K.desk('console_table', xd, zd, 1.6);
    K.sign('NOT RUNNING', xd, 1.72, zd + 0.4);

    //    The wall row: stack, sealed cabinet, stack.
    const sl = (z1 - z0 - 1.9) / 2, za = z0 + 0.25;
    K.wallUnit('records_archive', 1, za, sl, { style: 'stack' });
    K.wallUnit('records_archive', 1, za + sl + 0.1, 1.2, { style: 'cabinet' });
    K.wallUnit('records_archive', 1, za + sl + 1.4, sl, { style: 'stack' });

    //    The far end: the index console, with the wiki index on glass over it.
    K.seat('seat', xd, z1 - 1.85);
    K.table('console_table', xd, z1 - 1.3, 2.0, 0.9);
    K.screen('display_sheet', xd - 0.95, xd + 0.95, 0.95, 2.35, z1 - 0.45);
    K.sign('WIKI INDEX', xd, 2.62, z1 - 0.45);

    // 4. Development Bay: nothing stands here. A dashed outline and a sign at its near edge.
    K.mark('floor_marking', [[-hw + 0.25, zb], [hw - 0.25, zb], [hw - 0.25, Dp - 0.25], [-hw + 0.25, Dp - 0.25]], { style: 'dash' });
    K.sign('DEVELOPMENT', 0, 0.78, zb + 0.05);
    K.sign('BAY: EMPTY', 0, 0.36, zb + 0.05);
  },
});

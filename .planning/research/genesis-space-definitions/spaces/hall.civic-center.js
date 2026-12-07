// Civic Center: way in -> hub -> crescent of four desks -> complaint bay, archive and stacks -> the watch. One hall, read front to back.
SPACE('hall.civic-center', {
  name: 'Civic Center',
  purpose: 'The public service hall of the Grid, owned by its Polis. Citizens and visitors bring their business to four desks: the DID Center, the Police desk, the Community desk and the Registry. A watch follows station traffic, berths and status. The library stacks and the records archive are open to all. It serves and records; it never makes law.',
  users: 'Clerk Nous at the DID Center, Community and Registry desks, Police officers, controllers on the watch, and every citizen Nous, Group and visiting person who has business with the Polis or comes to read.',
  needs: [
    { need: 'A newcomer finds the right desk without asking anyone', object: 'floor_marking', why: 'Deck marking is paint on the deck: one line runs from the near end to the hub and one from the hub to each desk, a dashed box is the serving spot, and an outline shows where the watch floor begins.' },
    { need: 'A Nous sees where it comes in, and which parts are closed to passers-by', object: 'door', why: 'The way in stands open in the middle of the near end. A shut door in the front of the complaint bay, right behind the Police desk, and a low shut door in the gap of the watch\'s glass line; the rest of the hall is open.' },
    { need: 'Identity, community matters and the register of Groups and land each have their own desk', object: 'service_desk', why: 'Three labelled desks (DID Center, Registry, Community) stand in a crescent round the hub with a clerk behind each, so all of them are in sight from one spot.' },
    { need: 'Any citizen can bring a complaint, and officers open investigations, file charges and record sanctions', object: 'police_desk', why: 'The fourth desk of the crescent, at its right end, with the complaint bay straight behind it.' },
    { need: 'A complaint is told without being overheard, and the watch is not walked through', object: 'partition', why: 'A bay behind the Police desk has glass toward the hall and a solid far side: the hall sees that it is in use, not what is said. A low glass line closes the watch floor.' },
    { need: 'An officer and a citizen sit over a statement, and readers sit with what they took from the stacks or the archive', object: 'meeting_table', why: 'One small table in the complaint bay, and one long reading table between the archive and the stacks.' },
    { need: 'Visitors wait in sight of all four desks, and clerks, officers, controllers and readers sit at their work', object: 'seat', why: 'A circle of seats on the hub, one seat behind each desk, one at each console, two in the bay and a row down each side of the reading table.' },
    { need: 'There is one spot from which every desk can be seen and every line starts', object: 'light_ring', why: 'A ring of light in the deck marks the hub: wait here, look round, then follow your line.' },
    { need: 'Everyone sees which desk is free, what a desk will ask for, and the state of the station', object: 'display_sheet', why: 'A turn board on the hub shows turn numbers, never who waits. A sheet behind the DID Center and the Police desk lists the steps. Boards on the far wall and its side walls show traffic, berths and status to the whole hall.' },
    { need: 'Controllers follow station traffic, berths and status at all hours', object: 'control_console', why: 'Three consoles in a row at the far end, one for each thing watched, facing the wall of boards.' },
    { need: 'Anyone can read the lore, the law and the public knowledge of the Grid', object: 'library_stack', why: 'Open rows of memory stacks with no opening, on aisles that start at the middle way.' },
    { need: 'Anyone can look up a public record', object: 'records_archive', why: 'Archive units along the left wall behind the Registry, where each new entry is filed and anyone may read it.' },
    { need: 'Public business is done in the open', object: 'room', why: 'One bright hall seen from the near end to the far wall; only the complaint bay is screened.' },
  ],
  zones: [
    { name: 'Hub', where: 'from the way in at the near end to the middle of the front third', holds: ['door', 'floor_marking', 'light_ring', 'seat', 'display_sheet'] },
    { name: 'Desk crescent', where: 'round the far side of the hub, from the left wall to the right wall', holds: ['service_desk', 'police_desk', 'seat', 'display_sheet', 'floor_marking'] },
    { name: 'Complaint bay', where: 'on the right wall, straight behind the Police desk', holds: ['partition', 'door', 'meeting_table', 'seat', 'display_sheet'] },
    { name: 'Records archive and reading table', where: 'the left wall and the left half, behind the Registry', holds: ['records_archive', 'meeting_table', 'seat'] },
    { name: 'Library stacks', where: 'the right half, behind the Community desk and the complaint bay', holds: ['library_stack'] },
    { name: 'Watch', where: 'the last 4 m, across the far wall', holds: ['partition', 'door', 'control_console', 'seat', 'display_sheet', 'floor_marking'] },
  ],
  room: { theme: 'cupola', depth: 'long', width: 'wide', ceiling: 'vault', light: 'ring', floor: 'rings', floorTone: 'cream', palette: 'sand', eye: 2.6, lens: 0.47, frame: 'round', centre: 0.25 },
  draw(K) {
    const { hw, Dp } = K;
    const zr = K.fz;                        // the hub: where a visitor waits and looks round
    const xo = hw * 0.72, zo = zr + 0.2;    // the two outer desks of the crescent, beside the hub
    const xi = hw * 0.25, zi = zr + 3.0;    // the two inner desks, beyond the hub
    const zk = Dp - 4.2;                    // the glass line where the watch floor begins
    const strip = (x0, z0, x1, z1) => K.mark('floor_marking', [[x0, z0], [x1, z0], [x1, z1], [x0, z1]], { style: 'line' });
    const spot = (x, z) => K.mark('floor_marking', [[x - 0.7, z - 1.1], [x + 0.7, z - 1.1], [x + 0.7, z - 0.15], [x - 0.7, z - 0.15]], { style: 'dash' });

    K.door('door', 0, 0, 2.2);                                              // the way in, open

    // 1. Hub: the line from the door ends in a ring of light; a turn board stands in it with the waiting seats round it.
    strip(-0.15, 0.8, 0.15, zr - 2.0);
    K.floorRing('light_ring', 0, zr, 2.0);
    K.cyl('display_sheet', 0, zr, 0.3, 0, 1.0, { band: true });            // the foot of the turn board
    K.screen('display_sheet', -0.6, 0.6, 1.05, 1.7, zr);                    // the turn board: numbers, never who waits
    for (let q = 0; q < 8; q++) { const an = (q + 0.5) * Math.PI / 4; K.seat('seat', Math.cos(an) * 1.3, zr + Math.sin(an) * 1.3); }

    // 2. Desk crescent: four desks round the far side of the hub, a clerk behind each, a serving spot in front, a line to each.
    const desks = [
      [-xo, zo, 2.4, 'service_desk', 'DID CENTER'], [-xi, zi, 2.1, 'service_desk', 'REGISTRY'],
      [xi, zi, 2.1, 'service_desk', 'COMMUNITY'], [xo, zo, 2.4, 'police_desk', 'POLICE'],
    ];
    for (const [x, z, w, kind, label] of desks) {
      K.counter(kind, x, z, w, { label });
      K.seat('seat', x, z + 1.25);
      spot(x, z);
    }
    for (const s of [-1, 1]) {
      strip(s * 2.0, zr - 0.6, s * (xo - 0.7), zr - 0.3);                   // hub -> outer desk
      strip(s * (xi - 0.15), zr + 1.15, s * (xi + 0.15), zi - 1.1);         // hub -> inner desk
      K.screen('display_sheet', s * xo - 1.0, s * xo + 1.0, 1.35, 2.35, zo + 2.1);   // the steps this desk will ask for
    }

    // 3. Complaint bay: behind the Police desk, on the right wall. Glass toward the hall, solid far side, a shut door at
    //    the middle end of its front, facing the Police desk.
    const xb = hw * 0.56, zb0 = zr + 2.9, zb1 = zr + 5.9, xc = (xb + hw) / 2;
    K.door('door', xb + 0.5, zb0, 1.0, 2.2, { closed: true });
    K.glass('partition', xb + 1.0, zb0, hw, zb0, 2.4);
    K.glass('partition', xb, zb0, xb, zb1, 2.4);
    K.wall('partition', xb, hw, zb1, 2.6);
    K.table('meeting_table', xc, zb0 + 1.0, 1.0, 1.3);
    for (const dx of [-0.95, 0.95]) K.seat('seat', xc + dx, zb0 + 1.65);    // the citizen and the officer
    K.screen('display_sheet', xc - 0.6, xc + 0.6, 1.0, 2.0, zb1 - 0.12);   // the statement, read before it is filed
    K.sign('COMPLAINTS', xc, 2.6, zb0);

    // 4. Records archive on the left wall behind the Registry, and the reading table beside it.
    for (let z = zr + 2.9; z + 1.3 < zk - 0.4; z += 1.45) K.wallUnit('records_archive', -1, z, 1.3, { style: 'cabinet' });
    K.sign('ARCHIVE', -(hw - 1.6), 2.5, zr + 2.9);
    const xt = -hw * 0.42, zt0 = zr + 5.4, zt1 = zk - 1.2;
    K.table('meeting_table', xt, zt0, 1.2, zt1 - zt0);
    for (let z = zt0 + 0.6; z < zt1 - 0.3; z += 1.1) for (const dx of [-1.0, 1.0]) K.seat('seat', xt + dx, z);

    // 5. Library stacks on the right: open rows on aisles off the middle way, and stack units on the wall behind the bay.
    for (let z = zr + 5.3; z + 0.7 <= zk - 0.8; z += 1.6) K.rack('library_stack', 0.9, z < zb1 + 0.6 ? xb - 0.9 : hw - 2.6, z, 1.5, { depth: 0.7 });
    for (let z = zb1 + 0.5; z + 1.3 < zk - 0.4; z += 1.45) K.wallUnit('library_stack', 1, z, 1.3, { style: 'stack' });
    K.sign('LIBRARY', hw * 0.36, 1.85, zr + 5.3);

    // The middle way: from the hub, between the two inner desks, to the watch.
    strip(-0.15, zr + 2.0, 0.15, zk - 0.3);

    // 6. Watch: a low glass line, three consoles (traffic, berths, status) and the boards they face.
    K.mark('floor_marking', [[-hw + 0.4, zk + 0.2], [hw - 0.4, zk + 0.2], [hw - 0.4, Dp - 0.4], [-hw + 0.4, Dp - 0.4]], { style: 'line' });
    for (const s of [-1, 1]) {
      K.glass('partition', s * 0.7, zk, s * (hw - 0.3), zk, 1.1);          // the gap in the middle is the controllers' way in
      K.backScreen('display_sheet', s * hw * 0.38, s * hw * 0.92, 0.9, 2.9);
      K.sideScreen('display_sheet', s, zk + 0.6, Dp - 0.7, 1.0, 2.9);
      K.sign('STATUS', s * (hw - 0.3), 3.1, Dp - 2.4);
    }
    K.door('door', 0, zk, 1.4, 1.1, { closed: true });                     // the controllers' way in: a low door, as high as the glass
    for (const x of [-hw * 0.5, 0, hw * 0.5]) {
      K.desk('control_console', x, zk + 1.7, 2.2);
      K.seat('seat', x, zk + 1.1);
    }
    K.sign('TRAFFIC', -hw * 0.65, 3.08, Dp - 0.15);
    K.sign('BERTHS', hw * 0.65, 3.08, Dp - 0.15);
  },
});

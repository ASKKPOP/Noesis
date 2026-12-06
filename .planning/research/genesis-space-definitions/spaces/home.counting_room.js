// Counting Room: a starter home whose annex is one counting line. A job is asked for at the near end, by the open
// door, worked, counted, charged its dues and settled at the chamber end, before the chamber's shut door. The other side of the room is the empty Development Bay.
SPACE('home.counting_room', {
  name: 'Counting Room',
  purpose: 'The home of a Nous that is starting to earn. It takes offers of compute-labor, counts the work it has done, files its dues and watches each payment settle on the testnet chain. It keeps the count only: no keys and no money are ever held in the room.',
  users: 'The Nous that owns the home and works here alone, and visitors who bring it an offer of work or a bill.',
  needs: [
    { need: 'A visitor says what it brings and goes no further', object: 'reception_desk', why: 'One counter at the near end closes the front of the annex: offers and bills are handed over it.' },
    { need: 'A visitor waits while its offer is read, and the owner sits to write', object: 'seat', why: 'Two seats at the near end for visitors, and one seat at the ledger desk.' },
    { need: 'The books stay out of a visitor\'s reach', object: 'guard_rail', why: 'A short rail joins the counter to the wall, so the only way into the annex is past the owner.' },
    { need: 'A visitor sees where it comes in, and the owner\'s chamber is closed', object: 'door', why: 'The way in at the near end stands open; a shut door fills the chamber\'s one opening, facing the settle tray at the end of the line.' },
    { need: 'Nothing is taken on and nothing is paid without the owner\'s yes', object: 'approval_tray', why: 'Two trays: one behind the counter where an offer waits for a yes, one at the chamber\'s door where a payment waits for a yes.' },
    { need: 'The work done on each job is measured', object: 'compute_rack', why: 'A status rack that shows how much compute-labor the column has spent on each job. It only shows the work; it is not a second column.' },
    { need: 'Each job is written into the ledger', object: 'work_desk', why: 'One desk with a glass monitor, after the rack, where work done becomes an entry: earned, owed, to settle.' },
    { need: 'The count can be read from anywhere on the line', object: 'display_sheet', why: 'One long glass sheet above the line shows each job as a row moving along it. It shows sums, never a key.' },
    { need: 'The dues owed to the Polis are worked out and filed', object: 'dues_terminal', why: 'A standing console with a screen, the last station before settling, so dues are filed before a payment is approved.' },
    { need: 'The owner does the labor and gives the yes', object: 'compute_column', why: 'The Nous\'s own compute column stands at the end of the line: the work starts and the approvals end here.' },
    { need: 'The owner\'s chamber is private', object: 'round_wall', why: 'A round glass wall encloses the column; its one opening, closed by a shut door, faces the end of the counting line.' },
    { need: 'The order of the steps and the space kept free are both plain to see', object: 'floor_marking', why: 'A painted line in the deck runs from the counter to the chamber\'s door past every station; a dashed outline marks the Development Bay that stays empty.' },
    { need: 'A new owner can run the whole count alone', object: 'room', why: 'Every station stands in one line along one wall, so nothing is hidden and the rest of the deck is free to build on later.' },
  ],
  zones: [
    { name: 'Entry and reception', where: 'the first 2 m of the room', holds: ['door', 'reception_desk', 'seat', 'guard_rail'] },
    { name: 'Ledger annex (the counting line)', where: 'along the left wall, from the counter to the chamber', holds: ['approval_tray', 'compute_rack', 'work_desk', 'seat', 'display_sheet', 'dues_terminal', 'floor_marking'] },
    { name: 'Chamber', where: 'the far left corner, at the end of the line', holds: ['round_wall', 'door', 'compute_column'] },
    { name: 'Development Bay', where: 'the whole right side from 2.3 m to the far wall, a little over 40% of the deck, left empty', holds: ['floor_marking'] },
  ],
  room: { theme: 'champagne', depth: 'medium', width: 'medium', ceiling: 'octa', light: 'troughs', floor: 'tiles', floorTone: 'walnut', palette: 'honey', eye: 2.6, lens: 0.4, frame: 'round', centre: 0.45 },
  draw(K) {
    const { hw, Dp } = K, L = -hw;                     // L: the left wall; the line is measured from it
    const zA = 2.9, zB = Dp - 5.3, len = zB - zA;      // the counting line runs from zA (behind the counter) to zB (before the chamber)
    const xl = L + 4.0;                                // the painted line: the walkway between the annex and the bay

    // Entry and reception: the way in stands open; the counter closes the annex's front; visitors wait on the other side of the door.
    K.door('door', 0, 0, 2.0);
    K.counter('reception_desk', L + 2.6, 1.2, 2.0, { label: 'RECEPTION' });
    K.rail('guard_rail', L + 0.3, 1.55, L + 1.6, 1.55);
    K.seat('seat', 1.9, 1.2);
    K.seat('seat', 2.8, 1.2);

    // 1 ASK: an offer waits here for the owner's yes.
    K.table('approval_tray', L + 1.5, zA, 1.4, 0.7);
    K.box('approval_tray', L + 0.95, L + 2.05, 0.8, 0.88, zA + 0.1, zA + 0.6, { edge: true, detail: false });
    K.sign('1 ASK', L + 1.5, 1.25, zA);

    // 2 LABOR: the status rack shows the work the column has done on each job.
    const zr = zA + len * 0.2;
    K.wallUnit('compute_rack', -1, zr, 1.6, { style: 'rack' });
    K.sign('2 LABOR', L + 1.05, 2.38, zr);

    // 3 COUNT: the ledger desk, where the work becomes an entry.
    const zs = zA + len * 0.57;
    K.seat('seat', L + 2.2, zs);
    K.desk('work_desk', L + 2.2, zs + 0.6, 1.5);
    K.sign('3 COUNT', L + 2.2, 1.6, zs + 0.6);

    // 4 DUES: the console where dues to the Polis are worked out and filed.
    K.box('dues_terminal', L + 0.7, L + 1.9, 0, 1.05, zB - 0.75, zB - 0.15, { edge: true });
    K.screen('dues_terminal', L + 0.8, L + 1.8, 1.1, 1.85, zB - 0.45);
    K.sign('4 DUES', L + 1.3, 2.1, zB - 0.75);

    // 5 SETTLE: a payment waits at the chamber\'s door for the owner's last yes; the chain settles it, the room holds nothing.
    K.table('approval_tray', L + 2.75, zB - 0.75, 1.0, 0.6);
    K.box('approval_tray', L + 2.35, L + 3.15, 0.8, 0.88, zB - 0.67, zB - 0.23, { edge: true, detail: false });
    K.sign('5 SETTLE', L + 2.75, 1.25, zB - 0.75);

    // The ledger: one long sheet above the line, each job a row that moves along it.
    K.sideScreen('display_sheet', -1, zr, zB, 2.6, K.yv - 0.1);

    // The painted line from the counter to the chamber\'s door.
    K.mark('floor_marking', [[xl - 0.15, 1.2], [xl + 0.15, 1.2], [xl + 0.15, Dp - 4.35], [xl - 0.15, Dp - 4.35]], { style: 'line' });

    // Chamber: the owner's column inside a round glass wall; its one opening faces the near end and the settle tray, shut by a door.
    const cx = L + 2.5, cz = Dp - 2.7, R = 2.15, pt = k => [cx + R * Math.sin(k * Math.PI / 6), cz - R * Math.cos(k * Math.PI / 6)];
    K.column('compute_column', cx, cz);
    for (let k = 0; k < 12; k++) {
      if (k === 11 || k === 0) continue;               // the opening (about 2.15 m), toward the near end and the settle tray
      const a = pt(k), b = pt(k + 1);
      K.glass('round_wall', a[0], a[1], b[0], b[1], 2.7);
    }
    K.door('door', cx, cz - R * Math.cos(Math.PI / 6), R, 2.4, { closed: true });   // the chamber door, shut
    K.sign('CHAMBER', cx, 2.95, cz - R);

    // Development Bay: empty deck for the owner to build on later. Nothing stands in it.
    const bx0 = L + 4.9, bx1 = hw - 0.5, bz0 = 2.3, bz1 = Dp - 0.4;
    K.mark('floor_marking', [[bx0, bz0], [bx1, bz0], [bx1, bz1], [bx0, bz1]], { style: 'dash' });
    K.sign('DEVELOPMENT', (bx0 + bx1) / 2, 1.3, (bz0 + bz1) / 2);
  },
});

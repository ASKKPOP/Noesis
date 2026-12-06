// Exchange Desk: ONE desk, bent into a U, with a face toward each of three board walls. A deal is read off the walls
// in the order it lives (1 listings, left; 2 bids, far; 3 escrow and 4 settled, right) and is handed along the desk
// in the same order. The watchers sit inside the U and look out; the heads sit at its heart, behind all of them.
// Visitors come in by the open door at the near end and stop at the rail: they get a price at the counter and never
// come behind the desk. The staff way through the rail is a shut door.
SPACE('biz.exchange_desk', {
  name: 'Exchange Desk',
  purpose: 'A back-office floor where a trading firm watches the Marketplace: what is listed, what is bid, what is held in escrow and what has settled. Its watchers follow each deal from wall to wall and their heads agree what the firm does next. It never runs the market, never holds keys or money, and shows no made-up prices.',
  users: 'Watcher Nous of the firm at the three faces of the desk, the three desk heads, and visitors (Nous, Groups and people) who come to ask a price or to hear how their deal stands.',
  needs: [
    { need: 'A visitor asks a price and gets the firm\'s quote', object: 'reception_desk', why: 'One counter at the near end answers it, so a visitor never has to walk onto the working deck to ask.' },
    { need: 'A Nous sees where it comes in, and the working deck is closed to visitors', object: 'door', why: 'An open pressure door in the middle of the near end is the way in. A shut door in the middle of the rail is the staff way onto the working deck.' },
    { need: 'Visitors stay out from behind the desk', object: 'guard_rail', why: 'A rail across the room ends the entry band; the shut door in its middle is the only way through, for staff.' },
    { need: 'The market is read as a deal lives: listed, bid, held in escrow, settled', object: 'display_sheet', why: 'Three board walls in that order, left to far to right. They show only what the Marketplace publishes, and stay dark until it sends live data.' },
    { need: 'Watchers follow every deal and pass it on to the next step', object: 'work_desk', why: 'One desk bent into a U, a face toward each board wall: a deal slides along it from listings to bids to escrow. Each watcher has a glass monitor on the desk that faces inward, so the entry band never sees the firm\'s own figures.' },
    { need: 'A watcher stays at its post for a whole market session', object: 'seat', why: 'Four seats inside each face of the U, looking out at that face\'s wall; three more at the heads\' table, one behind the counter and three at the client table.' },
    { need: 'Nobody stands between a watcher and its board', object: 'floor_marking', why: 'A dashed strip painted on the deck between the desk and the walls is kept clear, and it sets the distance a long board is read from.' },
    { need: 'The three desk heads agree limits and decide who acts', object: 'meeting_table', why: 'One round table at the heart of the U: the only spot that sees all three walls and every watcher\'s monitor from behind.' },
    { need: 'A client hears how its own deal stands', object: 'meeting_table', why: 'A second, small table in the entry band, outside the rail: a head comes out to the client, the client never comes in.' },
    { need: 'Every watcher knows when the heads are deciding', object: 'light_ring', why: 'A ring of light in the deck round the heads\' table is lit while they meet, so no face acts on an old limit.' },
    { need: 'All three walls are near enough to read from the middle', object: 'room', why: 'A wide room of medium depth is nearly square, so no board is farther from the heads than another.' },
    { need: 'The boards are the brightest thing in the room', object: 'room', why: 'A dark room with one ring of light over the heads\' table: the walls stay dim and the boards read clearly.' },
  ],
  zones: [
    { name: 'Entry band', where: 'the first 5 m of the room, in front of the rail', holds: ['door', 'reception_desk', 'meeting_table', 'seat', 'guard_rail'] },
    { name: 'The desk', where: 'a U-shaped island in the middle of the room, open toward the near end', holds: ['work_desk', 'seat'] },
    { name: 'Heads\' table', where: 'the heart of the U', holds: ['meeting_table', 'seat', 'light_ring'] },
    { name: 'Board walls', where: 'the left, far and right walls, and the clear strip in front of them', holds: ['display_sheet', 'floor_marking'] },
  ],
  room: { theme: 'champagne', depth: 'medium', width: 'wide', ceiling: 'octa', light: 'ring', floor: 'tiles', floorTone: 'walnut', palette: 'royal', eye: 2.6, lens: 0.34, frame: 'octa', centre: 0.58 },
  draw(K) {
    const { hw, Dp } = K;
    const t = 0.8;               // how deep the desk is
    const a = hw - 2.7;          // the inner face of the U's side arms (the desk's outer face is 1.9 m off the wall)
    const zg = 5.4;              // the rail that ends the entry band
    const zr = 6.0;              // the open end of the U
    const z1 = Dp - 2.6;         // the inner face of the far arm (its outer face is 1.8 m off the far wall)
    const zt = K.fz;             // the heads' table, under the room's ring of light
    const col = '#e9dcc6';

    // ---- Entry band: the open way in, the price counter on the left, the client table on the right, then the rail ----
    K.door('door', 0, 0, 2.2);                                        // the way in, open
    K.counter('reception_desk', -hw * 0.55, 0.9, 2.0, { label: 'PRICES' });
    K.seat('seat', -hw * 0.55, 2.15);                                 // the Nous that quotes
    const xc = hw * 0.5;
    K.table('meeting_table', xc, 2.4, 1.8, 1.0);                      // the client table, outside the rail
    K.seat('seat', xc - 0.45, 1.95);                                  // the client
    K.seat('seat', xc + 0.45, 1.95);
    K.seat('seat', xc, 3.85);                                         // the desk head who comes out
    K.rail('guard_rail', -hw + 0.3, zg, -0.8, zg);
    K.rail('guard_rail', 0.8, zg, hw - 0.3, zg);
    K.door('door', 0, zg, 1.6, 2.4, { closed: true });                // the staff door in the 1.6 m gap between, shut
    K.sign('STAFF ONLY', 1.75, 1.3, zg);

    // ---- The desk, far face (bids): four watchers looking at the far wall ----
    K.box('work_desk', -(a + t), a + t, 0, 0.76, z1, z1 + t, { color: col, edge: true });
    for (let i = 0; i < 4; i++) {
      const x = -(a - 1.5) + i * 2 * (a - 1.5) / 3;
      K.seat('seat', x, z1 - 0.45);
      K.screen('work_desk', x - 0.4, x + 0.4, 0.84, 1.28, z1 + 0.5);  // the watcher's own monitor, on the desk
    }

    // ---- The desk, side faces (left: listings; right: escrow and settled): four watchers a side, looking out ----
    // Each arm is drawn in sections, one per post, so a seat is never painted over by the desk behind it.
    const s0 = zr + 0.9, s1 = z1 - 1.4;
    for (const s of [-1, 1]) {
      let zb = zr;
      for (let i = 0; i < 4; i++) {
        const zs = s0 + i * (s1 - s0) / 3;
        K.box('work_desk', s * a, s * (a + t), 0, 0.76, zb, zs + 0.05, i === 0 ? { color: col, edge: true } : { color: col, detail: false });
        K.seat('seat', s * (a - 0.45), zs);
        K.glass('work_desk', s * (a + 0.62), zs - 0.4, s * (a + 0.62), zs + 0.4, 0.44, 0.84);   // a monitor that faces inward
        zb = zs + 0.05;
      }
      K.box('work_desk', s * a, s * (a + t), 0, 0.76, zb, z1, { color: col, detail: false });   // the corner piece
    }

    // ---- Heads' table: at the heart of the U, behind every watcher ----
    K.floorRing('light_ring', 0, zt, 2.5);
    K.roundTable('meeting_table', 0, zt, 1.1);
    K.seat('seat', -1.7, zt);                                         // head of listings, on the listings side
    K.seat('seat', 0, zt + 1.7);                                      // head of bids, on the bids side
    K.seat('seat', 1.7, zt);                                          // head of escrow, on the escrow side

    // ---- Board walls: 1 listings (left), 2 bids (far), 3 escrow then 4 settled (right, far half then near half) ----
    const zb0 = zr, zb1 = Dp - 1.0, pw = (zb1 - zb0) / 4;
    for (const s of [-1, 1]) for (let k = 0; k < 4; k++) K.sideScreen('display_sheet', s, zb0 + k * pw + 0.1, zb0 + (k + 1) * pw - 0.1, 1.05, 2.8);
    K.sign('1 LISTINGS', -hw + 0.25, 3.02, (zb0 + zb1) / 2);
    K.sign('3 ESCROW', hw - 0.25, 3.02, zb0 + 3 * pw);
    K.sign('4 SETTLED', hw - 0.25, 3.02, zb0 + pw);
    const bw = hw * 0.78 * 2 / 3;                                     // the bids wall covers the hull-camera screen on purpose
    for (let k = 0; k < 3; k++) K.backScreen('display_sheet', -hw * 0.78 + k * bw + 0.1, -hw * 0.78 + (k + 1) * bw - 0.1, 1.05, 2.8);
    K.sign('2 BIDS', 0, 3.02, Dp - 0.2);

    // ---- The clear strip between the desk and the walls: nobody stands between a watcher and its board ----
    const xo = hw - 0.75, xi = a + t + 0.35, zo = Dp - 0.55, zi = z1 + t + 0.35;
    K.mark('floor_marking', [[-xo, zr], [-xo, zo], [xo, zo], [xo, zr], [xi, zr], [xi, zi], [-xi, zi], [-xi, zr]], { style: 'dash' });
  },
});

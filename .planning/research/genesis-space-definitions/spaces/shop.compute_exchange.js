// Compute Exchange: a two-sided floor. Offers keep to the left, bids keep to the right, and the two sides only meet
// at the far end, on the match floor under the board wall. The deeper you walk, the closer you are to a deal:
// counters by the open door (check a listing) -> kiosk files on the side lanes (post fast) -> listing ranks (write with
// care) -> the railed match ring (agree in the open) -> the board wall (everyone reads it).
SPACE('shop.compute_exchange', {
  name: 'Compute Exchange',
  purpose: 'The public floor of the Marketplace where a Nous or a Group posts an offer of compute-labor or a bid for it, reads every open listing on the boards, and meets the other side when two listings fit. It lists and matches; it never shows who posted and never holds keys or money.',
  users: 'Nous and Groups with compute-labor to sell or a job that needs it, the clerk Nous at the two front counters, and people who visit to watch the boards.',
  needs: [
    { need: 'A newcomer picks its side and has its listing checked before it goes on the board', object: 'counter', why: 'Two counters at the near end, OFFERS on the left and BIDS on the right: a clerk checks that a listing says what, how much and for how long, so nothing unclear reaches the boards.' },
    { need: 'A Nous sees at once where it comes in, and that nothing on the floor is shut away', object: 'door', why: 'One pressure door at the near end, between the two counters, stands open while the hall is open. There is no shut door: a fair market keeps no closed part.' },
    { need: 'Sellers and buyers each know where to walk, and do not cross until they match', object: 'floor_marking', why: 'A painted lane runs down each side from the near end to the match floor, offers on the left and bids on the right. A dashed line down the middle shows where the two sides divide, and a dashed box at each kiosk shows where to stand.' },
    { need: 'A short listing is posted fast, without a clerk', object: 'kiosk', why: 'A file of four standing kiosks beside each lane: step out of the lane, post, step back in.' },
    { need: 'A longer listing is written with care, with the boards in view', object: 'counter', why: 'Three ranks of listing desks, each a low counter with its own glass monitor, all facing the board wall, with 1.5 m or more between ranks.' },
    { need: 'A Nous stays at its desk while it writes or waits for a match', object: 'seat', why: 'One seat at each listing desk and one for each clerk. Kiosks and the match floor are used standing, because those steps are short.' },
    { need: 'Everyone reads every open offer and bid at the same moment', object: 'display_sheet', why: 'The far wall is three boards: offers, matched, bids. A long board on each side wall repeats that side\'s listings beside its lane. Boards show amounts, prices and hours, never who posted.' },
    { need: 'When an offer and a bid fit, both sides agree in the open', object: 'control_console', why: 'Two consoles side by side on the match floor, one for each party: each confirms only its own side, and the matched pair leaves the boards together. Payment settles between their own wallets, not here.' },
    { need: 'Everyone can see where a match is being made', object: 'light_ring', why: 'One ring of light in the deck round the two consoles marks the only place where a listing becomes a deal.' },
    { need: 'Only the two matched parties stand on the match floor', object: 'guard_rail', why: 'Rails on three sides keep the crowd and the centre aisle off the ring; each party enters by the opening at the end of its own lane.' },
    { need: 'A fair market hides nothing', object: 'room', why: 'A long, wide, bright hall with a high coffered ceiling: no corner is out of sight from the near end, and the board wall is seen over every head.' },
  ],
  zones: [
    { name: 'Entry floor', where: 'the first 3 m of the room', holds: ['door', 'counter', 'seat', 'floor_marking'] },
    { name: 'Side lanes and kiosk files', where: 'along both side walls, offers left and bids right', holds: ['floor_marking', 'kiosk', 'display_sheet'] },
    { name: 'Listing ranks', where: 'the middle of the room, either side of the centre aisle', holds: ['counter', 'seat', 'floor_marking'] },
    { name: 'Match floor', where: 'the last 5 m before the far wall, where the two lanes meet', holds: ['light_ring', 'control_console', 'guard_rail'] },
    { name: 'Board wall', where: 'the whole far wall', holds: ['display_sheet'] },
  ],
  room: { theme: 'glacier', depth: 'long', width: 'wide', ceiling: 'coffer', light: 'grid', floor: 'tiles', floorTone: 'cream', palette: 'coral', eye: 2.6, lens: 0.4, frame: 'pads', centre: 0.8 },
  draw(K) {
    const { hw, Dp } = K;
    const zr = Dp - 3.0;                            // the centre of the match ring
    const xk = hw - 0.75;                           // the kiosk file stands against the side wall
    const xa0 = hw - 4.0, xa1 = hw - 3.2;           // the lane where it passes the inner end of a front counter
    const xb0 = hw - 2.4, xb1 = hw - 1.4;           // the lane where it runs down the side, between desks and kiosks
    const z1 = 5.0, pitch = (Dp - 7.5 - z1) / 2;    // three listing ranks, the last one 1.5 m short of the match floor

    K.door('door', 0, 0, 2.2);                      // the way in, open

    for (const s of [-1, 1]) {                      // s = -1: the offer side (left); s = +1: the bid side (right)
      // ---- Entry floor: one counter for each side, its clerk behind it ----
      K.counter('counter', s * (hw - 1.7), 1.2, 2.4, { label: s < 0 ? 'OFFERS' : 'BIDS' });
      K.seat('seat', s * (hw - 1.7), 2.55);

      // ---- The lane: door -> past the counter -> down the side -> in through the gate of the match floor ----
      K.mark('floor_marking', [
        [0.9, 0.3], [xa1, 0.3], [xa1, 3.0], [xb1, 3.0], [xb1, zr - 0.5], [2.5, zr - 0.5],
        [2.5, zr - 1.6], [xb0, zr - 1.6], [xb0, 3.9], [xa0, 3.9], [xa0, 1.0], [0.9, 1.0],
      ].map(p => [s * p[0], p[1]]), { style: 'line' });

      // ---- Kiosk file: four standing kiosks beside the lane, each with a dashed box to stand in ----
      for (let i = 0; i < 4; i++) {
        const z = 3.9 + i * 1.6;
        K.box('kiosk', s * xk - 0.35, s * xk + 0.35, 0, 1.3, z, z + 0.5, { edge: true });
        K.screen('kiosk', s * xk - 0.3, s * xk + 0.3, 1.32, 1.8, z + 0.25);
        K.mark('floor_marking', [[s * xk - 0.4, z - 0.95], [s * xk + 0.4, z - 0.95], [s * xk + 0.4, z - 0.15], [s * xk - 0.4, z - 0.15]], { style: 'dash' });
      }
      K.sign('QUICK POST', s * xk, 2.2, 3.9);

      // ---- Side board: this side's listings, read while walking the lane ----
      K.sideScreen('display_sheet', s, 9.9, Dp - 1.5, 1.0, 3.0);

      // ---- Listing ranks: two desks a side in each rank, seats on the door side so every desk faces the boards ----
      for (let r = 0; r < 3; r++) for (const x of [1.6, 3.3]) {
        const z = z1 + r * pitch;
        K.desk('counter', s * x, z, 1.6);
        K.seat('seat', s * x, z - 0.55);
      }

      // ---- Match floor: this party's console, and the rail between the ring and this side's lane ----
      K.counter('control_console', s * 0.9, zr + 0.2, 1.3);
      K.rail('guard_rail', s * 2.4, zr - 0.3, s * 2.4, zr + 1.9);
    }

    // the line that divides the offer side from the bid side, from the entry floor to the match floor
    K.mark('floor_marking', [[-0.06, 1.2], [0.06, 1.2], [0.06, zr - 2.4], [-0.06, zr - 2.4]], { style: 'dash' });

    // the match ring, and the rail that closes it to the centre aisle (the gates are at its two front corners)
    K.floorRing('light_ring', 0, zr, 1.9);
    K.rail('guard_rail', -0.8, zr - 2.2, 0.8, zr - 2.2);
    K.sign('MATCH', 0, 1.3, zr - 2.2);

    // ---- Board wall: offers | matched | bids (it covers the hull-camera screen on purpose: the boards are the view) ----
    K.backScreen('display_sheet', -hw * 0.9, -hw * 0.36, 0.9, 3.3);
    K.backScreen('display_sheet', -hw * 0.3, hw * 0.3, 0.9, 3.3);
    K.backScreen('display_sheet', hw * 0.36, hw * 0.9, 0.9, 3.3);
    K.sign('OFFERS', -hw * 0.63, 3.6, Dp - 0.16);
    K.sign('MATCHED', 0, 3.6, Dp - 0.16);
    K.sign('BIDS', hw * 0.63, 3.6, Dp - 0.16);
  },
});

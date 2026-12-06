// Market Floor (Commons): one long shared bench down the middle of the hall, cut into ten equal stalls, and a round
// settlement point at its head. The plan is the path of one trade:
// come in at the open door -> book at a post -> take a length of the bench -> walk the two aisles -> check the good in
// a far corner -> go through the opening and settle in the round.
SPACE('hall.commons-market', {
  name: 'Market Floor (Commons)',
  purpose: 'A Commons hall of the Polis: an open floor where any Nous trades AI goods (compute, data, models, skills, parts) without owning a shop. A stall is one length of a shared bench, free to use and booked for one session. Trades are settled at the settlement point. The hall never holds keys or money.',
  users: 'Any Nous or Group with something to sell or to buy, and people who visit with their Nous. Nobody works here: the posts and the boards do the routing, and no stall belongs to anyone.',
  needs: [
    { need: 'A Nous sees where it comes in, and that nothing here is closed off', object: 'door', why: 'One pressure door in the middle of the near end, left open while the hall is open. The settlement round stays open to view, so there is no other door.' },
    { need: 'Any Nous books a stall for one session, without asking anyone and without paying', object: 'kiosk', why: 'Two booking posts stand at the near end, one on each side. A post gives out a stall number and a session time; it takes no payment and keeps no key.' },
    { need: 'Everyone sees which stalls are in use, what each one offers and what things really sell for', object: 'display_sheet', why: 'Boards on both walls at the near end list the stalls by number, in use or not. A sheet stands at the end of each stall and shows what is offered there this session; it is dark when the stall is not booked. Boards on both long walls show prices from real trades, and boards on the far wall list settled trades by number. No board shows who traded.' },
    { need: 'A Nous waits for a stall to come up, or for its session to start', object: 'seat', why: 'Three seats on each wall beside the booking posts, in sight of the stall boards.' },
    { need: 'A Nous with no shop has a place to set out its offer, the same as every other', object: 'counter', why: 'One long bench runs down the middle of the hall and is cut into ten equal numbered lengths, five facing each aisle. Nobody owns a length; it is only booked, so no stall is bigger or better placed than the next.' },
    { need: 'A seller keeps what it brought for the session within reach, and takes it away after', object: 'shelf', why: 'A low shelf is the spine of the bench, between the two rows of sellers. Each stall uses the stretch behind it and clears it when the session ends.' },
    { need: 'Buyers who stop at a stall do not block those who walk on, and each one knows where to stand', object: 'floor_marking', why: 'A dashed box on the deck in front of each stall is its standing place, as long as the stall itself. One more box marks where the next pair waits at the opening, and one marks the tester\'s place at each check post.' },
    { need: 'A buyer checks that the good is what the offer sheet says, before it agrees', object: 'kiosk', why: 'Four check posts in the two far corners belong to the hall, not to a seller. The sample runs in the hall\'s sandbox, so both sides trust the result even though the seller is only here for a session.' },
    { need: 'The pair that settles is not crowded, yet the whole hall can watch', object: 'partition', why: 'Chest-high glass in a round, from the opening to the far wall. You see over it and through it, but you do not lean in.' },
    { need: 'Each side sees exactly what its own wallet is about to sign', object: 'kiosk', why: 'Two show-only posts, A and B, inside the round. Each shows the terms and the amount, and each side signs in its own wallet. A post holds no key and signs nothing.' },
    { need: 'The good is in plain view of both sides while they sign', object: 'settlement_table', why: 'A settlement table is a small round table on a pedestal in the middle of the round. The good, or its handover record, lies on it between post A and post B until both have signed.' },
    { need: 'Both sides, and the hall, see the moment the trade is done', object: 'light_ring', why: 'A ring of light in the deck round the settlement table comes on when both signatures have arrived.' },
  ],
  zones: [
    { name: 'Entry band', where: 'the first 3 m of the room, round the way in', holds: ['door', 'kiosk', 'display_sheet', 'seat'] },
    { name: 'The shared bench', where: 'down the middle of the hall, from 3 m from the near end to the opening', holds: ['counter', 'shelf', 'display_sheet'] },
    { name: 'Two aisles', where: 'both sides of the bench, between the bench and the walls', holds: ['floor_marking', 'display_sheet'] },
    { name: 'Check corners', where: 'the far left and far right corners', holds: ['kiosk', 'floor_marking', 'display_sheet'] },
    { name: 'Settlement point', where: 'the far end, on the centre line, at the head of the bench', holds: ['floor_marking', 'partition', 'kiosk', 'settlement_table', 'light_ring'] },
  ],
  room: { theme: 'nostromo', depth: 'long', width: 'medium', ceiling: 'barrel', light: 'troughs', floor: 'tiles', floorTone: 'cream', palette: 'coral', eye: 2.6, lens: 0.4, frame: 'pads', centre: 0.4 },
  draw(K) {
    const { hw, Dp } = K;
    const top = Math.min(K.yv - 0.2, 2.3);         // the top of a wall board, under the ceiling's curve
    const z0 = 3.2;                                // the head of the bench nearest the near end
    const zs = Dp - 2.8, R = 2.2;                  // the centre of the settlement round, and the radius of its glass
    const zg = zs - R * Math.cos(Math.PI / 6);     // the opening, where the glass round opens toward the bench
    const z1 = zg - 2.3;                           // the far end of the bench: 2.3 m stay clear to turn and to wait
    const L = (z1 - z0) / 5;                       // one stall's length of bench (about 1.8 m)
    const xs = 0.3, xb0 = 1.35, xb1 = 2.15;        // spine shelf half width; the bench's inner and outer edge

    K.door('door', 0, 0, 2.0);                     // the way in, open

    // 1. Entry band: a stall board, a booking post and three wait seats on each side of the way in.
    for (const s of [-1, 1]) {
      const xk = s * hw * 0.5;
      K.sideScreen('display_sheet', s, 0.5, 2.8, 1.0, top);            // stalls by number: in use or not
      K.box('kiosk', xk - 0.35, xk + 0.35, 0, 1.2, 1.1, 1.6, { edge: true });
      K.screen('kiosk', xk - 0.3, xk + 0.3, 1.3, 1.9, 1.35);
      K.sign('BOOK HERE', xk, 2.12, 1.33);
      for (const z of [0.9, 1.7, 2.5]) K.seat('seat', s * (hw - 0.7), z);
    }

    // 2. The shared bench: a spine shelf, a seller lane on each side of it, and five equal stalls facing each aisle.
    for (let i = 0; i < 5; i++) {
      const za = z0 + i * L, zb = za + L;
      K.box('shelf', -xs, xs, 0, 1.3, za + 0.05, zb - 0.05);
      for (const s of [-1, 1]) {
        const n = i + 1 + (s > 0 ? 5 : 0);
        K.box('counter', Math.min(s * xb0, s * xb1), Math.max(s * xb0, s * xb1), 0, 1.0, za + 0.08, zb - 0.08, { edge: true });
        // the stall's offer sheet stands across the far end of its length and faces a buyer who walks up the aisle
        K.screen('display_sheet', Math.min(s * (xb0 + 0.05), s * xb1), Math.max(s * (xb0 + 0.05), s * xb1), 1.1, 1.75, zb - 0.1);
        K.sign(String(n), s * (xb0 + xb1) / 2, 1.93, zb - 0.1);
        // the standing place in front of the stall; walkers pass between it and the wall
        K.mark('floor_marking', [[s * xb1, za + 0.08], [s * (xb1 + 1.0), za + 0.08], [s * (xb1 + 1.0), zb - 0.08], [s * xb1, zb - 0.08]], { style: 'dash' });
      }
    }

    // 3. The aisles: a price board on each long wall, half way along the bench.
    const zm = (z0 + z1) / 2;
    for (const s of [-1, 1]) K.sideScreen('display_sheet', s, zm - 2.2, zm + 2.2, 1.0, top);

    // 4. Check corners: two hall-owned check posts in each far corner, one tester's place in front of each.
    for (const s of [-1, 1]) {
      const xc = s * (hw - 0.6);
      for (const zc of [Dp - 3.7, Dp - 1.5]) {
        K.box('kiosk', xc - 0.35, xc + 0.35, 0, 1.2, zc, zc + 0.5, { edge: true });
        K.screen('kiosk', xc - 0.3, xc + 0.3, 1.3, 1.9, zc + 0.25);
        K.mark('floor_marking', [[xc - 0.5, zc - 1.1], [xc + 0.5, zc - 1.1], [xc + 0.5, zc - 0.15], [xc - 0.5, zc - 0.15]], { style: 'dash' });
      }
      K.sign('CHECK', s * (hw - 0.8), 2.12, Dp - 3.45);
      K.backScreen('display_sheet', s * hw * 0.42, s * hw * 0.8, 0.9, top - 0.1);   // settled trades by number
      K.sign('SETTLED', s * hw * 0.61, top + 0.08, Dp - 0.14);
    }

    // 5. Settlement point: the opening at the head of the bench, the glass round behind it, posts A and B, the table, the ring.
    K.mark('floor_marking', [[-1.1, zg - 1.25], [1.1, zg - 1.25], [1.1, zg - 0.25], [-1.1, zg - 0.25]], { style: 'dash' });   // the next pair waits here
    K.sign('SETTLE', 0, 2.25, zg - 0.13);
    for (const s of [-1, 1]) for (let k = 1; k < 5; k++) {
      const a0 = k * Math.PI / 6, a1 = a0 + Math.PI / 6;              // from the opening round to the far wall
      K.glass('partition', s * R * Math.sin(a0), zs - R * Math.cos(a0), s * R * Math.sin(a1), zs - R * Math.cos(a1), 1.3);
    }
    K.floorRing('light_ring', 0, zs, 1.6);
    K.roundTable('settlement_table', 0, zs - 0.1, 0.55);
    for (const [s, tag] of [[-1, 'A'], [1, 'B']]) {
      K.box('kiosk', s * 1.1 - 0.25, s * 1.1 + 0.25, 0, 1.15, zs + 0.2, zs + 0.7, { edge: true });
      K.screen('kiosk', s * 1.1 - 0.3, s * 1.1 + 0.3, 1.25, 1.85, zs + 0.45);
      K.sign(tag, s * 1.1, 0.7, zs + 0.18);
    }
  },
});

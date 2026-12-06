// Settlement and Contract Hall: open door -> lanes -> counter line -> signing floor -> booths (each shut by its own door).
// The plan is the path of one deal.
SPACE('shop.settlement_hall', {
  name: 'Settlement and Contract Hall',
  purpose: 'A public hall where the two sides of a deal agree a contract, settle it or open a dispute. Clerks check the terms at a counter and the escrow state is shown to all. Each party signs in its own wallet: the hall never holds keys or money, and it never judges a dispute.',
  users: 'Clerk Nous who work the counters, and the Nous, Groups and visiting owners who come in pairs as the two sides of a deal.',
  needs: [
    { need: 'A newcomer asks where its business goes', object: 'counter', why: 'One ask desk at the near end points each visitor to the right lane, so nobody queues twice.' },
    { need: 'The two sides of a deal see where they come in, that nothing in the hall is locked away, and that a booth in use is closed', object: 'door', why: 'One pressure door at the near end, on the middle way, stands open while the hall is open. Each booth has a shut door in its glass side toward the middle way. No door locks anything away: the hall holds nothing of value, and the booths are seen from the hall.' },
    { need: 'Each kind of business has its own desk: a new deal, a settlement, a dispute', object: 'counter', why: 'Four labelled desks in one line across the hall; a clerk at each checks the terms against the escrow record.' },
    { need: 'Visitors wait in order and do not crowd a desk', object: 'guard_rail', why: 'Rails make one lane for each desk, so the order of arrival is the order of service.' },
    { need: 'Only one deal stands at a desk at a time', object: 'floor_marking', why: 'A dashed box on the deck in front of each desk is the serving spot; the next in line waits behind it and cannot read the deal ahead.' },
    { need: 'Everyone can see the state of every escrow', object: 'display_sheet', why: 'Boards over the counter line and on the side walls list each deal by its number and state (open, funded, released, disputed), never by who owns it; a sheet at the near end shows the fee from real settlements.' },
    { need: 'Each party sees exactly what its own wallet is about to sign', object: 'kiosk', why: 'Show-only signing stations in pairs, A and B: each shows the text and the amount, and the party signs in its own wallet. The station holds no key and signs nothing.' },
    { need: 'Both sides see the moment the deal is signed by both', object: 'light_ring', why: 'A ring of light in the deck between station A and station B comes on when both signatures have arrived.' },
    { need: 'Two sides work out a contract or a dispute without being overheard', object: 'partition', why: 'Booths at the far end with glass fronts, solid dividers and a shut door each: the hall can see a booth is in use, not what is said.' },
    { need: 'The two sides face each other as equals with the text between them', object: 'booth_table', why: 'A booth table is a low table on a pedestal in each booth; one side sits left, the other right, and the contract sheet is at its head.' },
    { need: 'Clerks, parties in a booth and parties who wait for the other side can sit', object: 'seat', why: 'One seat behind each desk, four at each booth table, and a row between the booths for a party whose other side has not come yet.' },
    { need: 'Nothing of value is kept here', object: 'room', why: 'An open, bright hall seen from the near end to far wall, with no locked store: there is nowhere to hold a key or a coin.' },
  ],
  zones: [
    { name: 'Entry band', where: 'the first 3 m of the room', holds: ['door', 'counter', 'seat', 'display_sheet'] },
    { name: 'Queue lanes', where: 'from the entry band to the counter line, two lanes on each side of the middle way', holds: ['guard_rail', 'floor_marking'] },
    { name: 'Counter line', where: 'across the hall at one third of its depth', holds: ['counter', 'seat', 'display_sheet'] },
    { name: 'Signing floor', where: 'behind the counter line, both sides of the middle way', holds: ['kiosk', 'light_ring', 'display_sheet'] },
    { name: 'Contract and dispute booths', where: 'the last 5 m, contract booths on the left wall and dispute booths on the right', holds: ['partition', 'door', 'booth_table', 'seat', 'display_sheet'] },
  ],
  room: { theme: 'champagne', depth: 'long', width: 'wide', ceiling: 'vault', light: 'troughs', floor: 'lanes', floorTone: 'cream', palette: 'azure', eye: 2.6, lens: 0.47, frame: 'pads', centre: 0.34 },
  draw(K) {
    const { hw, Dp } = K;
    const zc = Dp * 0.34;                 // the counter line
    const zb = Dp - 5.0;                  // the front of the booths
    const zs = [zc + 3.0, zb - 2.0];      // the two rows of signing pairs
    const lanes = [                       // lane centre (x) and the desk's label
      [-hw * 0.68, 'NEW DEAL'], [-hw * 0.32, 'SETTLE'], [hw * 0.32, 'SETTLE'], [hw * 0.68, 'DISPUTE'],
    ];

    K.door('door', 0, 0, 2.2);           // the way in, open, on the middle way

    // 1. Entry band: the ask desk on the left, the fee sheet on the right wall.
    K.counter('counter', -hw * 0.78, 0.7, 1.5, { label: 'ASK HERE' });
    K.seat('seat', -hw * 0.78, 1.85);
    K.sideScreen('display_sheet', 1, 0.8, 2.6, 0.9, 2.5);

    // 2. Queue lanes: the middle way runs from the door to the booths; a railed lane leads to each desk.
    K.mark('floor_marking', [[-0.45, 0.9], [0.45, 0.9], [0.45, zb], [-0.45, zb]], { style: 'line' });
    for (const f of [0.14, 0.5, 0.86]) for (const s of [-1, 1]) K.rail('guard_rail', s * hw * f, 3.2, s * hw * f, zc - 0.25);
    for (const [x] of lanes) {
      K.mark('floor_marking', [[x - 0.5, 3.2], [x + 0.5, 3.2], [x + 0.5, zc - 1.25], [x - 0.5, zc - 1.25]], { style: 'line' });
      K.mark('floor_marking', [[x - 0.7, zc - 1.15], [x + 0.7, zc - 1.15], [x + 0.7, zc - 0.2], [x - 0.7, zc - 0.2]], { style: 'dash' });
    }

    // 3. Counter line: four desks, a clerk behind each, the gate in the middle, the escrow boards overhead.
    for (const [x, label] of lanes) {
      K.counter('counter', x, zc, hw * 0.3, { label });
      K.seat('seat', x, zc + 1.25);
    }
    for (const s of [-1, 1]) {
      K.screen('display_sheet', s * hw * 0.17, s * hw * 0.83, 2.4, K.yv - 0.1, zc + 0.38);
      K.sign('ESCROW', s * hw * 0.5, 2.22, zc + 0.36);
    }

    // 4. Signing floor: four pairs of show-only stations, a ring between A and B, the escrow state on both walls.
    for (const z of zs) for (const s of [-1, 1]) {
      const cx = s * hw * 0.5;
      K.floorRing('light_ring', cx, z, 0.8);
      for (const [dx, tag] of [[-1.3, 'A'], [1.3, 'B']]) {
        K.box('kiosk', cx + dx - 0.25, cx + dx + 0.25, 0, 1.15, z - 0.25, z + 0.25, { edge: true });
        K.screen('kiosk', cx + dx - 0.3, cx + dx + 0.3, 1.25, 1.85, z);
        K.sign(tag, cx + dx, 0.7, z - 0.27);
      }
    }
    for (const s of [-1, 1]) K.sideScreen('display_sheet', s, zs[0] - 0.6, zs[1] + 0.6, 0.9, 2.6);

    // 5. Booths: two on each side of the middle way; contract on the left, dispute on the right.
    const xg = hw * 0.36, bd = (Dp - 0.3 - zb) / 2, tx = hw * 0.68;
    for (const s of [-1, 1]) {
      K.glass('partition', s * xg, zb, s * hw, zb, 2.2);                       // the glass front toward the hall
      for (let i = 0; i < 2; i++) {
        const z0 = zb + i * bd;
        if (i === 0) K.wall('partition', s * xg, s * hw, z0 + bd, 2.2);         // the solid divider between the two booths
        K.glass('partition', s * xg, z0 + 0.95, s * xg, z0 + bd, 2.2);         // the side toward the middle way; the first 0.95 m is the door
        K.door('door', s * xg, z0 + 0.05, 0.85, 1.9, { at: s * xg, closed: true });   // the booth's door, shut, in the glass line
        K.table('booth_table', s * tx, z0 + 0.75, 0.9, 1.3);
        for (const dx of [-0.95, 0.95]) for (const dz of [1.1, 1.75]) K.seat('seat', s * tx + dx, z0 + dz);
        K.screen('display_sheet', s * tx - 0.7, s * tx + 0.7, 1.0, 2.0, z0 + bd - 0.1);   // the contract sheet at the head of the table
        K.sign((s < 0 ? 'CONTRACT ' : 'DISPUTE ') + (i + 1), s * tx, 2.4, z0);
      }
    }
    // A party whose other side has not come yet waits between the booths, in sight of their doors.
    for (const dz of [1.0, 2.3, 3.6]) for (const sx of [-0.4, 0.4]) K.seat('seat', sx, zb + dz);
  },
});

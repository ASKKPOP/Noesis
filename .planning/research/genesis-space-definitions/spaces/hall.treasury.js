// Treasury and Tax Office: one round trip about a glass watch room. A payer goes in along the left (file), across the
// far end (pay, in front of the public account boards) and out along the right (receipt, records). The accounts are
// watched in the middle of the room, in glass, where every payer walks round them. The way in is an open door at the
// near end; the watch room's one doorway is closed by a shut door.
SPACE('hall.treasury', {
  name: 'Treasury and Tax Office',
  purpose: 'The Polis\'s treasury office. Its accounts are kept and watched here in full view, and residents and businesses come to file, pay their taxes and take a receipt. The tax rules are the Polis\'s law: this room only receives, records and answers questions. It never holds keys or money.',
  users: 'Treasury clerk Nous at the desks, watcher Nous in the watch room, and the resident Nous, Groups and visiting owners who come to pay or to ask.',
  needs: [
    { need: 'A newcomer says what it came for: to pay, to ask, or to get an old receipt again', object: 'reception_desk', why: 'One desk at the near end sends each visitor the right way, so a visitor with a question does not walk the whole round.' },
    { need: 'A Nous sees where it comes in, and that only watchers enter the watch room', object: 'door', why: 'The way in stands open in the middle of the near end. A shut door closes the watch room\'s one doorway, which faces the near end; its seven glass sides stay clear, so the accounts are still watched in full view.' },
    { need: 'Anyone can read the tax rule in force, and see what came in and what was spent', object: 'display_sheet', why: 'Glass sheets on the walls: the rule as the Polis passed it, on both sides of the near end, and two account boards on the far wall that show sums by fund, never who paid.' },
    { need: 'Payers move one way, in the order of the steps, and do not meet head-on', object: 'floor_marking', why: 'Paint on the deck: one lane runs in along the left, across the far end and out along the right, and a dashed box at each desk and post is the spot for one payer at a time.' },
    { need: 'A payer\'s return is checked against the rule, and after it has paid it is given its receipt', object: 'service_desk', why: 'Three filing desks on the left, each with a glass monitor for the return, and one long receipt counter on the right that the payer walks along on its way out.' },
    { need: 'One payer\'s return is not read by the next, and the watchers are not disturbed', object: 'partition', why: 'A solid fin stands beside each filing desk\'s monitor. Glass walls close the watch room: everyone sees into it, and its one door faces the near end.' },
    { need: 'The treasury accounts are kept and watched', object: 'control_console', why: 'Three consoles in the watch room, where watchers compare each account on the chain with the office\'s records. A console only shows the accounts; it cannot move anything.' },
    { need: 'A payer sees exactly the sum its own wallet is about to pay', object: 'service_desk', why: 'A pay post is a standing post with a glass monitor that only shows: the tax due and the treasury account it goes to. The payer signs in its own wallet; the post holds no key and takes no money.' },
    { need: 'Everyone sees the moment a payment reaches the treasury', object: 'light_ring', why: 'A ring of light in the deck round the watch room comes on when a payment lands in the account on the chain.' },
    { need: 'Every return and every receipt can be looked up later', object: 'records_archive', why: 'Archive units along the right wall, behind the receipt counter and out of a visitor\'s reach. They keep records only: no keys and no money.' },
    { need: 'A payer with a question about its bill gets an answer', object: 'meeting_table', why: 'A round table at the near end where a clerk and the payer sit over the bill. The clerk explains the rule; it cannot change it.' },
    { need: 'Clerks, watchers, askers and payers who wait can sit', object: 'seat', why: 'One seat at each desk and console, three at the question table, two before the pay posts and two after them, where a payer waits for the chain to confirm.' },
    { need: 'The Polis\'s accounts are watched in public', object: 'room', why: 'A bright eight-sided hall with one centre: the glass watch room stands under the light ring in the middle, the payers walk round it, and there is no locked store anywhere.' },
  ],
  zones: [
    { name: 'Entry band', where: 'the first 3 m of the room: the way in in the middle, reception on the left, the question table on the right', holds: ['door', 'reception_desk', 'meeting_table', 'seat', 'display_sheet'] },
    { name: 'Filing side (the way in)', where: 'along the left wall, three desks one after the other', holds: ['service_desk', 'partition', 'seat', 'floor_marking'] },
    { name: 'Watch room', where: 'the middle of the room, an eight-sided glass room under the light ring', holds: ['partition', 'door', 'control_console', 'seat', 'light_ring'] },
    { name: 'Pay line', where: 'across the far end, in front of the account boards on the far wall', holds: ['service_desk', 'display_sheet', 'seat', 'floor_marking'] },
    { name: 'Receipt and records side (the way out)', where: 'along the right wall, from the far end back to the near end', holds: ['service_desk', 'records_archive', 'seat', 'floor_marking'] },
  ],
  room: { theme: 'deco', depth: 'medium', width: 'wide', ceiling: 'octa', light: 'ring', floor: 'rings', floorTone: 'terracotta', palette: 'ivory', eye: 2.6, lens: 0.34, frame: 'octa', centre: 0.47 },
  draw(K) {
    const { hw, Dp } = K, zc = K.fz;                    // zc: the centre of the watch room
    const R = 2.5, ap = R * Math.cos(Math.PI / 8);      // the watch room: corner radius, and half its width across flats (2.31)
    const zA = 3.0, zE = Dp - 4.4, bay = (zE - zA) / 3; // the filing side runs from zA to zE, three bays
    const zW = Dp - 4.0;                                // the cross walk behind the watch room
    const zp = Dp - 2.0;                                // the pay posts
    const xl = -(hw - 3.3), xr = hw - 3.7, w = 0.15;    // the lane: its centre on the way in and on the way out, and half its width

    K.door('door', 0, 0, 2.2);                          // the way in, open

    // The lane: in along the left, across the far end, out along the right (one U about the watch room).
    K.mark('floor_marking', [[xl - w, 1.0], [xl - w, zW + w], [xr + w, zW + w], [xr + w, 3.3], [xr - w, 3.3], [xr - w, zW - w], [xl + w, zW - w], [xl + w, 1.0]], { style: 'line' });

    // Entry band, left: reception, with the tax rule in force on the wall beside it.
    K.counter('reception_desk', -(hw - 2.0), 0.9, 1.9, { label: 'START' });
    K.seat('seat', -(hw - 2.0), 2.05);
    K.sideScreen('display_sheet', -1, 0.7, 2.7, 1.0, 2.7);
    K.sign('TAX RULE', -(hw - 1.1), 2.95, 2.7);

    // Entry band, right: the question table (a clerk by the wall, the asker and its owner on the room side), with the same rule beside it.
    K.roundTable('meeting_table', hw - 2.3, 1.9, 0.8);
    K.seat('seat', hw - 0.9, 1.9);
    K.seat('seat', hw - 3.5, 1.45);
    K.seat('seat', hw - 3.5, 2.4);
    K.sideScreen('display_sheet', 1, 0.9, 2.9, 1.2, 2.7);
    K.sign('ASK', hw - 2.3, 1.5, 1.1);

    // 1 FILE: three desks along the left wall. The fin on the near side of each desk hides its monitor from the desk before it.
    for (let i = 0; i < 3; i++) {
      const z0 = zA + i * bay;
      K.wall('partition', -hw, -(hw - 1.5), z0, 2.2);
      K.sign('FILE ' + (i + 1), -(hw - 0.8), 1.75, z0);
      K.mark('floor_marking', [[-(hw - 0.5), z0 + 0.2], [-(hw - 2.3), z0 + 0.2], [-(hw - 2.3), z0 + 1.0], [-(hw - 0.5), z0 + 1.0]], { style: 'dash' });   // one payer stands here
      K.counter('service_desk', -(hw - 1.4), z0 + 1.1, 1.9);
      K.screen('service_desk', -(hw - 0.5), -(hw - 1.3), 1.1, 1.6, z0 + 1.5);   // the return, at the wall end of the desk, behind the fin
      K.seat('seat', -(hw - 1.4), z0 + 2.15);                                    // the clerk
    }
    K.wall('partition', -hw, -(hw - 1.5), zE, 2.2);     // the fin that closes the last desk

    // The watch room: eight glass sides, one doorway (1.1 m) in the side that faces the near end, closed by a shut door.
    const pt = k => { const a = -Math.PI / 8 + k * Math.PI / 4; return [R * Math.sin(a), zc - R * Math.cos(a)]; };
    for (let k = 1; k < 8; k++) { const a = pt(k), b = pt(k + 1); K.glass('partition', a[0], a[1], b[0], b[1], 2.6); }
    K.glass('partition', pt(0)[0], zc - ap, -0.55, zc - ap, 2.6);
    K.glass('partition', 0.55, zc - ap, pt(1)[0], zc - ap, 2.6);
    K.door('door', 0, zc - ap, 1.1, 2.3, { closed: true });
    K.sign('WATCH', 0, 2.85, zc - ap);
    for (const x of [-1.3, 0, 1.3]) {                   // a watcher sits on the doorway side and looks over its console to the pay line
      K.seat('seat', x, zc - 0.55);
      K.desk('control_console', x, zc + 0.1, 1.2);
    }
    K.floorRing('light_ring', 0, zc, 3.0);              // comes on when a payment lands

    // 2 PAY: three show-only posts across the far end; the payer faces the account boards while it signs in its own wallet.
    let n = 0;
    for (const x of [-hw * 0.4, 0, hw * 0.4]) {
      n++;
      K.mark('floor_marking', [[x - 0.6, zp - 1.3], [x + 0.6, zp - 1.3], [x + 0.6, zp - 0.35], [x - 0.6, zp - 0.35]], { style: 'dash' });
      K.box('service_desk', x - 0.3, x + 0.3, 0, 1.15, zp - 0.25, zp + 0.25, { edge: true });
      K.screen('service_desk', x - 0.35, x + 0.35, 1.25, 1.9, zp);
      K.sign('PAY ' + n, x, 2.15, zp);
    }
    // The account boards on the far wall, either side of the hull-camera screen: what came in (left), what was spent (right).
    K.backScreen('display_sheet', -hw * 0.94, -hw * 0.52, 1.2, 2.9);
    K.sign('TAXES IN', -hw * 0.73, 3.1, Dp - 0.15);
    K.backScreen('display_sheet', hw * 0.52, hw * 0.94, 1.2, 2.9);
    K.sign('SPENT', hw * 0.73, 3.1, Dp - 0.15);
    // Seats in the far corners: on the left a payer waits for a free post, on the right it waits for the chain to confirm.
    for (const s of [-1, 1]) for (const dz of [3.3, 2.3]) K.seat('seat', s * (hw - 0.9), Dp - dz);

    // 3 RECEIPT and records: one long counter along the way out; the clerks and the archive are behind it.
    const zR0 = 3.9, seg = (zE - zR0) / 3;
    for (let i = 0; i < 3; i++) K.box('service_desk', hw - 3.0, hw - 2.5, 0, 1.05, zR0 + i * seg, zR0 + (i + 1) * seg, { edge: true });
    K.sign('RECEIPT', hw - 2.75, 1.5, zR0 + 2 * seg);   // the far end: a payer comes here first, straight from the pay line
    K.sign('LOOK-UP', hw - 2.75, 1.5, zR0);             // the near end: an old receipt is found again
    K.seat('seat', hw - 2.0, zR0 + seg * 2.5);
    K.seat('seat', hw - 2.0, zR0 + seg * 0.5);
    const len = (zE - zR0 - 0.2 - 3 * 0.25) / 4;
    for (let i = 0; i < 4; i++) K.wallUnit('records_archive', 1, zR0 + 0.1 + i * (len + 0.25), len, { style: 'cabinet' });
    K.sign('RECORDS', hw - 1.05, 2.5, zR0 + 0.1);
  },
});

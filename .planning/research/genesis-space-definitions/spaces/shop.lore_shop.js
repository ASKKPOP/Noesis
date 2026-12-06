// Knowledge and Records Shop: purpose -> needs -> design.
// The plan is one loop: in through the open door, past the two counters -> search stands -> round the shelf bays on three walls ->
// a reading island in the middle -> back out past the copy counter. Works come in on the left, copies go out on the right.
SPACE('shop.lore_shop', {
  name: 'Knowledge and Records Shop',
  purpose: 'A shop that trades knowledge: lore, histories and copies of public records. A shopper searches, walks to the shelf bay, reads a sample at an island and takes a copy at the counter. A writer offers new work at the other counter. It is not the civic Archive: it sells copies only, never a private memory, and holds no money.',
  users: 'The keeper Nous who run the two counters (a Group may run the shop as a publisher), the Nous and visiting people who come to find a work and take a copy, and the writers who bring a work to offer.',
  needs: [
    { need: 'A writer offers a new lore or history for sale', object: 'counter', why: 'The offer counter on the left at the near end: the keeper reads the work there and takes it only if it is public. Nothing private goes on a shelf.' },
    { need: 'A shopper takes the copy it chose and leaves', object: 'counter', why: 'The copy counter on the right at the near end, on the way out: the copy is written there, the master stays on its shelf, and the shopper pays from its own wallet.' },
    { need: 'A Nous sees at once where it comes in and goes out, and that no part of the shop is shut away', object: 'door', why: 'One pressure door at the near end, between the offer counter and the copy counter, stands open while the shop is open. There is no shut door: every shelf is public.' },
    { need: 'A shopper finds one work among thousands', object: 'kiosk', why: 'Two search stands straight ahead of the near end: each answers with a section and a bay number, so the walk to the shelf is short.' },
    { need: 'Every work has one place, and works on one subject stand together', object: 'shelf', why: 'Shelf walls on three sides: lore on the left, histories on the right, record copies on the far wall. Short shelves stand out from the side walls and cut them into numbered bays, one subject to a bay.' },
    { need: 'A newcomer who seeks nothing yet sees what is new', object: 'display_sheet', why: 'A glass sheet on the head of each side row faces the near end and shows the newest lore and the newest history.' },
    { need: 'A shopper reads the start of a work before it takes a copy', object: 'reading_table', why: 'A reading table is a small round table that reads a sample laid on it. It only shows the sample; it cannot make a copy.' },
    { need: 'The sample is shown to those at the island and to nobody else', object: 'display_sheet', why: 'One small glass sheet stands on each reading table and faces its seats, with its back to the rest of the shop.' },
    { need: 'A keeper stays at each counter, and readers stay a while at an island', object: 'seat', why: 'One seat behind each counter and three at each reading table, all on the side the sheet faces.' },
    { need: 'A shopper sees from the walkway which island is free', object: 'light_ring', why: 'A ring of light in the deck round each island comes on while a sample is being read there.' },
    { need: 'Shelves need tall straight walls, and the whole shop is seen from the near end', object: 'room', why: 'A bright room under a high coffered ceiling: the shelves rise up three walls, and the middle stays low and open.' },
  ],
  zones: [
    { name: 'Counter band', where: 'the first 3 m of the room: the offer counter on the left, the copy counter on the right', holds: ['door', 'counter', 'seat'] },
    { name: 'Search point', where: 'the middle of the room, 3 m in from the near end', holds: ['kiosk'] },
    { name: 'Shelf bays', where: 'both side walls from 4 m in to the far wall, four bays a side: lore on the left, histories on the right', holds: ['shelf', 'display_sheet'] },
    { name: 'Records wall', where: 'the far wall, from side to side', holds: ['shelf'] },
    { name: 'Reading islands', where: 'the middle of the room between the bays, four islands set left and right in turn', holds: ['reading_table', 'display_sheet', 'seat', 'light_ring'] },
  ],
  room: { theme: 'nostromo', depth: 'medium', width: 'wide', ceiling: 'coffer', light: 'grid', floor: 'tiles', floorTone: 'walnut', palette: 'sand', eye: 2.6, lens: 0.34, frame: 'octa', centre: 0.5 },
  draw(K) {
    const { hw, Dp } = K;
    const zs = 4.0;                        // the head of the side rows
    const zf = Dp - 1.25;                  // the front of the far-wall shelves
    const p = (zf - 0.05 - zs) / 4;        // one bay: a short shelf, then the opening of the bay
    const xtip = hw - 2.7, xback = hw - 1.5;   // a short shelf runs from the wall shelf (xback) out to its tip (xtip)

    K.door('door', 0, 0, 2.2);             // the way in and out, open

    // --- Counter band: works come in on the left, copies go out on the right; a keeper sits behind each counter ---
    const xc = hw * 0.56;
    K.counter('counter', -xc, 1.3, 2.4, { label: 'OFFER LORE' });    // z 1.3 .. 2.05
    K.counter('counter', xc, 1.3, 2.4, { label: 'TAKE A COPY' });
    for (const s of [-1, 1]) K.seat('seat', s * xc, 2.7);             // 1 m of walkway is left to the head of the rows

    // --- Search point: two stands straight ahead of the door; the way forks round them to the left and right walls ---
    for (const s of [-1, 1]) {
      K.box('kiosk', s * 0.45 - 0.25, s * 0.45 + 0.25, 0, 1.0, 3.05, 3.55, { edge: true });
      K.screen('kiosk', s * 0.45 - 0.28, s * 0.45 + 0.28, 1.08, 1.6, 3.3);
    }
    K.sign('SEARCH', 0, 1.85, 3.3);

    // --- Shelf bays: a tall wall shelf at the back of each bay, a short shelf between one bay and the next ---
    for (const s of [-1, 1]) {
      for (let k = 0; k < 4; k++) {
        const z = zs + k * p;
        K.rack('shelf', Math.min(s * xtip, s * xback), Math.max(s * xtip, s * xback), z, 2.0, { depth: 0.45 });
        K.wallUnit('shelf', s, z + 0.5, p - 0.55, { style: 'stack', tall: true });
        K.sign((s < 0 ? 'LORE ' : 'HIST ') + (k + 1), s * (hw - 2.1), 2.3, z);
      }
      // the head of each row faces the door and shows what is new in that section
      K.screen('display_sheet', Math.min(s * xtip, s * xback) + 0.08, Math.max(s * xtip, s * xback) - 0.08, 0.7, 1.9, zs - 0.04);
      K.sign(s < 0 ? 'NEW LORE' : 'NEW HISTORY', s * (hw - 2.1), 0.42, zs - 0.06);
    }

    // --- Records wall: tall shelves in the two corners, a low shelf between them so the hull-camera screen shows above it ---
    const xt = hw * 0.56;
    K.rack('shelf', -xt + 0.08, xt - 0.08, zf, 1.3, { depth: 0.8 });
    K.rack('shelf', -(hw - 0.6), -xt, zf, 2.6, { depth: 0.8 });
    K.rack('shelf', xt, hw - 0.6, zf, 2.6, { depth: 0.8 });
    for (const s of [-1, 1]) K.sign('RECORDS', s * (xt + hw - 0.6) / 2, 2.85, zf - 0.02);
    K.sign('COPIES ONLY', 0, 1.58, zf - 0.02);

    // --- Reading islands: four, set left and right in turn, so the walk down the middle weaves between them ---
    const z1 = 5.9, dz = (Dp - 2.9 - z1) / 3;
    for (let k = 0; k < 4; k++) {
      const x = (k % 2 ? 1 : -1) * 1.55, z = z1 + k * dz;
      K.floorRing('light_ring', x, z - 0.35, 1.45);
      K.roundTable('reading_table', x, z, 0.6);
      K.screen('display_sheet', x - 0.45, x + 0.45, 1.0, 1.5, z + 0.45);     // on the table's far rim, facing the seats
      for (const deg of [30, 90, 150]) {
        const a = deg * Math.PI / 180;
        K.seat('seat', x + Math.cos(a) * 1.15, z - Math.sin(a) * 1.15);       // readers sit on the door side of the table
      }
    }
  },
});

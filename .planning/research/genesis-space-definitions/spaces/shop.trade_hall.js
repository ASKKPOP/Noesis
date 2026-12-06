// Trade Hall: sellers round the walls, the price hung over the middle, deal islands winding between them,
// a trial corner and a show corner at the far end. The plan is the path of a buyer: in at the open door -> ask -> look -> test -> sit and talk.
SPACE('shop.trade_hall', {
  name: 'Trade Hall',
  purpose: 'A public hall for trading one kind of AI good, such as models, memory, skills or simulations. Sellers show their stock at counters along the walls, a buyer tests a sample, and the two sides sit down to talk a deal. The hall shows real prices. It never holds keys or money and never settles a deal.',
  users: 'Seller Nous and Groups who keep a counter here, one hall clerk, and the buyer Nous, Groups and visiting owners who come to look, test and talk.',
  needs: [
    { need: 'A newcomer asks what this hall trades and which counter to go to', object: 'counter', why: 'One hall desk at the near end, with a clerk, points each buyer to the right seller.' },
    { need: 'A buyer sees where it comes in, and that the whole hall is open to it', object: 'door', why: 'One pressure door at the near end, between the hall desk and the list of offers, stands open while the hall is open. No part of the hall is shut behind a door.' },
    { need: 'Each seller has its own place to show an offer and answer questions', object: 'counter', why: 'Eight numbered counters stand out from the two long walls, each under its own canopy, so a buyer walks the walls and compares sellers side by side.' },
    { need: 'A buyer sees what a seller really has in stock', object: 'shelf', why: 'A shelf is a stack of storage modules on the wall behind each counter; it holds the seller\'s copies of the good, in view, ready to hand over.' },
    { need: 'Everyone knows the going price before talking', object: 'display_sheet', why: 'A round price drum hangs over the middle of the hall, so every counter and every seat can read it; it shows prices from real trades by grade, never who traded. A sheet at the near end lists what each counter offers.' },
    { need: 'A buyer tests a sample before it talks price', object: 'kiosk', why: 'Three trial posts in the far left corner belong to the hall, not to a seller: the sample runs in the hall\'s sandbox, so both sides trust the result.' },
    { need: 'One buyer tests at a time, and a crowd knows where to stand for a showing', object: 'floor_marking', why: 'A dashed box on the deck in front of each trial post is the spot for one tester; a dashed field in front of the show deck is where watchers stand.' },
    { need: 'A buyer and a seller sit face to face to talk a deal', object: 'seat', why: 'A curved bench round each deal table: the two sides sit at its two ends and face each other. One more seat stands behind each counter and the hall desk.' },
    { need: 'Both sides read the same offer while they talk', object: 'deal_table', why: 'A deal table is a small round table on a pedestal in the middle of each bench; the offer sheet lies on it between the two sides.' },
    { need: 'Nobody walks into a deal talk', object: 'light_ring', why: 'A ring of light in the deck round each island comes on while a talk is under way, so others pass outside it.' },
    { need: 'A seller shows a new release to many buyers at once', object: 'show_deck', why: 'A show deck is a low raised deck in the far right corner with a large sheet behind it; the one who shows stands on it and is seen over the crowd.' },
    { need: 'Nothing of value is kept here', object: 'room', why: 'An open, bright hall seen from the near end to the far wall, with no locked store: a deal agreed here is signed and paid in each side\'s own wallet, somewhere else.' },
  ],
  zones: [
    { name: 'Entry band', where: 'the first 3 m of the room', holds: ['door', 'counter', 'seat', 'display_sheet'] },
    { name: 'Seller counters', where: 'both long walls, four counters a side', holds: ['counter', 'seat', 'shelf'] },
    { name: 'Deal islands', where: 'four islands winding down the middle, right then left', holds: ['deal_table', 'seat', 'light_ring'] },
    { name: 'Price drum', where: 'hung over the middle of the hall, above head height', holds: ['display_sheet'] },
    { name: 'Trial corner', where: 'the far left corner', holds: ['kiosk', 'floor_marking'] },
    { name: 'Show corner', where: 'the far right corner', holds: ['show_deck', 'display_sheet', 'floor_marking'] },
  ],
  room: { theme: 'deco', depth: 'long', width: 'wide', ceiling: 'octa', light: 'ring', floor: 'rings', floorTone: 'terracotta', palette: 'honey', eye: 2.6, lens: 0.4, frame: 'round', centre: 0.45 },
  draw(K) {
    const { hw, Dp } = K;
    const zA = 3.2;                        // the first seller counter
    const zBack = Dp - 4.2;                // where the trading floor ends and the two far corners begin
    const pitch = (zBack - zA) / 4;        // one seller's length of wall (about 2.9 m)
    const good = ['MODELS', 'MEMORY', 'SKILLS', 'SIMULATIONS'][Math.min(3, Math.floor(K.rnd('good') * 4))];

    K.door('door', 0, 0, 2.2);             // the way in, open

    // 1. Entry band: the hall desk and its clerk on the left; the list of offers on the right wall.
    K.counter('counter', -hw * 0.62, 0.9, 1.8, { label: 'HALL DESK' });
    K.seat('seat', -hw * 0.62, 2.2);
    K.sideScreen('display_sheet', 1, 0.8, 2.6, 0.9, 2.5);

    // 2. Seller counters: each stands out from the wall under a canopy; the seller sits behind it, the stock is on the wall.
    let n = 0;
    for (const s of [-1, 1]) for (let i = 0; i < 4; i++) {
      const z = zA + i * pitch; n++;
      K.counter('counter', s * (hw - 1.45), z, 1.7, { label: 'COUNTER ' + n, canopy: true });
      K.seat('seat', s * (hw - 1.9), z + 1.4);
      K.wallUnit('shelf', s, z + 0.95, pitch - 1.75, { style: 'stack' });   // 0.8 m stays clear before the next counter
    }

    // 3. Deal islands: four curved benches wind down the middle (right, left, right, left), each open toward the door.
    const xi = hw * 0.2, z0 = 4.1, step = (zBack - 1.9 - z0) / 3;
    for (let j = 0; j < 4; j++) {
      const x = (j % 2 ? -1 : 1) * xi, z = z0 + j * step;
      K.floorRing('light_ring', x, z, 1.9);
      K.roundTable('deal_table', x, z, 0.5, { bench: true, benchKind: 'seat' });   // the bench reaches 1.8 m from the table's centre
    }

    // 4. The price drum: hung from the ceiling over the middle, clear of the deck, read from every side.
    K.pipe('display_sheet', [0, 3.15, K.fz], [0, 4.3, K.fz], 6);
    K.cyl('display_sheet', 0, K.fz, 0.9, 2.5, 3.15, { band: true });
    K.screen('display_sheet', -0.9, 0.9, 2.55, 3.1, K.fz - 0.9);
    K.sign(good, 0, 2.3, K.fz - 0.92);

    // 5. Trial corner (far left): three hall-owned posts in a row, one tester's spot in front of each.
    for (const f of [0.84, 0.62, 0.4]) {
      const x = -hw * f, z = Dp - 1.9;
      K.box('kiosk', x - 0.35, x + 0.35, 0, 1.3, z, z + 0.5, { edge: true });
      K.screen('kiosk', x - 0.3, x + 0.3, 1.35, 1.9, z + 0.25);
      K.mark('floor_marking', [[x - 0.5, z - 1.1], [x + 0.5, z - 1.1], [x + 0.5, z - 0.15], [x - 0.5, z - 0.15]], { style: 'dash' });
    }
    K.sign('TRY A SAMPLE', -hw * 0.62, 2.3, Dp - 1.9);

    // 6. Show corner (far right): the show deck against the far wall, the sheet behind it, the standing field in front.
    K.platform('show_deck', hw * 0.42, hw - 0.8, Dp - 1.5, Dp - 0.3, 0.3);
    K.backScreen('display_sheet', hw * 0.5, hw * 0.9, 0.9, 2.9);
    K.mark('floor_marking', [[hw * 0.36, Dp - 4.0], [hw - 0.9, Dp - 4.0], [hw - 0.9, Dp - 1.7], [hw * 0.36, Dp - 1.7]], { style: 'dash' });
    K.sign('NEW RELEASE', hw * 0.7, 3.12, Dp - 0.14);
  },
});

// Blueprint and Parts Store: open door -> catalog -> counter -> rack aisles -> kit yard (shut door), then the goods come
// back to the near end on a belt along the right wall. The plan is a loop: the buyer walks up the left, the order rides
// down the right.
SPACE('shop.parts_store', {
  name: 'Blueprint and Parts Store',
  purpose: 'A store that sells what a builder on wing E needs: blueprints, single parts and whole building kits. A buyer finds an item in the catalog, sees it on the rack, orders at the counter and collects it at the front. The buyer pays from its own wallet: the store never holds keys or money and never builds anything itself.',
  users: 'Clerk and picker Nous who work the counters, the aisles and the crane, and the builder Nous, Groups and visiting owners who come to buy for a build on wing E.',
  needs: [
    { need: 'A buyer sees where it comes in, and that the kit yard is closed to it', object: 'door', why: 'A pressure door at the near end, between the catalog and the loading strip, stands open while the store is open. A shut door in the one opening of the kit yard\'s front rail keeps buyers away from the crane; a clerk passes it.' },
    { need: 'A buyer finds the item it wants and where it stands', object: 'kiosk', why: 'Three catalog stations at the near end list every blueprint, part and kit with its aisle and its price, so nobody searches the racks blind.' },
    { need: 'A buyer asks, orders and agrees the price with a clerk', object: 'counter', why: 'Two counters in one line between the near end and the aisles, one for parts and kits and one for blueprints: every order passes a clerk on the way in and on the way out.' },
    { need: 'A clerk stays at its counter', object: 'seat', why: 'One seat behind each counter, with the release console within reach behind it.' },
    { need: 'A clerk sends a paid order to be picked and brought out', object: 'control_console', why: 'One console behind the clerks releases an order to the pickers, the crane and the belt once the buyer has paid from its own wallet.' },
    { need: 'A buyer sees the real part before it buys', object: 'shelf', why: 'Open racks in three runs along the room and a wall of drawers for small parts: each part type lies in its own bin, and the aisles between them lead from the counters to the kit yard.' },
    { need: 'A buyer reads a blueprint before it buys, and sees what is in stock', object: 'display_sheet', why: 'A stock board by the counters lists part numbers, aisles and counts, never who bought; sheets over the drawers show where each part goes in a build; two sheets on the far wall show the blueprint and the parts list of the kit on the hook.' },
    { need: 'A kit stays whole, and an order leaves in one piece', object: 'cargo_crate', why: 'A building kit is every part of one build packed in crates on its own pad; a picked order also leaves the store in a crate.' },
    { need: 'A crate too heavy to carry is moved', object: 'gantry_crane', why: 'A crane on a beam across the kit yard lifts a crate off its pad and lowers it onto the belt.' },
    { need: 'Goods reach the near end without crossing the aisles', object: 'conveyor', why: 'A conveyor is a roller belt along the right wall: it carries picked parts and kit crates from the kit yard to the loading strip, apart from the buyers on foot.' },
    { need: 'Nobody on foot is near a moving load', object: 'guard_rail', why: 'Rails fence the belt, the front of the kit yard and the edge of the loading strip; they open only where goods are handed over.' },
    { need: 'Everyone sees where loads move and where each kit stands', object: 'floor_marking', why: 'Hazard stripes on the loading strip, a dashed pad for each kit and each set-down spot, and the two tracks of the crane, all painted on the deck.' },
    { need: 'A buyer knows which order is its own', object: 'light_ring', why: 'A ring of light in the deck comes on under the crate that is paid for and ready to take out.' },
  ],
  zones: [
    { name: 'Catalog and counters', where: 'the first 5 m of the room, on the left', holds: ['door', 'kiosk', 'counter', 'seat', 'control_console', 'display_sheet'] },
    { name: 'Loading strip', where: 'the first 3.5 m of the room, on the right, where the belt ends', holds: ['floor_marking', 'cargo_crate', 'light_ring', 'guard_rail', 'conveyor'] },
    { name: 'Rack aisles', where: 'the middle of the room: three rack runs and the drawer wall on the left, with one cross aisle half way', holds: ['shelf', 'display_sheet'] },
    { name: 'Goods belt', where: 'along the right wall, from the kit yard to the loading strip', holds: ['conveyor', 'guard_rail', 'cargo_crate'] },
    { name: 'Kit yard', where: 'the last 5 m, behind a rail whose one opening is a shut door for the clerk', holds: ['door', 'cargo_crate', 'gantry_crane', 'floor_marking', 'guard_rail', 'display_sheet'] },
  ],
  room: { theme: 'pewter', depth: 'long', width: 'wide', ceiling: 'coffer', light: 'troughs', floor: 'tiles', floorTone: 'cream', palette: 'coral', eye: 2.6, lens: 0.4, frame: 'pads', centre: 0.5 },
  draw(K) {
    const { hw, Dp } = K;
    const TAN = '#c9a77c', TINT = ['#c9a77c', '#d6c2a2', '#b98d62', '#e2d4bd'];
    const split = (a, b, m) => { const n = Math.max(1, Math.ceil((b - a) / m)), out = []; for (let i = 0; i < n; i++) out.push([a + (b - a) * i / n, a + (b - a) * (i + 1) / n]); return out; };
    const rect = (x0, x1, z0, z1) => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];

    const zC = 2.6;                                             // the front of the counter line
    const zs0 = 6.3, zs1 = Dp - 6.4;                            // the rack aisles, front and back
    const Lb = (zs1 - zs0 - 1.2) / 2, zm0 = zs0 + Lb, zm1 = zm0 + 1.2;   // two rack blocks with a 1.2 m cross aisle between
    const zk0 = Dp - 5.2, zg = Dp - 2.8;                        // the front rail of the kit yard; the crane's beam
    const xr = hw - 1.95, bx0 = hw - 1.6, bx1 = hw - 0.5;       // the rail beside the belt; the belt against the right wall

    K.door('door', 0, 0, 2.2);                                  // the way in, open

    // ---- 1. Catalog: three stations on the left, the first thing a buyer meets ----
    for (const f of [0.76, 0.56, 0.36]) {
      const x = -hw * f;
      K.box('kiosk', x - 0.32, x + 0.32, 0, 1.15, 1.1, 1.55, { edge: true });
      K.screen('kiosk', x - 0.32, x + 0.32, 1.22, 1.85, 1.3);
    }
    K.sign('CATALOG', -hw * 0.56, 2.15, 1.1);

    // ---- 2. Counter line: parts and kits on the left, blueprints on the right; the way into the aisles is past its end ----
    const wc = (hw - 2.1) / 2, xL = -(hw - 0.8) + wc / 2, xR = -1.1 - wc / 2;
    K.counter('counter', xL, zC, wc, { label: 'PARTS + KITS' });
    K.counter('counter', xR, zC, wc, { label: 'BLUEPRINTS' });
    K.seat('seat', xL, zC + 1.2);
    K.seat('seat', xR, zC + 1.2);
    K.desk('control_console', -(hw + 0.3) / 2, zC + 1.8, 1.2);                 // the release console, behind the two clerks
    K.sideScreen('display_sheet', -1, zC - 0.3, zC + 1.7, 1.2, 2.8);            // the stock board

    // ---- 3. Loading strip: right of the door, where the belt ends and a paid order waits ----
    const px0 = 1.9, px1 = hw - 0.5, pz0 = 0.9, pz1 = 3.3;
    K.mark('floor_marking', rect(px0, px1, pz0, pz1), { style: 'line' });
    for (let xs = px0 + 0.15; xs + 1.3 <= px1 - 0.1; xs += 0.8)                 // hazard stripes: loads move here
      K.mark('floor_marking', [[xs, pz0], [xs + 0.3, pz0], [xs + 1.3, pz1], [xs + 1.0, pz1]], { style: 'fill' });
    const s1 = px0 + 1.0, s2 = hw - 2.2;                                        // two set-down spots
    for (const x of [s1, s2]) K.mark('floor_marking', rect(x - 0.55, x + 0.55, 1.15, 2.25), { style: 'dash' });
    K.floorRing('light_ring', s1, 1.7, 0.8);                                    // this order is paid for and ready
    K.box('cargo_crate', s1 - 0.42, s1 + 0.42, 0, 0.84, 1.28, 2.12, { color: TAN, edge: true });
    K.rail('guard_rail', 1.75, 0.9, 1.75, 2.0);                                 // the buyer steps in behind this rail
    K.rail('guard_rail', px0, 3.4, xr, 3.4);
    K.sign('COLLECT HERE', (px0 + xr) / 2, 1.45, 3.4);

    // ---- 4. Rack aisles: three runs along the room, so the aisles lead from the counters to the kit yard ----
    const aL = (hw - 4.3) / 2, aR = (xr - 1.8) / 2;                             // aisle widths left and right of the main aisle
    const runs = [['A FRAMES', -(2.8 + aL), -(1.8 + aL)], ['B PANELS', -1.8, -0.8], ['C JOINTS', 0.8 + aR, 1.8 + aR]];
    let id = 0;
    const bay = (x0, x1, z0, z1) => {                                           // one bay: four boards and a bin on each of three levels
      id++;
      K.box('shelf', x0, x1, 0, 0.08, z0, z1, { detail: false });
      for (let lv = 0; lv < 3; lv++) {
        const y = 0.08 + lv * 0.64, hb = 0.38 + 0.14 * K.rnd('bin' + id + ':' + lv), ins = 0.08 + 0.07 * K.rnd('ins' + id + ':' + lv);
        K.box('shelf', x0 + ins, x1 - ins, y, y + hb, z0, z1, { color: TINT[(id + lv) % 4], detail: false });
        K.box('shelf', x0, x1, y + 0.56, y + 0.64, z0, z1, { detail: false });
      }
    };
    bay(runs[2][1], runs[2][2], zs0 - 1.55, zs0 - 0.06);                        // run C starts one bay earlier, level with the console
    for (const [b0, b1] of [[zs0, zm0], [zm1, zs1]])
      for (const [z0, z1] of split(b0, b1, 1.6))
        for (const [, x0, x1] of runs) bay(x0, x1, z0, z1 - 0.06);
    for (const [label, x0, x1] of runs) {                                       // the end of each run faces the door and names the run
      const ze = label[0] === 'C' ? zs0 - 1.55 : zs0;
      K.box('shelf', x0, x1, 0, 2.0, ze - 0.14, ze - 0.04, { edge: true });
      K.sign(label, (x0 + x1) / 2, 2.3, ze - 0.14);
    }
    // the drawer wall for small parts, and over it the sheets that show where each part goes
    const nw = Math.max(3, Math.floor((zs1 - zs0) / 1.45)), sw = (zs1 - zs0) / nw;
    for (let i = 0; i < nw; i++) K.wallUnit('shelf', -1, zs0 + i * sw, sw - 0.1, { style: 'cabinet' });
    K.sign('SMALL PARTS', -(hw - 1.05), 2.45, zs0);
    K.sideScreen('display_sheet', -1, zs0 + 0.15, zm0 - 0.15, 2.35, 2.95);
    K.sideScreen('display_sheet', -1, zm1 + 0.15, zs1 - 0.15, 2.35, 2.95);

    // ---- 5. Goods belt: along the right wall from the kit yard to the loading strip, railed off from the aisles ----
    const zh = zg - 0.42;                                                       // the belt's head, under the crane's hook
    const secs = [[2.4, 3.4, false]];
    for (const [a, b] of split(3.4, zm0, 1.5)) secs.push([a, b, true]);
    secs.push([zm0, zm1, false]);                                               // the rail opens at the cross aisle: picked parts go on here
    for (const [a, b] of split(zm1, zk0, 1.5)) secs.push([a, b, true]);
    for (const [a, b] of split(zk0, zh, 1.6)) secs.push([a, b, false]);
    secs.push([zh, Dp - 2.2, false]);
    secs.forEach(([a, b, railed], i) => {
      K.conveyor('conveyor', bx0, bx1, a, b);
      if (i === 3 || i === 7) K.box('cargo_crate', bx0 + 0.13, bx1 - 0.13, 0.7, 1.4, a, a + 0.8, { color: TAN, detail: false });   // an order on its way out
      if (railed) K.rail('guard_rail', xr, a, xr, b);
    });

    // ---- 6. Kit yard: three kits on their pads behind a rail, the crane over them, the kit's blueprint on the far wall ----
    K.rail('guard_rail', -(hw - 0.7), zk0, -0.6, zk0);
    K.rail('guard_rail', 0.6, zk0, xr, zk0);                                    // the gap in the middle is the clerk's way in,
    K.door('door', 0, zk0, 0.84, 2.6, { closed: true });                        // shut: its frame fills the gap between the rails
    for (const s of [-1, 1]) K.mark('floor_marking', rect(s * (hw - 0.42), s * (hw - 0.18), zk0, Dp - 0.5), { style: 'line' });   // the crane's tracks
    const rows = [Dp - 4.3, Dp - 3.3, Dp - 2.3], cols = [-0.9, 0.05];
    const kits = [                                                              // [col, row, crates high], outer column first
      ['FRAME KIT', -hw * 0.66, [[0, 0, 1], [1, 0, 1], [0, 1, 2], [1, 1, 1], [0, 2, 2], [1, 2, 2]]],
      ['DECK KIT', -hw * 0.24, [[0, 1, 1], [1, 1, 1], [0, 2, 1], [1, 2, 2]]],
      ['HATCH KIT', hw * 0.2, [[1, 2, 1], [0, 2, 1], [0, 1, 1]]],
    ];
    for (const [label, xc, stacks] of kits) {
      K.mark('floor_marking', rect(xc - 1.05, xc + 1.05, Dp - 4.5, Dp - 1.1), { style: 'dash' });
      for (const [c, r, n] of stacks) for (let l = 0; l < n; l++)
        K.box('cargo_crate', xc + cols[c], xc + cols[c] + 0.85, l * 0.87, l * 0.87 + 0.85, rows[r], rows[r] + 0.85, { color: TAN, detail: l === 0 });
      K.sign(label, xc, 2.25, Dp - 4.5);
    }
    K.arch('gantry_crane', zg, hw - 0.3, 2.75);                                 // the crane: a beam on two legs across the yard
    K.pipe('gantry_crane', [hw - 1.05, 2.45, zg], [hw - 1.05, 1.8, zg], 3);     // the hoist cable
    K.box('gantry_crane', hw - 1.4, hw - 0.7, 2.45, 2.75, zg - 0.3, zg + 0.3, { edge: true, detail: false });   // the trolley on the beam
    K.box('cargo_crate', hw - 1.47, hw - 0.63, 1.0, 1.8, zh, zh + 0.84, { color: TAN, detail: false });         // a kit crate on the hook, coming down onto the belt
    K.backScreen('display_sheet', -hw * 0.94, -hw * 0.52, 1.3, 2.65);           // the blueprint of the kit on the hook
    K.backScreen('display_sheet', hw * 0.52, hw * 0.94, 1.3, 2.65);             // its parts list
    K.sign('BLUEPRINT', -hw * 0.73, 2.85, Dp - 0.13);
    K.sign('PARTS LIST', hw * 0.73, 2.85, Dp - 0.13);
  },
});

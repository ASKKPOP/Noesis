// Hab Fit-out Shop: see it fitted on the left, take it from the shelf on the right, send it out as a kit at the far end.
// The parts grow from the open door to the far wall (lights, panels, consoles, lockers, kits), and so do the bays and shelves.
SPACE('shop.fitout', {
  name: 'Hab Fit-out Shop',
  purpose: 'A shop that supplies what a Nous adds to its hab module: lights, wall panels, consoles, lockers and whole fit-out kits. A visitor sees each part fitted at true size, finds it on the shelf across the aisle and orders it. The shop sells parts; it does not build hab modules, and it never holds a buyer\'s keys or money.',
  users: 'Shopkeeper Nous who run the counter, the shelves and the crane; Nous who are fitting out a hab module, and the people who visit with them.',
  needs: [
    { need: 'A visitor is met, says which hab module it is fitting out, and places its order', object: 'counter', why: 'One counter at the near end is the first thing a visitor meets and the last on the way out. The buyer pays from its own wallet; the counter holds no money.' },
    { need: 'A visitor looks up a part and checks that it fits its module, without waiting for a shopkeeper', object: 'kiosk', why: 'Two catalogue stations at the near end show every part, its size and the module sizes it fits. They only show; they take no payment.' },
    { need: 'A visitor sees at once where it comes in, and that the whole shop is open to it', object: 'door', why: 'One pressure door at the near end, between the catalogue stations and the order counter, stands open while the shop is open. No part of the shop is shut behind a door.' },
    { need: 'Each class of part is shown on its own, fitted as it would be in a hab', object: 'partition', why: 'A solid partition closes the far side of each bay: it is a stretch of hab wall at true size with the parts fixed to it. The partitions grow longer and taller toward the far wall, as the parts do.' },
    { need: 'A visitor sees how much of a module a part takes up, and finds the way through the shop', object: 'floor_marking', why: 'A dashed outline on the deck of each bay is the footprint of one hab module at true size. A painted band is the aisle from the near end to the kit floor, and a dashed pad shows where a kit is packed.' },
    { need: 'A light is judged while it is lit', object: 'light', why: 'The first bay is a lamp wall: rows of lamps that are on, tube lamps along the hull side, and standing lamps that each throw a pool of light on the deck.' },
    { need: 'Wall panels are compared side by side', object: 'wall_panel', why: 'A wall panel is a flat plate that clips to a hab wall: a screen plate, a switch plate or a plain cover. The second bay shows them fixed to its partition and loose on two sample stands.' },
    { need: 'A console is tried before it is ordered', object: 'control_console', why: 'The third bay has a console bank on its partition and one console standing free, both switched on.' },
    { need: 'A locker is opened and measured', object: 'locker', why: 'A locker is a store unit with a closing front, made for a hab. The fourth bay shows a full-height run on its partition and a low one standing free.' },
    { need: 'The part seen in a bay is found in stock', object: 'shelf', why: 'Four shelf rows stand across the aisle, one opposite each bay and of the same class. Small parts are on low shelves at the near end; large parts are on tall shelves near the crane.' },
    { need: 'A visitor knows which bay and which row hold which class, and what is in stock', object: 'display_sheet', why: 'A glass sheet at the end of each partition and on each shelf row lists sizes and stock. A sheet by the counter shows prices, and one on the far wall lists kits by order number, never by buyer.' },
    { need: 'A whole fit-out goes out as one kit', object: 'cargo_crate', why: 'A kit is one crate that holds every part of an order. Crates are packed on the pad and stacked by the far wall until they are sent on to the buyer\'s hab.' },
    { need: 'A packed crate is too heavy to carry', object: 'gantry_crane', why: 'A crane on two frames over the kit floor lifts each crate from the pad to the stack.' },
  ],
  zones: [
    { name: 'Entry band', where: 'the first 2.4 m of the room: catalogue stations on the left, the order counter on the right', holds: ['door', 'kiosk', 'counter', 'display_sheet'] },
    { name: 'Fit-out bays', where: 'the left side, four bays one behind the other: lights, panels, consoles, lockers', holds: ['partition', 'floor_marking', 'light', 'wall_panel', 'control_console', 'locker', 'display_sheet'] },
    { name: 'Aisle', where: 'the middle of the room, from the near end to the kit floor', holds: ['floor_marking'] },
    { name: 'Shelf rows', where: 'the right side, four rows across, each opposite the bay of its class', holds: ['shelf', 'display_sheet'] },
    { name: 'Kit floor', where: 'the last 5 m, under the crane', holds: ['gantry_crane', 'cargo_crate', 'floor_marking', 'display_sheet'] },
  ],
  room: { theme: 'cupola', depth: 'long', width: 'wide', ceiling: 'octa', light: 'troughs', floor: 'tiles', floorTone: 'walnut', palette: 'honey', eye: 2.6, lens: 0.4, frame: 'octa', centre: 0.5 },
  draw(K) {
    const { hw, Dp } = K;
    const xa = 1.4;                         // half the width of the aisle
    const zs = 2.4, ze = Dp - 5.4;          // the bays and the shelf rows start and end here
    const p = (ze - zs) / 4;                // one bay's depth = one shelf row's pitch
    const LAMP = '#fff0d8', CRATE = '#c9a77c';
    const CLASS = ['LIGHTS', 'PANELS', 'CONSOLES', 'LOCKERS'];
    const FIN_L = [1.7, 2.2, 2.8, 3.4], FIN_H = [1.9, 2.1, 2.3, 2.5];   // each partition's length and height
    const ROW_H = [1.3, 1.6, 1.9, 2.2];                                   // each shelf row's height

    K.door('door', 0, 0, 2.2);             // the way in, open

    // ---- Entry band: two catalogue stations on the left, the order counter and the price sheet on the right ----
    for (const f of [0.66, 0.8]) {
      const x = -hw * f;
      K.box('kiosk', x - 0.3, x + 0.3, 0, 1.15, 1.2, 1.7, { edge: true });
      K.screen('kiosk', x - 0.32, x + 0.32, 1.25, 1.9, 1.45);
    }
    K.sign('CATALOGUE', -hw * 0.73, 2.15, 1.45);
    K.counter('counter', hw * 0.55, 0.9, 2.4, { label: 'ORDER HERE' });
    K.sideScreen('display_sheet', 1, 1.6, 3.4, 0.9, 2.5);

    // ---- Aisle: one painted band from the door to the kit floor ----
    K.mark('floor_marking', [[-0.5, 0.8], [0.5, 0.8], [0.5, Dp - 4.7], [-0.5, Dp - 4.7]], { style: 'line' });

    // ---- Four bays (left) and four shelf rows (right), class by class ----
    for (let i = 0; i < 4; i++) {
      const z0 = zs + i * p, z1 = z0 + p;
      const zf = z1 - 0.1;                  // the bay's partition (its far side)
      const xw = -hw + 0.05, xi = xw + FIN_L[i], h = FIN_H[i];

      // the bay: a module footprint on the deck, the partition, the class sheet at the partition's free end
      K.mark('floor_marking', [[-hw + 0.3, z0 + 0.3], [-xa - 0.2, z0 + 0.3], [-xa - 0.2, z1 - 0.3], [-hw + 0.3, z1 - 0.3]], { style: 'dash' });
      K.wall('partition', xw, xi, zf, h);
      K.screen('display_sheet', xi + 0.08, xi + 0.88, 0.9, 1.9, zf);
      K.sign(CLASS[i], xi + 0.48, 2.15, zf);

      if (i === 0) {
        // LIGHTS: a lamp wall on the partition, tube lamps on the hull side, three standing lamps with their pools
        for (let c = 0; c < 3; c++) for (const y of [0.35, 0.87, 1.39]) {
          const x = -hw + 0.25 + c * 0.5;
          K.box('light', x, x + 0.4, y, y + 0.4, zf - 0.1, zf, { color: LAMP, edge: true, detail: false });
        }
        for (const y of [1.0, 1.6, 2.2]) K.pipe('light', [-hw + 0.15, y, z0 + 0.4], [-hw + 0.15, y, z1 - 0.5], 4);
        for (const [x, dz] of [[-2.2, 0.9], [-3.3, 1.7], [-4.4, 1.0]]) {
          K.floorRing('light', x, z0 + dz, 0.5);
          K.cyl('light', x, z0 + dz, 0.07, 0, 1.7, { band: true });
          K.box('light', x - 0.2, x + 0.2, 1.7, 1.85, z0 + dz - 0.2, z0 + dz + 0.2, { color: LAMP, edge: true, detail: false });
        }
      } else if (i === 1) {
        // PANELS: two rows of plates fixed to the partition, and two stands of loose samples
        K.box('wall_panel', -hw + 0.2, -hw + 2.1, 0.15, 1.0, zf - 0.08, zf, { color: '#e9dcc6' });
        K.box('wall_panel', -hw + 0.2, -hw + 2.1, 1.1, 1.95, zf - 0.08, zf, { color: '#f3ead9', edge: true });
        K.box('wall_panel', -2.85, -1.75, 0, 1.1, z0 + 0.95, z0 + 1.25, { edge: true });
        K.box('wall_panel', -4.1, -3.1, 0, 1.1, z0 + 1.45, z0 + 1.75, { edge: true });
      } else if (i === 2) {
        // CONSOLES: a console bank on the partition with its monitors, and one console standing free
        K.box('control_console', -hw + 0.2, -hw + 2.65, 0, 0.95, zf - 0.6, zf, { edge: true });
        K.screen('control_console', -hw + 0.3, -hw + 2.55, 1.05, 1.95, zf - 0.25);
        K.desk('control_console', -2.3, z0 + 0.95, 1.1);
      } else {
        // LOCKERS: a full-height run on the partition, and a low locker standing free
        K.box('locker', -hw + 0.2, -hw + 3.25, 0, 2.2, zf - 0.55, zf, { color: '#e6d8c0' });
        K.box('locker', -2.85, -1.75, 0, 0.9, z0 + 0.95, z0 + 1.45, { edge: true });
      }

      // the shelf row of the same class, across the aisle; its back is on the partition's line
      const zr = z1 - 1.0, rh = ROW_H[i];
      K.rack('shelf', xa + 0.2, hw - 0.3, zr, rh);
      K.screen('display_sheet', xa + 0.3, xa + 1.6, rh + 0.1, rh + 0.65, zr + 0.3);
      K.sign(CLASS[i], xa + 0.95, rh + 0.9, zr + 0.3);
    }

    // ---- Kit floor: the crane on two frames, the packing pad, the crate being lifted, the stacks ----
    const half = 2.7, zg0 = Dp - 4.4, zg1 = Dp - 1.8, zb = Dp - 3.1;
    K.arch('gantry_crane', zg0, half, 2.7);
    K.arch('gantry_crane', zg1, half, 2.7);
    K.sign('KITS', 0, 2.85, zg0 - 0.14);
    for (const s of [-1, 1]) K.pipe('gantry_crane', [s * half, 2.85, zg0], [s * half, 2.85, zg1], 6);    // the runway beams
    K.box('gantry_crane', -half, half, 2.45, 2.68, zb - 0.12, zb + 0.12, { edge: true, detail: false });  // the bridge
    K.box('gantry_crane', -1.55, -1.05, 2.15, 2.45, zb - 0.2, zb + 0.2, { detail: false });               // the hoist
    K.pipe('gantry_crane', [-1.3, 2.15, zb], [-1.3, 1.3, zb], 2);                                          // its cable
    K.mark('floor_marking', [[-2.3, zb - 0.9], [-0.3, zb - 0.9], [-0.3, zb + 0.9], [-2.3, zb + 0.9]], { style: 'dash' });
    K.box('cargo_crate', -1.9, -0.7, 0.5, 1.3, zb - 0.5, zb + 0.5, { color: CRATE });                      // a packed kit, lifted off the pad
    for (const y of [0, 0.8]) K.box('cargo_crate', 0.7, 1.9, y, y + 0.8, zb - 0.9, zb + 0.1, { color: CRATE });   // set down, two high
    K.box('cargo_crate', 0.7, 1.9, 0, 0.8, zb + 0.25, zb + 1.2, { color: CRATE });
    // kits that wait to be sent on: three high along the far wall, right of the hull-camera screen
    for (let x = 3.2, k = 0; x + 1.0 <= hw - 0.4; x += 1.05, k++) for (let t = 0; t < (k === 1 ? 2 : 3); t++) K.box('cargo_crate', x, x + 1.0, t * 0.8, t * 0.8 + 0.8, Dp - 1.3, Dp - 0.3, { color: CRATE });
    // a sample kit by the left wall, behind the locker bay: one closed crate and one open tray
    K.box('cargo_crate', -hw + 0.6, -hw + 1.8, 0, 0.8, Dp - 2.7, Dp - 1.7, { color: CRATE });
    K.box('cargo_crate', -hw + 2.0, -hw + 3.0, 0, 0.45, Dp - 2.7, Dp - 1.7, { color: CRATE, detail: false });
    // the kit order sheet on the far wall, left of the hull-camera screen
    K.backScreen('display_sheet', -hw * 0.88, -hw * 0.36, 1.3, 2.9);
    K.sign('KIT ORDERS', -hw * 0.62, 3.08, Dp - 0.14);
  },
});

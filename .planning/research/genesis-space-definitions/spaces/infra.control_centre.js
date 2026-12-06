// Life Support Watch: a public gallery that faces one live wall. The whole room is bent toward that wall.
// Open door -> watch desk -> curved public seats -> rail (its keepers' end is a shut door, on the right) -> four keepers'
// consoles -> the live wall (AIR, WATER, HEAT, POWER).
// The machines the wall reports on stand along both side walls, and a cable tray carries their readings to the wall.
SPACE('infra.control_centre', {
  name: 'Life Support Watch',
  purpose: 'The public watch room of the infrastructure wing, at the landing of spoke F-s2. Anyone may walk in, sit down and see the station\'s air, water, heat and power as they are right now. Watch-keepers answer questions here. A display shows live readings or stays dark. This room only watches: it switches nothing.',
  users: 'Watch-keeper Nous who keep the four consoles and the watch desk; any Nous or visiting person who arrives by the spoke and wants to see how the station is doing.',
  needs: [
    { need: 'A visitor from the spoke is met and told what the wall shows', object: 'reception_desk', why: 'One watch desk at the near end meets every visitor first, so nobody has to walk up to a keeper at work to ask.' },
    { need: 'A visitor sees where it comes in, and that the watch floor beyond the rail is for keepers only', object: 'door', why: 'An open pressure door in the middle of the near end, where the spoke comes in; a shut door at the right end of the rail, where the keepers go through to the watch floor.' },
    { need: 'Anyone may sit and watch for as long as they like, and a keeper stays at its place for a whole watch', object: 'seat', why: 'Two curved rows of public seats that all face the wall, one seat at each console, and one at the watch desk.' },
    { need: 'Air, water, heat and power are each shown live, where every seat can read them', object: 'display_sheet', why: 'The far wall is four tall sheets, one for each system, and they cover the hull-camera screen on purpose. A small sheet at the near end shows the last day, so a visitor can tell if today is usual. A sheet with no live reading stays dark.' },
    { need: 'One keeper follows each system and can answer for it', object: 'control_console', why: 'Four consoles in a bent line, each in front of its own sheet. A console reads and reports; it has no switch for the station.' },
    { need: 'The public comes close enough to ask, and no closer', object: 'guard_rail', why: 'A curved rail between the seats and the consoles, from wall to wall. At its right end it holds the shut door where the keepers go in.' },
    { need: 'A visitor sees the kind of machine that the air and water numbers come from', object: 'life_support_unit', why: 'Three working air and water units stand along the left wall, on the side of the AIR and WATER sheets.' },
    { need: 'A visitor sees the kind of machine that the heat number comes from', object: 'fan_housing', why: 'One working heat fan in its housing stands on the right wall, on the side of the HEAT sheet.' },
    { need: 'A visitor sees where the power number comes from', object: 'battery_bank', why: 'Two battery banks stand on the right wall, on the side of the POWER sheet.' },
    { need: 'The wall is worked out here from live readings, never from stored or made-up numbers', object: 'server_rack', why: 'A low row of racks stands under each sheet and turns the readings into that sheet\'s picture, in plain view.' },
    { need: 'Each reading travels from its machine to the wall', object: 'pipe_run', why: 'A cable tray rises from every unit, runs along the side wall and across the top of the far wall, so the path of a number can be followed by eye.' },
    { need: 'A visitor can tell which keeper watches which sheet, and where to stand', object: 'floor_marking', why: 'A painted line runs on the deck from each console to its sheet. Paint also shows where to stand at the watch desk and marks the deck before the keepers\' door.' },
    { need: 'Every seat reads the whole wall', object: 'room', why: 'A short, wide and dark room with a high ceiling: the wall is near and as large as it can be, and only the sheets are bright.' },
  ],
  zones: [
    { name: 'Welcome band', where: 'the first 2 m of the room: the open door in the middle, the desk on the left and the last-day sheet on the right', holds: ['door', 'reception_desk', 'seat', 'display_sheet', 'floor_marking'] },
    { name: 'Public gallery', where: 'two curved rows across the front half, with a centre aisle and a walkway along each side wall, closed by the rail and its shut door', holds: ['seat', 'guard_rail', 'door'] },
    { name: 'Watch floor', where: 'beyond the rail, in the middle of the far half', holds: ['control_console', 'seat', 'floor_marking'] },
    { name: 'Machine walls', where: 'both side walls beside the watch floor', holds: ['life_support_unit', 'fan_housing', 'battery_bank', 'pipe_run'] },
    { name: 'Live wall', where: 'the whole far wall', holds: ['display_sheet', 'server_rack', 'pipe_run'] },
  ],
  room: { theme: 'champagne', depth: 'short', width: 'wide', ceiling: 'coffer', light: 'troughs', floor: 'lanes', floorTone: 'walnut', palette: 'deepblue', eye: 2.6, lens: 0.34, frame: 'round', centre: 0.6 },
  draw(K) {
    const { hw, Dp } = K;
    // Everything is bent round one point: the middle of the live wall. arcZ gives the depth of a curve of radius r at x.
    const arcZ = (r, x) => Dp - Math.sqrt(r * r - x * x);
    const r1 = Dp - 2.6, r2 = Dp - 3.75, r3 = Dp - 4.8, r4 = Dp - 6.45;   // seat row 1, seat row 2, the rail, the consoles
    // a seat that faces the wall (its back is toward the door)
    const seat = (x, z) => {
      K.box('seat', x - 0.28, x + 0.28, 0, 0.42, z - 0.28, z + 0.28, { color: '#d9c7a6', detail: false });
      K.box('seat', x - 0.28, x + 0.28, 0.42, 0.85, z - 0.3, z - 0.16, { color: '#d9c7a6', detail: false });
    };

    // ---- Welcome band: the open way in, the watch desk on the left, the last-day sheet on the right ----
    K.door('door', 0, 0, 2.0);                                              // the way in from the spoke, open
    const dx = -hw * 0.62, hx = hw * 0.62;
    K.mark('floor_marking', [[dx - 1.1, 0.15], [dx + 1.1, 0.15], [dx + 1.1, 0.7], [dx - 1.1, 0.7]], { style: 'dash' });   // where a visitor stands
    K.counter('reception_desk', dx, 0.8, 2.0, { label: 'WATCH DESK', canopy: false });
    K.seat('seat', dx, 1.95);                                                // the keeper at the desk faces the door
    K.screen('display_sheet', hx - 0.9, hx + 0.9, 0.9, 2.1, 1.1);            // the last day of each reading
    K.sign('LAST 24 H', hx, 2.3, 1.1);

    // ---- Public gallery: two curved rows, a 1.4 m centre aisle, a walkway along each side wall ----
    for (const r of [r1, r2]) for (const x of [1.0, 1.85, 2.7, 3.55, 4.4]) for (const s of [-1, 1]) seat(s * x, arcZ(r, x));

    // ---- The rail: curved, wall to wall; its straight right end is the keepers' shut door ----
    const xe = hw - 2.0, zr = arcZ(r3, xe), N = 10;
    const rp = i => { const x = -xe + 2 * xe * i / N; return [x, arcZ(r3, x)]; };
    for (let i = 0; i < N; i++) { const a = rp(i), b = rp(i + 1); K.rail('guard_rail', a[0], a[1], b[0], b[1]); }
    K.rail('guard_rail', -xe, zr, -(hw - 0.15), zr);                                                     // the left end reaches the side wall
    K.door('door', (xe + hw - 0.3) / 2, zr, hw - 0.3 - xe, 2.2, { closed: true });                       // the right end: the keepers' door, shut
    K.mark('floor_marking', [[xe, zr - 0.5], [hw - 0.3, zr - 0.5], [hw - 0.3, zr - 0.1], [xe, zr - 0.1]], { style: 'fill' });   // the deck before it
    K.sign('WATCH ONLY', (xe + hw - 0.3) / 2, 2.8, zr - 0.1);                                      // over the door

    // ---- Watch floor and live wall: one console, one painted line, one rack row and one sheet for each system ----
    const yTop = K.yv - 0.55, half = hw * 0.22;
    for (const [name, pf, cf] of [['AIR', -0.72, -0.5], ['WATER', -0.24, -0.18], ['HEAT', 0.24, 0.18], ['POWER', 0.72, 0.5]]) {
      const px = pf * hw, cx = cf * hw, cz = arcZ(r4, cx);
      K.desk('control_console', cx, cz, 1.4);
      seat(cx, cz - 0.55);
      K.mark('floor_marking', [[cx - 0.08, cz + 0.9], [cx + 0.08, cz + 0.9], [px + 0.08, Dp - 1.1], [px - 0.08, Dp - 1.1]], { style: 'fill' });   // this console watches that sheet
      K.rack('server_rack', px - half, px + half, Dp - 0.95, 0.7, { depth: 0.55 });
      K.backScreen('display_sheet', px - half, px + half, 0.95, yTop);
      K.sign(name, px, K.yv - 0.28, Dp - 0.15);
    }

    // ---- Machine walls: air and water on the left, heat and power on the right; a cable tray takes each reading to the wall ----
    const zs = zr + 0.5, step = (Dp - 1.3 - zs) / 3, len = step - 0.2, yTray = 2.75, yWall = K.yv - 0.05;
    const units = { '-1': [['life_support_unit', 'lsu'], ['life_support_unit', 'lsu'], ['life_support_unit', 'lsu']],
                    '1': [['fan_housing', 'turbine'], ['battery_bank', 'battery'], ['battery_bank', 'battery']] };
    for (const s of [-1, 1]) {
      const xt = s * (hw - 1.0);
      units[s].forEach(([kind, style], i) => {
        const z = zs + i * step;
        K.wallUnit(kind, s, z, len, { style });
        K.pipe('pipe_run', [xt, 2.2, z + len / 2], [xt, yTray, z + len / 2], 4);          // up from the unit
      });
      K.pipe('pipe_run', [xt, yTray, zs + len / 2], [xt, yTray, Dp - 0.3]);                // along the side wall
      K.pipe('pipe_run', [xt, yTray, Dp - 0.3], [xt, yWall, Dp - 0.3]);                    // up the corner
    }
    K.pipe('pipe_run', [-(hw - 1.0), yWall, Dp - 0.3], [hw - 1.0, yWall, Dp - 0.3]);       // across the top of the live wall
  },
});

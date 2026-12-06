// Assembly Line: one straight line down the middle of the hall, from raw stock at the open door to packed goods at the far wall.
// The plan is the piece's path: ordered at the counter -> stock lowered onto the line head -> pressed -> joined -> fitted
// -> gauged -> lifted off and packed. Makers walk outside the rails on both sides; the crane carries loads over everything.
SPACE('mfg.assembly_line', {
  name: 'Assembly Line',
  purpose: 'A one-way line hall that turns raw stock into finished station assemblies, such as frames and housings. Stock goes in at the near end, is pressed, then joined and fitted by arms in a fixed order, checked at a gauge, and leaves packed at the far end. It makes parts to order; it never holds a buyer\'s keys or money.',
  users: 'A line keeper and maker Nous who run the line and set up its arms; the Nous and Groups (and their human owners) who order assemblies at the front counter and watch their order go down the line from there.',
  needs: [
    { need: 'A buyer orders a batch of assemblies and is told when it will ship', object: 'reception_desk', why: 'One counter on the left at the near end takes every order, so no visitor walks onto the line. The buyer pays from its own wallet; the counter holds no money.' },
    { need: 'A Nous sees at once where it comes in, beside the order counter', object: 'door', why: 'One pressure door at the near end, between the counter and the stock pad, stands open. Nothing in the hall is private, so no door is shut.' },
    { need: 'Anyone at the front sees which step each order has reached, and a maker sees why a piece failed', object: 'display_sheet', why: 'A board on the wall behind the counter lists order numbers and their step, never whose order it is. A readout at the gauge shows each check, and a board at the far end lists what is packed.' },
    { need: 'One keeper sees the whole line at once and can stop it', object: 'control_console', why: 'The console stands at the head of the line and faces down it, so every station is in the keeper\'s view from one place.' },
    { need: 'Raw stock arrives and finished assemblies leave, one order to a crate', object: 'cargo_crate', why: 'Closed crates stand on the stock pad right at the near end and on the ship pad at the far end.' },
    { need: 'Stock, press dies, arm tool heads, housing panels and finished frames are kept in order beside the step that uses them', object: 'storage_rack', why: 'Each rack stands on the wall next to its own station, so nothing is carried up or down the hall to reach it.' },
    { need: 'Heavy stock and finished frames move without crossing a walkway', object: 'gantry_crane', why: 'Columns along both walls carry a runway the length of the hall; one bridge lowers stock onto the line head and one lifts finished work over the far rail to the frame rack or the ship pad.' },
    { need: 'Every piece goes through the same steps in the same order, one way only', object: 'conveyor', why: 'A roller line runs straight down the middle of the hall from the stock end to the ship end; it is the spine every station stands on.' },
    { need: 'Raw stock is pressed into frame members of the right shape', object: 'fabricator', why: 'One press straddles the line at the first station, so the stock passes under its ram without leaving the line.' },
    { need: 'Members are joined into a frame, and a housing is fitted onto the frame', object: 'robot_arm', why: 'A pair of arms faces each other across the line at the joining station and another pair at the fitting station, one on each side of the piece.' },
    { need: 'Nobody walks into a moving arm or press, and makers can still reach each station', object: 'guard_rail', why: 'A rail runs along both sides of the working stretch, with a 1.2 m opening between stations and a cross rail at each end.' },
    { need: 'Every assembly is measured against its design before it may ship', object: 'gauge_frame', why: 'A gauge frame is a lit frame across the line that scans each piece as it passes under; nothing reaches the ship end without going through it.' },
    { need: 'A maker sets up an arm\'s tool head, and fixes by hand a piece the gauge turns back', object: 'workbench', why: 'A tool bench by the joining station on the left, and a rework bench beside the gauge on the right, both outside the rails.' },
  ],
  zones: [
    { name: 'In-end', where: 'the first 3 m of the room: the order counter and its board on the left, the keeper\'s console at the line head, the stock pad on the right', holds: ['door', 'reception_desk', 'display_sheet', 'control_console', 'cargo_crate', 'gantry_crane'] },
    { name: 'The line', where: 'down the middle of the hall, from the line head to the far rail', holds: ['conveyor', 'fabricator', 'robot_arm', 'gauge_frame', 'display_sheet', 'guard_rail'] },
    { name: 'Side walks', where: 'both sides, between the rails and the walls: racks and benches beside the station they serve', holds: ['storage_rack', 'workbench', 'gantry_crane'] },
    { name: 'Ship end', where: 'the last 2.8 m before the far wall: the frame rack on the left, the ship pad on the right', holds: ['storage_rack', 'cargo_crate', 'display_sheet', 'gantry_crane'] },
  ],
  room: { theme: 'pewter', depth: 'long', width: 'wide', ceiling: 'coffer', light: 'troughs', floor: 'lanes', floorTone: 'cream', palette: 'honey', eye: 2.6, lens: 0.47, frame: 'octa', centre: 0.5 },
  draw(K) {
    const { hw, Dp } = K, CRATE = '#c9a77c';
    const xc = 0.6, xa = 1.55, xr = 2.7, xw = hw - 0.35;   // half widths: the conveyor, the arms' bases, the rails, the crane runway
    const zHead = 1.4, zEnd = Dp - 3.0;                      // the line runs from its head (by the keeper) to its end (by the ship pad)
    const zP = 4.3, zJ = Dp * 0.42, zF = Dp * 0.6, zG = Dp - 5.0;   // press, joining, fitting, gauge
    const g1 = (zP + 1.0 + zJ) / 2, g2 = (zJ + zF) / 2, g3 = (zF + zG) / 2;   // the gates in the rails, between stations
    const zRail0 = 3.4;

    // ---- 1. In-end: the way in (open), order counter and board (left), the keeper at the line head, stock pad (right) ----
    K.door('door', 0, 0, 2.0);
    K.counter('reception_desk', -(hw - 2.0), 0.9, 2.0, { label: 'ORDERS' });
    K.sideScreen('display_sheet', -1, 1.1, 2.9, 1.0, 2.7);                // order numbers and their step, never a name
    K.desk('control_console', -2.3, 2.0, 1.6);                           // faces down the line
    K.sign('KEEPER', -2.3, 1.55, 2.0);
    for (let x = 1.8, i = 0; x + 1.0 < hw - 0.7; x += 1.25, i++) {
      K.box('cargo_crate', x, x + 1.0, 0, 0.9, 1.0, 2.0, { color: CRATE });
      if (i === 1) K.box('cargo_crate', x + 0.1, x + 0.9, 0.9, 1.6, 1.1, 1.9, { color: CRATE });
    }
    K.sign('STOCK IN', hw * 0.5, 1.9, 1.0);
    K.wallUnit('storage_rack', 1, 2.7, 2.4, { style: 'rack' });          // bar and sheet, next to the line head

    // ---- 2. The line: one roller conveyor down the middle ----
    K.conveyor('conveyor', -xc, xc, zHead, zEnd);
    K.sign('LINE IN', 0, 1.0, zHead);

    // ---- 3. The crane: columns along both walls, a runway the length of the hall, two bridges with hoists ----
    for (const s of [-1, 1]) {
      for (const z of [0.7, g1 - 0.15, g3 - 0.15, Dp - 1.0]) K.box('gantry_crane', s * (hw - 0.5), s * (hw - 0.2), 0, 3.75, z, z + 0.3, { detail: false });
      K.pipe('gantry_crane', [s * xw, 3.75, 0.7], [s * xw, 3.75, Dp - 0.7], 7);
    }
    const bridge = (z, xh, yLoad) => {
      K.pipe('gantry_crane', [-xw, 3.75, z], [xw, 3.75, z], 9);
      K.box('gantry_crane', xh - 0.3, xh + 0.3, 3.35, 3.7, z - 0.3, z + 0.3, { edge: true });
      K.pipe('gantry_crane', [xh, 3.35, z], [xh, yLoad, z], 2);
      K.box('cargo_crate', xh - 0.45, xh + 0.45, yLoad - 0.6, yLoad, z - 0.45, z + 0.45, { color: CRATE });
    };
    bridge(2.4, 0, 2.3);                                                 // lowers a stock crate onto the line head
    bridge(Dp - 2.0, 2.2, 2.4);                                          // carries a packed order over the far rail to the ship pad

    // ---- 4. Rails: both sides of the working stretch, gates between stations, a cross rail at each end ----
    const cuts = [zRail0, g1 - 0.6, g1 + 0.6, g2 - 0.6, g2 + 0.6, g3 - 0.6, g3 + 0.6, zEnd + 0.2];
    for (const s of [-1, 1]) {
      for (let i = 0; i < cuts.length; i += 2) K.rail('guard_rail', s * xr, cuts[i], s * xr, cuts[i + 1]);
      K.rail('guard_rail', s * (xc + 0.3), zRail0, s * xr, zRail0);     // the line passes through the gap
    }
    K.rail('guard_rail', -xr, zEnd + 0.2, xr, zEnd + 0.2);               // the line ends here; the crane lifts over

    // ---- 5. Press: straddles the line; its dies in a cabinet on the left wall ----
    for (const s of [-1, 1]) K.box('fabricator', s * 1.0, s * 1.35, 0, 2.6, zP, zP + 1.0);   // the two side frames
    K.box('fabricator', -1.35, 1.35, 2.6, 3.1, zP, zP + 1.0, { edge: true });                // the crown
    K.box('fabricator', -0.45, 0.45, 1.5, 2.6, zP + 0.2, zP + 0.8);                         // the ram, over the line
    K.sign('PRESS', 0, 3.25, zP);
    K.wallUnit('storage_rack', -1, zP - 0.3, 1.6, { style: 'cabinet', tall: true });
    K.sign('DIES', -(hw - 1.05), 2.5, zP - 0.3);

    // ---- 6. Joining: two arms face each other across the line; tool bench and tool heads on the left ----
    for (const s of [-1, 1]) K.arm('robot_arm', s * xa, zJ, s);
    K.sign('JOIN', 0, 2.6, zJ - 0.4);
    K.table('workbench', -(hw - 1.2), zJ - 0.7, 1.2, 1.4);
    K.wallUnit('storage_rack', -1, zJ + 0.9, 1.2, { style: 'cabinet' });
    K.sign('TOOL HEADS', -(hw - 1.05), 2.45, zJ + 0.9);
    K.wallUnit('storage_rack', 1, zJ - 1.0, 2.0, { style: 'stack' });     // joining stock: pins, plates, bonding wire
    K.sign('JOIN STOCK', hw - 1.05, 2.45, zJ - 1.0);

    // ---- 7. Fitting: two arms fit a housing onto the frame; housing panels on both walls ----
    for (const s of [-1, 1]) K.arm('robot_arm', s * xa, zF, s);
    K.sign('FIT', 0, 2.6, zF - 0.4);
    for (const s of [-1, 1]) K.wallUnit('storage_rack', s, zF - 1.2, 2.4, { style: 'rack', tall: true });
    K.sign('HOUSINGS', hw - 1.05, 3.4, zF - 1.2);

    // ---- 8. Gauge: a lit portal over the line, its readout on the right; rework bench beside it ----
    K.arch('gauge_frame', zG, 1.1, 2.3);
    K.sign('GAUGE', 0, 2.75, zG - 0.05);
    K.screen('display_sheet', 1.4, 2.4, 1.15, 1.95, zG);
    K.table('workbench', hw - 1.4, zG - 0.4, 1.6, 1.2);
    K.sign('REWORK', hw - 1.4, 1.3, zG - 0.4);

    // ---- 9. Ship end: finished frames on edge (left), crates on the ship pad (right), the packed list on the right wall ----
    // Both stay outside x = +-3.3, so the hull-camera screen on the far wall is left in view.
    K.rack('storage_rack', -(hw - 0.6), -3.3, Dp - 1.4, 2.0, { depth: 0.8 });
    K.sign('FRAMES', -(hw * 0.5 + 1.1), 2.3, Dp - 1.4);
    for (const y of [0, 0.9]) K.box('cargo_crate', 3.3, 4.4, y, y + 0.9, Dp - 1.7, Dp - 0.7, { color: CRATE });
    K.box('cargo_crate', 4.6, 5.7, 0, 0.9, Dp - 1.7, Dp - 0.7, { color: CRATE });
    K.box('cargo_crate', hw - 2.3, hw - 1.2, 0, 0.9, Dp - 2.9, Dp - 2.0, { color: CRATE });
    K.sideScreen('display_sheet', 1, Dp - 2.7, Dp - 1.4, 1.2, 2.8);
    K.sign('SHIP OUT', hw * 0.55, 3.1, Dp - 0.14);
  },
});

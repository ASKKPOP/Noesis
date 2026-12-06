// Electronics and Pack Lab: one room split down its length by the aisle, entered by an open door at the near end. Left of
// the aisle, a sealed glass clean room, shut by a door in its front glass, where boards are printed, placed, baked and
// inspected and wiring is made; right of it, a railed hot-work bay where cells are sorted, welded and closed into packs,
// entered by one shut door past the fire kit. Both sides end at the test racks before the far wall.
SPACE('mfg.electronics_pack', {
  name: 'Electronics and Pack Lab',
  purpose: 'A lab that makes the station\'s electronics to order: circuit boards, wiring and small battery packs. Boards and wiring are made in a sealed clean room; packs are welded in a fenced hot-work bay; everything is tested at the back before it goes out. It never builds battery banks and never holds keys or money.',
  users: 'A clerk Nous at the order counter, maker Nous at the board line, the benches and the weld, and a test watcher Nous; the Nous and Groups (and their human owners) who order a board, a harness or a pack. A visitor is met at the counter and does not go in.',
  needs: [
    { need: 'A visitor orders a board, a harness or a pack, and later collects it', object: 'reception_desk', why: 'One counter at the near end takes every order and hands every piece over, so no visitor walks into the clean room or the hot-work bay.' },
    { need: 'A Nous sees where it comes in, and that the clean room and the hot-work bay are closed to visitors', object: 'door', why: 'A pressure door at the near end, beside the order counter, stands open. A shut door in the clean room\'s front glass beside the aisle, and a shut door in the hot-work bay\'s front rail past the fire kit, close the two work sides.' },
    { need: 'Parts wait sorted until they are used, and tested pieces wait until they are collected', object: 'storage_rack', why: 'Component reels stand at the head of the board line, cells stay in a closed cabinet inside the hot-work bay, and tested pieces wait on a shelf across from the counter.' },
    { need: 'Dust and stray charge never reach a bare board', object: 'clean_enclosure', why: 'A clean enclosure is a glass room inside the lab, closed by one shut door in its front glass beside the aisle: boards and wiring are made only inside it.' },
    { need: 'Clean air falls on the boards, and weld fumes are drawn away before they spread', object: 'fan_housing', why: 'Filter fan units sit on top of the clean room\'s glass, and a hood over the weld bench pulls fumes into a duct.' },
    { need: 'A board is made the same way every time: paste printed, parts placed, solder baked, joints checked', object: 'fabricator', why: 'One board line along the clean room\'s wall: a printer, a placer, a long oven and an inspector, joined by a track.' },
    { need: 'Wiring is laid out and tied, a board is reworked by hand, cells are matched, welded and closed into a pack', object: 'workbench', why: 'Two harness benches and a rework bench in the clean room; a sort bench, the weld bench and the pack bench in the hot-work bay.' },
    { need: 'Cells are joined by welds that are all the same', object: 'robot_arm', why: 'One arm beside the weld bench makes every spot weld, so no maker stands over a live cell.' },
    { need: 'Nobody wanders into hot work, and every pack goes in and out one way', object: 'guard_rail', why: 'A rail closes the whole hot-work bay along the aisle and across its front, with one shut door in it.' },
    { need: 'Everyone sees where hot work is done', object: 'floor_marking', why: 'A dashed hazard line on the deck outlines the hot-work bay, a filled patch marks the weld area, and a lane marks the aisle.' },
    { need: 'A pack that heats or burns is put out at once', object: 'fire_kit', why: 'A fire kit is the suppression cabinet by the hot-work door and the quench tanks by the weld bench and the test racks, where a hot pack is dropped in.' },
    { need: 'Every board is burned in and every pack charged and drained before it leaves', object: 'test_rack', why: 'A test rack holds pieces on live channels for hours: boards on the left, packs on the right inside the rail.' },
    { need: 'One watcher follows every channel and can cut any one at once', object: 'control_console', why: 'One console at the far end, between the rack rows, in reach of both sides.' },
  ],
  zones: [
    { name: 'Order front', where: 'the first 3 m of the room: the counter on the left, the collection shelf and the fire kit on the right', holds: ['door', 'reception_desk', 'storage_rack', 'fire_kit'] },
    { name: 'Aisle', where: 'a painted lane down the middle, from the near end to the test racks', holds: ['floor_marking'] },
    { name: 'Clean bench room', where: 'the left side behind glass: the board line along the wall, harness and rework benches on the aisle side', holds: ['clean_enclosure', 'door', 'fan_housing', 'storage_rack', 'fabricator', 'workbench'] },
    { name: 'Hot-work bay', where: 'the right side behind the rail, front to back: cell store and sort bench, weld bench and arm, pack bench', holds: ['guard_rail', 'door', 'floor_marking', 'storage_rack', 'workbench', 'robot_arm', 'fan_housing', 'fire_kit'] },
    { name: 'Test end', where: 'the last 6 m: burn-in racks on the left, pack racks on the right inside the rail, the console between them', holds: ['test_rack', 'control_console', 'fire_kit'] },
  ],
  room: { theme: 'lab', depth: 'long', width: 'wide', ceiling: 'octa', light: 'troughs', floor: 'lanes', floorTone: 'cream', palette: 'azure', eye: 2.6, lens: 0.4, frame: 'octa', centre: 0.5 },
  draw(K) {
    const { hw, Dp } = K, REEL = '#8a7a9a', HAZ = '#c96442';
    const zF = 3.0;              // the front of both work sides: the clean room's front glass and the hot-work bay's front rail
    const zE = Dp - 6.0;         // the back of the clean room; the test end lies behind it
    const xg = -1.1, xr = 1.4;   // the clean room's aisle glass and the hot-work rail
    const xl0 = -hw + 0.4, xl1 = -hw + 1.6, xlc = (xl0 + xl1) / 2;   // the board line along the left wall

    // ---- 1. Order front: the way in stands open ----
    K.door('door', 0, 0, 2.0);
    K.counter('reception_desk', -hw * 0.55, 0.9, 2.0, { label: 'ORDERS' });
    K.rack('storage_rack', 2.6, hw - 0.4, 0.9, 1.8, { depth: 0.6 });          // tested pieces waiting to be collected
    K.sign('COLLECT', (2.6 + hw - 0.4) / 2, 2.0, 0.9);
    K.box('fire_kit', 1.5, 2.3, 0, 1.9, 2.2, 2.8, { color: HAZ, edge: true });  // suppression cabinet, at the hot-work door
    K.sign('FIRE KIT', 1.9, 2.1, 2.2);

    // ---- 2. The aisle ----
    K.mark('floor_marking', [[-0.9, 0.7], [0.9, 0.7], [0.9, zE + 0.6], [-0.9, zE + 0.6]], { style: 'line' });

    // ---- 3. Clean bench room (left): glass on three sides, a shut door in its front glass beside the aisle ----
    K.glass('clean_enclosure', -hw, zF, -2.9, zF, 2.5);
    K.door('door', -2.0, zF, 1.8, 2.6, { closed: true });                  // x -2.9 to -1.1: the makers' way in
    K.glass('clean_enclosure', xg, zF, xg, zE, 2.5);
    K.glass('clean_enclosure', -hw, zE, xg, zE, 2.5);
    K.sign('CLEAN BENCH', (xg - hw) / 2, 2.2, zF);
    const fu = (zE - zF - 0.6) / 3;                                         // three filter fan units on top of the glass
    for (let i = 0; i < 3; i++) K.box('fan_housing', -hw + 0.3, xg - 0.2, 2.5, 2.75, zF + 0.3 + i * fu, zF + 0.1 + (i + 1) * fu, { edge: true });

    // Component reels at the head of the line.
    K.rack('storage_rack', xl0, xl0 + 2.2, zF + 0.3, 2.0, { depth: 0.6, color: REEL });
    K.sign('REELS', xl0 + 1.1, 2.2, zF + 0.3);

    // The board line: printer, placer, oven, inspector, joined by a track.
    const zOv = zE - 2.4;
    K.box('fabricator', xl0, xl1, 0, 1.15, 4.6, 5.5, { edge: true });                          // paste printer
    K.box('fabricator', xlc - 0.3, xlc + 0.3, 0, 0.9, 5.5, 5.8);                              // track
    K.box('fabricator', xl0, xl1, 0, 1.0, 5.8, 7.6, { edge: true });                           // placer base
    K.box('fabricator', xl0 + 0.1, xl1 - 0.1, 1.0, 1.5, 6.3, 7.1);                             // placer head
    K.box('fabricator', xlc - 0.3, xlc + 0.3, 0, 0.9, 7.6, 7.9);                              // track
    K.box('fabricator', xl0, xl1, 0, 1.25, 7.9, zOv, { edge: true });                          // reflow oven
    K.box('fabricator', xlc - 0.3, xlc + 0.3, 0, 0.9, zOv, zOv + 0.3);                        // track
    K.box('fabricator', xl0, xl1, 0, 1.4, zOv + 0.3, zOv + 1.2, { edge: true });               // inspector
    K.sign('BOARD LINE', xlc, 1.75, 4.6);

    // Aisle side of the clean room: two harness benches, then the rework bench across from the inspector.
    for (const z of [4.9, 7.3]) {
      K.table('workbench', -3.0, z, 1.8, 1.2);
      K.box('workbench', -3.85, -2.15, 0.8, 1.9, z + 1.1, z + 1.2);        // the upright board the wiring is laid on
    }
    K.sign('WIRING', -3.0, 2.15, 4.9);
    K.table('workbench', -3.0, 9.7, 1.8, 1.2);
    K.sign('REWORK', -3.0, 1.2, 9.7);

    // ---- 4. Hot-work bay (right): one shut door in the front rail, a hazard line inside ----
    K.rail('guard_rail', xr, zF, 2.6, zF);
    K.rail('guard_rail', 4.0, zF, hw - 0.3, zF);
    K.door('door', 3.3, zF, 1.4, 2.6, { closed: true });                   // x 2.6 to 4.0
    K.rail('guard_rail', xr, zF, xr, Dp - 0.4);
    K.sign('HOT WORK', 3.3, 1.6, zF);
    K.mark('floor_marking', [[1.6, zF + 0.2], [hw - 0.4, zF + 0.2], [hw - 0.4, Dp - 0.4], [1.6, Dp - 0.4]], { style: 'dash' });

    // Cells in a closed cabinet; the sort bench where cells are matched.
    K.wallUnit('storage_rack', 1, 3.3, 1.8, { style: 'battery' });
    K.sign('CELLS', hw - 1.05, 2.4, 3.3);
    K.table('workbench', 2.9, 4.6, 1.8, 1.0);
    K.sign('SORT', 2.9, 1.1, 4.6);

    // The weld: a bench under a fume hood, the arm beside it, a quench tank at hand.
    K.mark('floor_marking', [[2.2, 6.3], [hw - 0.4, 6.3], [hw - 0.4, 8.9], [2.2, 8.9]], { style: 'fill' });
    K.table('workbench', 3.2, 6.6, 1.6, 1.2);
    K.arm('robot_arm', hw - 1.6, 7.2, 1);
    K.box('fan_housing', 2.4, 4.0, 2.2, 2.5, 6.6, 7.8, { edge: true });     // the fume hood
    K.pipe('fan_housing', [3.2, 2.5, 7.2], [3.2, 3.1, 7.2], 6);
    K.pipe('fan_housing', [3.2, 3.1, 7.2], [hw - 0.3, 3.1, 7.2], 6);         // the duct to the hull wall
    K.tank('fire_kit', 2.0, 8.4, 0.4, 1.0);
    K.sign('WELD', 3.2, 2.7, 6.6);

    // The pack bench: a board is fitted and the pack is closed.
    K.table('workbench', 3.4, 9.4, 2.2, 1.2);
    K.sign('PACK CLOSE', 3.4, 1.2, 9.4);
    K.tank('fire_kit', hw - 1.2, Dp - 5.6, 0.45, 1.0);                       // a second quench tank before the pack racks

    // ---- 5. Test end: burn-in racks (left), pack racks inside the rail (right), the console between ----
    for (const z of [zE + 1.2, zE + 3.4]) {
      K.rack('test_rack', -hw + 0.4, -2.0, z, 2.0, { depth: 0.8 });     // ends 1.1 m short of the console: the way round it
      K.rack('test_rack', 2.4, hw - 0.4, z, 2.0, { depth: 0.9 });
    }
    K.sign('BURN-IN', (-hw - 1.6) / 2, 2.2, zE + 1.2);
    K.sign('PACK CYCLE', (2.0 + hw) / 2, 2.2, zE + 1.2);
    K.desk('control_console', 0, Dp - 2.5, 1.8);
  },
});

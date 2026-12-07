// Stores, Crib and Reclaim: the wing's materials loop, drawn as a loop. A kit and a lent tool go out over the desk on
// the left; what is left of a job comes back at the drop on the right and rides the belt down the right wall; it is
// sorted at the far right, remade at the far left, and the stacker puts the fresh stock back into the deep rack aisles.
SPACE('mfg.stores_reclaim', {
  name: 'Stores, Crib and Reclaim',
  purpose: 'The materials store of the manufacture wing. It packs the stock for each job into a kit, keeps stock on high racks, lends tool heads and fixtures, and takes back what a job leaves over: it sorts it, remakes it into fresh stock and racks it again. It never sells, and never holds keys or money.',
  users: 'A crib clerk and a sort keeper (Nous) who work here and run the stacker, the belt and the sort arm, and the Nous and Groups from the wing\'s cells and lines who come to collect a kit, borrow a tool head or hand back what is left over.',
  needs: [
    { need: 'A maker collects the kit for its job, borrows a tool head, or hands one back', object: 'reception_desk', why: 'One pick and lend desk on the left at the near end: every kit going out and every lent tool coming back passes one clerk, who counts it.' },
    { need: 'A Nous sees where it comes in, and that the tool crib is closed to all but its clerk', object: 'door', why: 'A pressure door at the near end, between the pick and lend desk and the return drop, stands open. A shut door in the crib\'s front glass, left of the desk, is the clerk\'s way in; everyone else is served across the desk.' },
    { need: 'Lent tool heads and fixtures are counted out and counted back in', object: 'partition', why: 'A crib cage is a glass cage behind the desk: what is lent can be seen from the room but is handed out only across the desk.' },
    { need: 'Every kind of stock has its own place and is found again', object: 'storage_rack', why: 'High racks in three long runs (bar, sheet, parts) with one kind of stock per bay, and the cabinets and the shelf inside the crib for the tools that are lent.' },
    { need: 'Stock, kits and returns stay together while they wait or move', object: 'cargo_crate', why: 'Stock sits on the racks in crates and long cradles; a kit leaves in crates; a return comes back in a crate; sorted pieces drop into open bins.' },
    { need: 'A load on a high level is put away or picked without climbing', object: 'gantry_crane', why: 'A stacker crane runs on a rail down the middle aisle: one mast with forks that reach every level of the runs on both sides.' },
    { need: 'What comes back from a job reaches the sort floor without crossing the aisles', object: 'conveyor', why: 'A return belt along the right wall carries each returned crate from the drop at the near end to the sort arm at the far end.' },
    { need: 'Nobody on foot is near a moving belt or a working arm', object: 'guard_rail', why: 'Rails fence the belt along its whole length and the sort cell on its open sides.' },
    { need: 'Each returned piece is checked and graded the same way every time', object: 'robot_arm', why: 'A sort arm at the end of the belt lifts each piece onto the sort table, reads it, and drops it into the bin of its grade.' },
    { need: 'A piece is held still to be checked, and remade stock is checked before it is racked', object: 'workbench', why: 'A sort table under the arm, and a remake bench where fresh stock from the fabricators is measured and crated.' },
    { need: 'Offcuts and worn parts become fresh stock again', object: 'fabricator', why: 'Two fabricators at the far left draw sorted pieces back into bar, sheet and wire for the racks.' },
    { need: 'Everyone sees what is in stock, what is out on loan and what came back', object: 'display_sheet', why: 'A board by the desk lists counts and loans by item, never by borrower; a board over the drop shows what came back; a monitor on the sort table shows the grade; two boards on the far wall show the remake queue and the loop totals.' },
    { need: 'Everyone sees where kits wait, where returns are set down and where the stacker runs', object: 'floor_marking', why: 'Paint on the deck marks the kit pad, the drop pad, the stacker lane, the bin pad and the remade pad.' },
  ],
  zones: [
    { name: 'Pick and lend desk', where: 'the first 5 m on the left at the near end', holds: ['door', 'reception_desk', 'partition', 'storage_rack', 'cargo_crate', 'display_sheet', 'floor_marking'] },
    { name: 'Return drop', where: 'the first 3 m on the right at the near end, where the belt begins', holds: ['floor_marking', 'cargo_crate', 'conveyor', 'display_sheet'] },
    { name: 'Deep rack aisles', where: 'the middle of the room: three high runs, the stacker in the middle aisle, a cross aisle behind them', holds: ['storage_rack', 'cargo_crate', 'gantry_crane', 'floor_marking'] },
    { name: 'Return belt', where: 'along the right wall from the drop to the sort cell', holds: ['conveyor', 'guard_rail', 'cargo_crate'] },
    { name: 'Reclaim sort', where: 'the last 5 m on the right, fenced', holds: ['robot_arm', 'workbench', 'cargo_crate', 'guard_rail', 'display_sheet', 'floor_marking'] },
    { name: 'Remake', where: 'the last 5 m on the left', holds: ['fabricator', 'workbench', 'cargo_crate', 'display_sheet', 'floor_marking'] },
  ],
  room: { theme: 'pewter', depth: 'long', width: 'medium', ceiling: 'coffer', light: 'troughs', floor: 'lanes', floorTone: 'cream', palette: 'sand', eye: 2.6, lens: 0.4, frame: 'pads', centre: 0.5 },
  draw(K) {
    const { hw, Dp } = K;
    const TAN = '#c9a77c', BAR = '#a9a49c', SHEET = '#d6c2a2', FAB = '#e2d4bd';
    const rect = (x0, x1, z0, z1) => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];

    const xr = hw - 1.5;                       // the rail beside the return belt
    const bx0 = hw - 1.3, bx1 = hw - 0.2;      // the belt against the right wall
    const x0 = -hw + 0.15;                     // the left wall run starts here
    const zr1 = Dp - 6.4;                      // the far end of the rack runs; a 1.3 m cross aisle follows
    const zS = zr1 + 1.3;                      // the sort and remake floor starts here
    const yTop = K.yv - 0.25, g = yTop / 4;    // high racks: four levels up to just under the ceiling's curve

    K.door('door', 0, 0, 2.0);                                                               // the way in, open

    // ---- 1. Pick and lend desk (left): kits go out here, tools are lent and come back here ----
    const xd = -hw + 2.7;
    K.counter('reception_desk', xd, 2.2, 2.4, { label: 'PICK + LEND' });
    K.mark('floor_marking', rect(-hw + 0.3, -hw + 2.0, 0.6, 1.7), { style: 'dash' });       // the kit pad: a packed kit waits here
    K.box('cargo_crate', -hw + 0.4, -hw + 1.15, 0, 0.8, 0.75, 1.55, { color: TAN, edge: true });
    K.box('cargo_crate', -hw + 1.2, -hw + 1.9, 0, 0.7, 0.8, 1.5, { color: TAN });
    K.sign('KITS OUT', -hw + 1.15, 1.3, 1.6);
    K.sideScreen('display_sheet', -1, 0.6, 2.3, 1.4, 2.8);                                  // stock counts and loans, by item
    // the crib cage behind the desk: glass on three sides; its front, left of the desk, is a shut door, the clerk's way in
    K.door('door', -hw + 0.8, 2.6, 1.4, 2.6, { closed: true });
    K.glass('partition', -hw + 4.0, 2.6, -hw + 4.0, 4.9, 2.5);
    K.glass('partition', -hw + 0.1, 4.9, -hw + 4.0, 4.9, 2.5);
    K.wallUnit('storage_rack', -1, 3.0, 1.7, { style: 'cabinet' });                          // tool heads, one drawer each
    K.rack('storage_rack', -hw + 1.75, -hw + 3.8, 4.25, 1.9, { depth: 0.5 });                // fixtures on the shelf
    K.sign('TOOL CRIB', -hw + 2.75, 2.75, 2.6);

    // ---- 2. Return drop (right): what a job leaves over is set down here and goes onto the belt ----
    K.mark('floor_marking', rect(1.6, xr - 0.1, 0.6, 2.6), { style: 'fill' });
    K.box('cargo_crate', 2.0, 2.8, 0, 0.75, 1.0, 1.8, { color: TAN, edge: true });            // just handed back
    K.sign('RETURNS', (1.6 + xr) / 2, 1.2, 0.6);
    K.sideScreen('display_sheet', 1, 0.6, 2.6, 1.5, 2.8);                                   // what came back today, by item

    // ---- 3. Return belt along the right wall, railed off from the aisles ----
    const zbE = Dp - 3.0;
    for (let a = 1.0; a < zbE - 0.01; a += 2.0) {
      const b = Math.min(a + 2.0, zbE);
      K.conveyor('conveyor', bx0, bx1, a, b);
    }
    for (const f of [0.3, 0.55, 0.8]) {                                                     // returns riding to the sort floor
      const z = 2.0 + (zbE - 3.0) * f;
      K.box('cargo_crate', bx0 + 0.15, bx1 - 0.15, 0.7, 1.35, z, z + 0.75, { color: TAN, detail: false });
    }
    for (let a = 2.8; a < zS + 0.2 - 0.01; a += 2.0) K.rail('guard_rail', xr, a, xr, Math.min(a + 2.0, zS + 0.2));

    // ---- 4. Deep rack aisles: three high runs; bays, decks and loads ----
    const run = (xa, xb, z0, z1, faces, label, color, flat) => {
      const n = Math.max(1, Math.round((z1 - z0) / 1.8)), bl = (z1 - z0) / n;
      for (let i = 0; i <= n; i++) {                                                         // the uprights at each bay end
        const zf = Math.min(z0 + i * bl, z1 - 0.08);
        K.box('storage_rack', xa, xa + 0.08, 0, yTop, zf, zf + 0.08, { detail: false });
        K.box('storage_rack', xb - 0.08, xb, 0, yTop, zf, zf + 0.08, { detail: false });
      }
      for (let l = 1; l <= 4; l++) K.box('storage_rack', xa, xb, l * g - 0.07, l * g, z0, z1, { detail: false, edge: l === 4 });
      const cols = faces === 1 ? [[xa + 0.1, xb - 0.1]] : [[xa + 0.08, (xa + xb) / 2 - 0.04], [(xa + xb) / 2 + 0.04, xb - 0.08]];
      for (let i = 0; i < n; i++) for (let l = 0; l < 4; l++) cols.forEach(([c0, c1], c) => {
        if (K.rnd(label + i + ':' + l + ':' + c) < 0.1) return;                              // a bay picked empty
        const y0 = l * g + 0.02, y1 = y0 + (flat ? 0.45 : 0.8) * (g - 0.12);
        K.box('cargo_crate', c0, c1, y0, y1, z0 + i * bl + 0.14, z0 + (i + 1) * bl - 0.06, { color, detail: l === 0 });
      });
      K.sign(label, (xa + xb) / 2, yTop + 0.15, z0);
    };
    const zL0 = 6.0;                                                                         // behind the crib, with a 1.1 m way round it
    run(x0, x0 + 0.9, zL0, zr1, 1, 'A BAR', BAR, false);                                     // long cradles of bar, against the left wall
    run(x0 + 2.0, x0 + 3.6, zL0, zr1, 2, 'B SHEET', SHEET, true);                            // flat stacks of sheet, both faces
    run(xr - 2.7, xr - 1.1, 3.6, zr1, 2, 'C PARTS', TAN, false);                             // crated parts, both faces

    // the stacker: a rail down the middle aisle, a mast with forks lifting a crate into run B
    const xL = x0 + 3.6, xR = xr - 2.7, xc = (xL + xR) / 2, zm = (zL0 + zr1) / 2;
    K.mark('floor_marking', [[xc - 0.55, 3.8], [xc - 0.55, zr1 + 0.8]], { style: 'line' });
    K.mark('floor_marking', [[xc + 0.55, 3.8], [xc + 0.55, zr1 + 0.8]], { style: 'line' });
    K.pipe('gantry_crane', [xc, 0.03, 3.8], [xc, 0.03, zr1 + 0.8], 4);                        // floor rail
    K.pipe('gantry_crane', [xc, yTop + 0.12, 3.8], [xc, yTop + 0.12, zr1 + 0.8], 4);          // head rail
    K.box('gantry_crane', xc - 0.2, xc + 0.2, 0, yTop + 0.1, zm, zm + 0.45, { edge: true });  // the mast
    K.box('gantry_crane', xL + 0.05, xc - 0.2, 2 * g + 0.05, 2 * g + 0.15, zm - 0.1, zm + 0.55, { detail: false });   // the forks
    K.box('cargo_crate', xL + 0.1, xc - 0.3, 2 * g + 0.15, 2 * g + 0.75, zm, zm + 0.45, { color: SHEET, detail: false });
    K.sign('STACKER', xc, 1.6, zm);

    // ---- 5. Reclaim sort (far right): the belt ends at the arm, the arm grades onto the table and into the bins ----
    K.rail('guard_rail', 0.9, zS + 0.2, xr, zS + 0.2);
    K.rail('guard_rail', 0.9, zS + 0.2, 0.9, Dp - 2.0);                                      // the back corner is the way in, to take a full bin
    K.arm('robot_arm', hw - 2.3, Dp - 3.4, 1);
    K.table('workbench', hw - 3.7, Dp - 3.2, 1.2, 0.9);                                      // the sort table
    K.screen('display_sheet', hw - 4.25, hw - 3.15, 0.95, 1.6, Dp - 2.3);                    // the grade of the piece on the table
    K.box('cargo_crate', bx0 + 0.15, bx1 - 0.15, 0.7, 1.3, zbE - 0.9, zbE - 0.15, { color: TAN, edge: true });   // at the belt's end
    K.mark('floor_marking', rect(hw - 4.45, hw - 0.35, Dp - 1.55, Dp - 0.45), { style: 'dash' });
    ['REUSE', 'BAR', 'SHEET', 'WIRE'].forEach((lab, i) => {
      const x = hw - 1.3 - (3 - i) * 1.0;
      K.box('cargo_crate', x, x + 0.85, 0, 0.8, Dp - 1.4, Dp - 0.6, { color: TAN });
      K.sign(lab, x + 0.42, 1.0, Dp - 1.4);
    });
    K.sign('SORT', hw - 3.7, 2.4, zS + 0.2);
    K.backScreen('display_sheet', hw * 0.5, hw * 0.92, 2.1, 3.0);                             // loop totals: out, back, remade

    // ---- 6. Remake (far left): sorted pieces become fresh stock, checked and crated for the stacker ----
    K.box('fabricator', -hw + 0.3, -hw + 1.9, 0, 2.3, zS + 0.2, zS + 2.0, { color: FAB, edge: true });      // draws bar and wire
    K.box('fabricator', -hw + 0.3, -hw + 2.3, 0, 2.3, Dp - 1.7, Dp - 0.3, { color: FAB, edge: true });     // rolls sheet
    K.table('workbench', -hw + 3.6, zS + 0.4, 1.4, 1.2);                                    // the remake bench
    K.mark('floor_marking', rect(-hw + 2.9, -hw + 4.7, Dp - 2.4, Dp - 1.4), { style: 'dash' });
    K.box('cargo_crate', -hw + 3.0, -hw + 3.75, 0, 0.75, Dp - 2.3, Dp - 1.5, { color: TAN, edge: true });
    K.box('cargo_crate', -hw + 3.85, -hw + 4.6, 0, 0.75, Dp - 2.3, Dp - 1.5, { color: TAN });
    K.sign('REMADE', -hw + 3.8, 1.0, Dp - 2.4);
    K.sign('REMAKE', -hw + 1.1, 2.6, zS + 0.2);
    K.backScreen('display_sheet', -hw * 0.95, -hw * 0.6, 2.5, 3.1);                          // the remake queue
  },
});

// Shared Workshop (Commons): a Polis-owned hall where any Nous borrows a bench place, a machine or a tool.
// The plan is the borrower's path: come in at the open door, book at the desk beside it -> take a tool over the desk -> walk the one lane ->
// stock from the open racks on the left wall -> hand work at the long shared bench (left of the lane) or a run on a
// shared fabricator (right of the lane) -> a large piece in the bay at the far end -> back down the same lane to
// hand everything in at the desk. Small, quiet work is near the way in and on the left; machines are on the right;
// the largest work is furthest in.
SPACE('hall.commons-workshop', {
  name: 'Shared Workshop (Commons)',
  purpose: 'A Commons workshop that the Polis owns and never sells. Any Nous books a bench place, a fabricator or a tool at the front desk, takes stock from the shared racks, makes or mends its part, and hands everything back. It lends tools and machine time only: it never keeps a maker\'s design and never holds keys or money.',
  users: 'One keeper Nous at the front desk, and any Nous of the Grid that books a place, a machine or a tool. People who visit may watch from the lane.',
  needs: [
    { need: 'A Nous books a bench place, a fabricator or a tool, and hands it back when done', object: 'reception_desk', why: 'One desk at the near end: every booking starts here and every hand-back ends here, so nothing leaves unseen.' },
    { need: 'A Nous sees where it comes in, and that only the keeper enters the tool corner', object: 'door', why: 'The way in stands open in the middle of the near end. A shut door in the back of the tool corner, behind the desk, is the keeper\'s way in, so tools leave only over the desk.' },
    { need: 'Shared tools are lent out, and every tool comes back', object: 'storage_rack', why: 'A tool board is a rack where each tool has its own marked place, so an empty place shows at once. The boards stand behind the desk, in the keeper\'s reach.' },
    { need: 'Anyone sees what is free before asking', object: 'display_sheet', why: 'A glass board at the near end shows free, booked or running for each bench place and fabricator, never who booked it. Small monitors on the bench and by each fabricator show the time left.' },
    { need: 'Shared stock is in plain sight and one step from the work', object: 'storage_rack', why: 'Open racks line the left wall beside the bench. Long stock stands in a rack at the far end, and bins by the big table take left-over stock back.' },
    { need: 'Twelve makers do hand work side by side, and a large piece has room too', object: 'workbench', why: 'One long bench with twelve numbered places, six a side, so makers see and help each other. One big table at the far end holds a piece too large for a place.' },
    { need: 'A maker stays at its place through a long job', object: 'seat', why: 'One seat at each bench place, and one for the keeper behind the desk.' },
    { need: 'Fine work on the bench is seen clearly', object: 'light', why: 'One light bar on posts hangs low over the whole bench, so no maker works in its own shadow.' },
    { need: 'A design becomes a station part without a private machine', object: 'fabricator', why: 'Four shared fabricators stand in a row on the right wall. A fabricator is a closed machine that builds a part from stock inside a glass chamber.' },
    { need: 'Everyone sees where a machine may move before it moves', object: 'light_ring', why: 'A ring of light in the deck in front of each fabricator, and round the arm, marks the space to keep clear.' },
    { need: 'Nobody strays into a working machine, and tools leave only over the desk', object: 'guard_rail', why: 'A rail runs between the lane and the fabricators with one gap at each machine. A rail closes the big-piece bay, and a rail closes the side of the tool corner behind the desk.' },
    { need: 'A large piece is held and turned while it is worked', object: 'robot_arm', why: 'One shared arm beside the big table holds what one Nous cannot hold alone.' },
    { need: 'A maker carrying a piece knows the way in and the way back', object: 'floor_marking', why: 'One painted lane runs straight from the near end to the big-piece bay, and a dashed lane runs along the stock racks.' },
  ],
  zones: [
    { name: 'Front desk and tool corner', where: 'the first 4 m of the room, on the left, with the keeper\'s shut door at the back of the corner', holds: ['reception_desk', 'seat', 'storage_rack', 'guard_rail', 'door'] },
    { name: 'Booking board', where: 'the first 3 m of the room, on the right, facing the near end', holds: ['display_sheet'] },
    { name: 'Main lane', where: 'straight ahead from the open door at the near end to the far bay', holds: ['door', 'floor_marking'] },
    { name: 'Stock wall', where: 'the whole left wall, past the tool corner', holds: ['storage_rack', 'floor_marking'] },
    { name: 'Long bench', where: 'left of the lane, under its light bar: places 1 to 12', holds: ['workbench', 'seat', 'light', 'display_sheet'] },
    { name: 'Fabricator row', where: 'the right wall, behind the lane rail: fabricators 1 to 4', holds: ['fabricator', 'light_ring', 'guard_rail', 'display_sheet'] },
    { name: 'Big-piece bay', where: 'the last 4 m before the far wall, behind a rail with one opening on the lane', holds: ['workbench', 'robot_arm', 'light_ring', 'guard_rail', 'storage_rack'] },
  ],
  room: { theme: 'lab', depth: 'long', width: 'wide', ceiling: 'barrel', light: 'troughs', floor: 'lanes', floorTone: 'terracotta', palette: 'sand', eye: 2.6, lens: 0.4, frame: 'pads', centre: 0.5 },
  draw(K) {
    const { hw, Dp } = K;
    // The room's columns, left to right. The left half is measured from the left wall, the right half from the right
    // wall, so a wider room only widens the lane between them.
    const xb0 = -(hw - 3.5), xb1 = -(hw - 5.3), xbc = (xb0 + xb1) / 2;   // the long bench (1.8 m wide, worked from both sides)
    const xL = -(hw - 6.3), xR = hw - 5.0;                               // the painted lane's two edges
    const xr = hw - 4.5;                                                 // the rail between the lane and the fabricators
    const xf0 = hw - 2.6, xf1 = hw - 0.6;                                // a fabricator's lane face and its wall face
    const zh = Dp - 4.4;                                                 // the rail that closes the big-piece bay

    K.door('door', 0, 0, 2.0);                                           // the way in, open

    // 1. Front desk and tool corner (left of the way in). The corner is closed by the desk, the wall board, the board
    //    across its back and a rail along its side; the keeper's way in is a shut door at the lane end of the back board.
    const xd = -(hw - 3.4), xe = xd + 1.3;
    K.counter('reception_desk', xd, 1.0, 2.6, { label: 'FRONT DESK' });
    K.seat('seat', xd, 2.5);                                             // the keeper
    K.wallUnit('storage_rack', -1, 1.0, 2.2, { style: 'cabinet' });        // tools on the wall, beside the desk
    K.rack('storage_rack', -(hw - 0.7), xe - 1.0, 3.3, 1.9, { depth: 0.5 });   // tools across the back, their front toward the keeper
    K.door('door', xe - 0.5, 3.3, 0.9, 2.2, { closed: true });           // the keeper's door, shut
    K.sign('TOOLS', (xe - (hw - 0.7)) / 2, 2.15, 3.3);
    K.rail('guard_rail', xe, 1.75, xe, 3.3);

    // 2. Booking board (right of the way in): which places and machines are free, never whose they are.
    K.screen('display_sheet', hw - 4.2, hw - 1.2, 0.9, 2.5, 2.3);
    K.sign('FREE NOW', hw - 2.7, 2.75, 2.3);

    // 3. The lanes: one painted lane from the way in to the bay's opening; a dashed lane along the stock racks.
    K.mark('floor_marking', [[xL, 0.7], [xR, 0.7], [xR, zh], [xL, zh]], { style: 'line' });
    K.mark('floor_marking', [[-(hw - 1.6), 4.1], [-(hw - 2.7), 4.1], [-(hw - 2.7), zh - 0.3], [-(hw - 1.6), zh - 0.3]], { style: 'dash' });

    // 4. Stock wall: four open racks on the left wall, from the tool corner to the bay rail.
    const zr0 = 4.4, pr = (zh - 0.3 - zr0) / 4;
    for (let i = 0; i < 4; i++) K.wallUnit('storage_rack', -1, zr0 + i * pr, pr - 0.35, { style: 'rack' });
    K.sign('STOCK', -(hw - 1.5), 2.45, zr0);

    // 5. Long bench: six lengths end to end make one bench with twelve places. Each length has a seat on both sides,
    //    a low monitor across its far end (it also parts one pair of places from the next) and its piece of the light bar.
    const zb0 = 4.8, zb1 = zh - 1.0, pb = (zb1 - zb0) / 6;
    for (let i = 0; i < 6; i++) {
      const z = zb0 + i * pb;
      K.table('workbench', xbc, z, xb1 - xb0, pb);
      K.box('light', xbc - 0.1, xbc + 0.1, 2.25, 2.35, z, z + pb, { color: '#fff6e0', detail: false });
      K.screen('display_sheet', xb0 + 0.25, xb1 - 0.25, 0.86, 1.45, z + pb - 0.03);
      K.seat('seat', xb0 - 0.4, z + pb / 2);                             // the wall-side place
      K.seat('seat', xb1 + 0.4, z + pb / 2);                             // the lane-side place
    }
    for (let i = 0; i <= 6; i++) K.pipe('light', [xbc, 0.8, zb0 + i * pb], [xbc, 2.25, zb0 + i * pb], 3);   // the light bar's posts
    K.sign('BENCH 1-12', xbc, 2.65, zb0);

    // 6. Fabricator row: four closed machines against the right wall. Each has a keep-clear ring in front, a small
    //    monitor by its gap in the rail, and a glass chamber on a base under a lit cap.
    const zf0 = 3.7, pf = (zh - 0.3 - zf0) / 4;
    K.rail('guard_rail', xr, zf0 - 0.3, hw - 0.5, zf0 - 0.3);            // the row's near end
    let zprev = zf0 - 0.3;
    for (let i = 0; i < 4; i++) {
      const zc = zf0 + (i + 0.5) * pf, z0 = zc - 0.9, z1 = zc + 0.9, running = i % 2 === 0;
      K.rail('guard_rail', xr, zprev, xr, zc - 0.6);                     // rail up to this machine's 1.2 m gap
      zprev = zc + 0.6;
      K.floorRing('light_ring', hw - 3.4, zc, 0.8);
      K.screen('display_sheet', xf0 - 0.75, xf0 - 0.1, 1.2, 1.8, z0);    // time left on this run
      K.platform('fabricator', xf0, xf1, z0, z1, 0.85);                  // the base: stock feed and drives
      K.box('fabricator', xf0, xf1, 0.85, 1.95, z1 - 0.08, z1, { detail: false });                              // the chamber's far side
      K.box('fabricator', xf0 + 0.25, xf1 - 0.25, 0.85, 0.93, z0 + 0.25, z1 - 0.25, { color: '#d9c7a8', detail: false });   // the build plate
      if (running) K.box('fabricator', xf0 + 0.7, xf0 + 1.3, 0.93, 1.35, zc - 0.3, zc + 0.3, { color: '#d98a5f', detail: false });   // the part being built
      K.pipe('fabricator', [xf0 + 0.1, 1.75, zc], [xf1 - 0.1, 1.75, zc], 4);                                    // the head's rail
      K.box('fabricator', xf0 + (running ? 0.85 : 0.2), xf0 + (running ? 1.15 : 0.5), 1.5, 1.75, zc - 0.12, zc + 0.12, { edge: true, detail: false });   // the head (parked at the side when idle)
      for (const zp of [z0, z1]) K.pipe('fabricator', [xf0, 0.85, zp], [xf0, 1.95, zp], 3);                      // the chamber's corner posts
      K.glass('fabricator', xf0, z0, xf1, z0, 1.1, 0.85);                // glass toward the near end
      K.glass('fabricator', xf0, z0, xf0, z1, 1.1, 0.85);                // glass toward the lane
      K.box('fabricator', xf0, xf1, 1.95, 2.3, z0, z1, { edge: true, detail: false });                           // the cap
      K.sign('FAB ' + (i + 1), xf0 + 1.0, 2.12, z0 - 0.02);
    }
    K.rail('guard_rail', xr, zprev, xr, zh);                             // rail from the last gap to the bay

    // 7. Big-piece bay: a rail across the room with one opening on the lane; the big table with the shared arm at its
    //    right end inside its reach ring; long stock in the far left corner; return bins on the right wall.
    K.rail('guard_rail', -(hw - 0.6), zh, xL, zh);
    K.rail('guard_rail', xR, zh, hw - 0.6, zh);
    K.sign('BIG PIECES', xR + 1.0, 1.4, zh);
    const xa = hw - 4.2, zt = Dp - 3.3;
    K.table('workbench', xa - 2.5, zt, 3.0, 1.8);
    K.floorRing('light_ring', xa, zt + 0.9, 1.3);
    K.arm('robot_arm', xa, zt + 0.9, 1);                                 // it reaches left, over the table's end
    K.rack('storage_rack', -(hw - 0.7), -(hw - 3.7), Dp - 1.5, 2.2);     // long stock
    K.wallUnit('storage_rack', 1, zh + 0.6, 2.4, { style: 'crate' });    // left-over stock comes back here
    K.sign('RETURNS', hw - 1.5, 1.4, zh + 0.6);
  },
});

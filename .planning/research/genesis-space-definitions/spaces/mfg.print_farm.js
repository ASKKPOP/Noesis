// Print Farm: rows of printers laid ACROSS the room, fed from one wall and cooled into the other.
// The plan is the cross-flow of one job: drawing in at the counter -> feedstock from the store wall (left) piped over each
// row -> printed in the row -> heat drawn along the row into the fan wall (right) -> the plate lifted by the row's beam onto
// the side conveyor -> carried to the unload strip at the far wall -> cleaned, checked, crated, and out along the walkway.
SPACE('mfg.print_farm', {
  name: 'Print Farm',
  purpose: 'A farm of printers that makes station parts on demand from a part drawing. A client hands in the drawing, a printer builds the part layer by layer from powder or wire, and the part is cleaned, checked against its drawing and crated. It keeps no drawing after the job and never holds a client\'s keys or money.',
  users: 'A job clerk Nous at the counter and the maker Nous who load, watch and unload the printers; the Nous and Groups (and their human owners) who bring a part drawing. A client is met at the counter and does not walk the rows.',
  needs: [
    { need: 'A client hands in a part drawing and gets a job number', object: 'reception_desk', why: 'One counter at the near end takes every drawing, so no client walks between the hot printer rows.' },
    { need: 'A client sees at once where it comes in, beside the job counter', object: 'door', why: 'One pressure door at the near end, left of the job counter, stands open. Nothing in the farm is private, so no door is shut.' },
    { need: 'Everyone can see where each job is, and a maker can see how far each print has come', object: 'display_sheet', why: 'A queue board on the wall by the counter lists jobs by number and step, never by name. A small monitor on each printer shows its layer count, and one at the check bench shows the drawing to measure against.' },
    { need: 'Powder and wire are kept dry and sorted by material, close to the printers that use them', object: 'storage_rack', why: 'Tall sealed cabinets line the left wall: powder canisters beside the powder rows, wire spools beside the wire rows.' },
    { need: 'Every printer gets its feedstock without anyone carrying it across the floor, and loose powder goes back to the store', object: 'feed_line', why: 'A feed line is an overhead pipe: one runs from the store over each row with a drop into every printer, and one returns loose powder from the cleaning bench to the store.' },
    { need: 'A part is built from its drawing, many jobs at once', object: 'fabricator', why: 'Five enclosed printers stand in each row across the room, each with a lit build chamber behind a glass front. Each builds on a removable plate that leaves the printer with the finished part on it.' },
    { need: 'The heat of the printing is taken away before it builds up', object: 'fan_housing', why: 'A duct along the top of each row draws hot air into a fan unit on the right wall; this room is the first to slow down when the station is short of heat headroom.' },
    { need: 'A finished plate is lifted out of its printer without being carried down an aisle', object: 'gantry_crane', why: 'One beam over the aisle in front of each row, spanning from the store wall to the fan wall, with a hoist that lifts a plate and sets it on the conveyor.' },
    { need: 'Finished plates from every row reach the unload strip in the order they finished', object: 'conveyor', why: 'A conveyor is a roller belt: it runs down the right side past the end of every row to the unload strip at the far wall.' },
    { need: 'A plate is taken off the belt and turned while it is cleaned and while its supports are cut away', object: 'robot_arm', why: 'One arm between the belt and the cleaning bench, and one between the cleaning bench and the check bench.' },
    { need: 'A part is cleaned of loose powder, cut free of its supports and measured against its drawing', object: 'workbench', why: 'Two benches along the far wall: a cleaning bench under a suction hood, then a finishing and check bench.' },
    { need: 'Each finished job leaves packed, one job to a crate', object: 'cargo_crate', why: 'Closed crates wait on the goods-out pad at the end of the walkway until they are sent to the module that ordered them.' },
    { need: 'Makers know where to walk and where packed jobs are set down', object: 'floor_marking', why: 'Paint on the deck marks the walkway along the store wall, the lane in front of the benches and the goods-out pad.' },
  ],
  zones: [
    { name: 'Job counter', where: 'the first 2 m of the room, on the right, beside the open door', holds: ['door', 'reception_desk', 'display_sheet'] },
    { name: 'Store wall', where: 'the left wall, from the counter band to the unload strip, with the walkway beside it', holds: ['storage_rack', 'feed_line', 'floor_marking'] },
    { name: 'Printer rows', where: 'four rows across the middle of the room, each with an aisle in front of it', holds: ['fabricator', 'display_sheet', 'feed_line', 'gantry_crane'] },
    { name: 'Fan wall and belt', where: 'the right side: the conveyor next to the row ends, the fan units on the wall behind it', holds: ['conveyor', 'fan_housing'] },
    { name: 'Unload strip', where: 'the last 2.5 m before the far wall: belt end, two arms, two benches, then goods out in the left corner', holds: ['robot_arm', 'workbench', 'display_sheet', 'feed_line', 'cargo_crate', 'floor_marking'] },
  ],
  room: { theme: 'glacier', depth: 'long', width: 'wide', ceiling: 'octa', light: 'grid', floor: 'tiles', floorTone: 'walnut', palette: 'indigo', eye: 2.6, lens: 0.4, frame: 'round', centre: 0.5 },
  draw(K) {
    const { hw, Dp } = K, CRATE = '#c9a77c', PLATE = '#b9c3cf';
    const xS = -(hw - 1.5), xF = hw - 1.5;            // the faces of the store wall (left) and of the fan wall (right)
    const xP0 = -hw + 2.6, xP1 = hw - 3.3;            // the printer field: a 1.1 m walkway on its left, the belt on its right
    const xC0 = hw - 3.0, xC1 = hw - 2.3, xCm = (xC0 + xC1) / 2;   // the conveyor
    const zR0 = 3.6, zRn = Dp - 5.4;                  // first and last row
    const nRows = Math.floor((zRn - zR0) / 3.0) + 1, pitch = (zRn - zR0) / (nRows - 1);
    const pw = 1.25, pp = 1.4, nP = Math.floor((xP1 - xP0 + 0.15) / pp);
    const px0 = (xP0 + xP1) / 2 - (nP * pp - 0.15) / 2 + pw / 2;     // centre of the first printer in a row
    const zU = Dp - 1.8;                              // the unload strip's arms and benches

    // ---- 1. The way in (open), job counter and queue board ----
    K.door('door', 0, 0, 2.0);
    K.counter('reception_desk', hw * 0.45, 0.9, 2.2, { label: 'PRINT JOBS' });
    K.sideScreen('display_sheet', 1, 0.6, 2.3, 1.0, 2.6);                 // job number and step, never a name

    // ---- 2. The walkway along the store wall ----
    K.mark('floor_marking', [[xS, 0.8], [xP0, 0.8], [xP0, Dp - 2.5], [xS, Dp - 2.5]], { style: 'line' });

    // ---- 3. Rows: store cabinets, feed line, printers, duct, fan, beam and hoist ----
    for (let r = 0; r < nRows; r++) {
      const z = zR0 + r * pitch, powder = r < nRows / 2, row = String.fromCharCode(65 + r);
      // the store beside this row: powder canisters for the first rows, wire spools for the last
      K.wallUnit('storage_rack', -1, z - 1.0, 1.3, { style: powder ? 'stack' : 'rack', tall: true });
      K.wallUnit('storage_rack', -1, z + 0.5, 1.3, { style: powder ? 'stack' : 'rack', tall: true });
      // the feed line: out of the store, over the walkway, along the row, a drop into each printer
      K.pipe('feed_line', [xS, 2.9, z + 0.3], [px0 + (nP - 1) * pp, 2.9, z + 0.3], 4);
      for (let i = 0; i < nP; i++) {
        const x = px0 + i * pp;
        K.pipe('feed_line', [x, 2.9, z + 0.3], [x, 1.95, z + 0.3], 2);
        K.box('fabricator', x - pw / 2, x + pw / 2, 0, 1.95, z, z + 1.1, { edge: true });
        K.glass('fabricator', x - 0.45, z - 0.02, x + 0.45, z - 0.02, 0.75, 0.45);     // the lit build chamber's glass front
        K.screen('display_sheet', x - 0.3, x + 0.3, 1.35, 1.75, z - 0.03);              // this print's layer count
      }
      // the heat: a duct on top of the row, into a fan unit on the right wall
      K.box('fan_housing', px0 - pw / 2, xF, 1.98, 2.35, z + 0.65, z + 1.05);
      K.wallUnit('fan_housing', 1, z - 0.8, 2.1, { style: 'turbine', tall: true });
      K.sign('ROW ' + row + (powder ? ' POWDER' : ' WIRE'), px0 + 0.4, 2.17, z + 0.64);
      // the beam over the aisle in front of the row, from the store wall to the fan wall, and its hoist
      const zb = z - 0.6;
      K.pipe('gantry_crane', [xS, 3.0, zb], [xF, 3.0, zb], 7);
      const xh = r === 1 ? xCm : px0 + ((r * 2) % nP) * pp;          // row B's hoist is setting a plate on the belt
      K.box('gantry_crane', xh - 0.25, xh + 0.25, 2.72, 2.96, zb - 0.25, zb + 0.25);
      K.pipe('gantry_crane', [xh, 2.72, zb], [xh, 2.25, zb], 2);
      if (r === 1) K.box('fabricator', xh - 0.35, xh + 0.35, 2.05, 2.25, zb - 0.35, zb + 0.35, { color: PLATE });
    }
    K.sign('POWDER', xS - 0.45, 2.6, zR0 - 1.0);
    K.sign('WIRE', xS - 0.45, 2.6, zR0 + (nRows - 1) * pitch - 1.0);

    // ---- 4. The belt down the right side, with finished plates on it ----
    K.conveyor('conveyor', xC0, xC1, zR0 - 1.2, Dp - 1.4);
    for (const z of [zR0 + 0.4, zR0 + 2 * pitch + 0.9, zRn + 1.6]) K.box('fabricator', xC0 + 0.05, xC1 - 0.05, 0.7, 0.85, z, z + 0.6, { color: PLATE });

    // ---- 5. Unload strip: arm, cleaning bench under its hood, arm, finishing and check bench ----
    K.mark('floor_marking', [[xP0, Dp - 2.5], [xC0, Dp - 2.5]], { style: 'line' });
    K.arm('robot_arm', hw - 4.3, zU, 1);                                  // takes the plate off the belt end
    const xb1 = hw - 6.1, xb2 = hw - 9.6;
    K.table('workbench', xb1, zU - 0.5, 1.4, 1.0);
    K.box('feed_line', xb1 - 0.6, xb1 + 0.6, 1.9, 2.2, zU - 0.3, zU + 0.3);   // the suction hood over the cleaning bench
    K.pipe('feed_line', [xb1, 2.2, zU], [xb1, 2.9, zU], 4);
    K.pipe('feed_line', [xb1, 2.9, zU], [-(hw - 1.0), 2.9, zU], 4);
    K.pipe('feed_line', [-(hw - 1.0), 2.9, zU], [-(hw - 1.0), 2.9, zRn + 1.8], 4);   // loose powder back to the store
    K.sign('CLEAN', xb1, 1.2, zU - 0.5);
    K.arm('robot_arm', hw - 8.0, zU, 1);                                  // turns the part while supports are cut away
    K.table('workbench', xb2, zU - 0.5, 1.4, 1.0);
    K.screen('display_sheet', xb2 - 0.6, xb2 + 0.6, 1.0, 2.0, zU + 0.55);   // the drawing the part is measured against
    K.sign('FINISH+CHECK', xb2, 2.2, zU + 0.55);
    K.sign('UNLOAD', xCm, 1.5, Dp - 1.4);

    // ---- 6. Goods out: packed jobs at the end of the walkway ----
    K.mark('floor_marking', [[-(hw - 0.6), Dp - 2.4], [-(hw - 2.5), Dp - 2.4], [-(hw - 2.5), Dp - 0.5], [-(hw - 0.6), Dp - 0.5]], { style: 'dash' });
    K.box('cargo_crate', -(hw - 0.7), -(hw - 1.6), 0, 0.9, Dp - 1.5, Dp - 0.6, { color: CRATE });
    K.box('cargo_crate', -(hw - 0.7), -(hw - 1.6), 0.9, 1.7, Dp - 1.45, Dp - 0.65, { color: CRATE });
    K.box('cargo_crate', -(hw - 1.7), -(hw - 2.4), 0, 0.8, Dp - 1.4, Dp - 0.7, { color: CRATE });
    K.box('cargo_crate', -(hw - 0.7), -(hw - 1.5), 0, 0.8, Dp - 2.3, Dp - 1.6, { color: CRATE });
    K.sign('GOODS OUT', -(hw - 1.5), 2.2, Dp - 0.5);
  },
});

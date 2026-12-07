// Seals and Fit-out: an open door at the near end, then two lines side by side, one for round work and one for flat work,
// that meet at the fit check. Left of the aisle a seal is pressed, trimmed and dried on a tiered tree; right of it a sheet is
// cut, joined at the cabinet bench and dried on edge in a slotted rack. A rail closes the far end: the only way to the
// finished goods is through the shut door in it at the fit check.
SPACE('mfg.seals_fitout', {
  name: 'Seals and Fit-out',
  purpose: 'A light-craft shop that makes the station\'s fit-out parts to order: hatch seals, covers, wall panels and cabinets. Seals are pressed on one line and sheet is cut on the other; every piece dries before it leaves. It only makes parts: it never fits them and never holds a buyer\'s keys or money.',
  users: 'A clerk Nous at the order counter and maker Nous who run the presses, the cutters and the benches; the Nous and Groups (and their human owners) who order parts for a module. A visitor is met at the counter and does not walk the lines.',
  needs: [
    { need: 'A visitor says which part it needs and in which size, and places the order', object: 'reception_desk', why: 'One counter at the near end takes every order, so no visitor walks past a press or a cutter. The buyer pays from its own wallet; the counter holds no money.' },
    { need: 'A Nous sees where it comes in, and that the finished goods are closed off behind the fit check', object: 'door', why: 'A pressure door at the near end, between the order counter and the sheet rack, stands open. A shut door stands in the gap of the far rail at the fit check; only a piece that passes the check goes through it.' },
    { need: 'A visitor follows its order without going in, and a maker sees if a piece fits', object: 'display_sheet', why: 'A glass board on the wall by the counter lists each order by number and the step it has reached, never whose order it is. A small monitor at the test frame shows if the piece closed tight.' },
    { need: 'Stock is at hand at the front, and small finished pieces wait at the far end, both sorted by size', object: 'storage_rack', why: 'Sheet lies flat in a low rack at the near end, where it arrives. The seal moulds are kept in a cabinet beside the presses. Finished seals and covers wait on shelves behind the test frame.' },
    { need: 'A seal ring is formed to a hatch\'s size, and a sheet is cut to a panel\'s size, the same way every time', object: 'fabricator', why: 'On the left, two round mould presses (a large and a small one) are fed with seal compound from the tank that stands between them. On the right, a cutter bridge rides over each cutting table.' },
    { need: 'A piece lies flat and still while it is cut, trimmed or put together', object: 'workbench', why: 'Two cutting tables under the cutter bridges, one bench where a pressed seal is trimmed and measured, and one bench where cut panels are edge-coated and joined into a cabinet.' },
    { need: 'A full sheet is lifted onto the table, and a cabinet is held square while it is joined', object: 'robot_arm', why: 'One arm on the aisle side of the first cutting table and one at the cabinet bench: a sheet is too wide to carry across a walkway without bending it.' },
    { need: 'A fresh seal and a freshly coated panel set hard before anything touches them', object: 'storage_rack', why: 'A drying rack holds wet pieces apart in moving air. Seals lie on round tiered trees; panels stand on edge in low slotted racks, so no face touches another.' },
    { need: 'Air moves across the wet pieces so that they all dry at the same rate', object: 'fan_housing', why: 'One fan unit on each side wall, as long as the drying band, blows along the trees and the slots.' },
    { need: 'No piece reaches the finished goods without the fit check', object: 'guard_rail', why: 'A rail runs from the fit check to both side walls, with a shut door in the gap between its two runs, so that door is the only way into the finished-goods end.' },
    { need: 'Panels and cabinets go out packed, one order to a crate', object: 'cargo_crate', why: 'Large finished pieces are packed in closed crates on the out pad and wait there until they are sent on to the module they were made for.' },
    { need: 'Makers know where to walk, which pieces are still wet and where a packed order is set down', object: 'floor_marking', why: 'Paint on the deck marks the aisle between the two lines, a dashed box round each drying area (a joined cabinet dries standing inside it) and a dashed out pad behind the rail.' },
  ],
  zones: [
    { name: 'Order counter and stock', where: 'the first 2 m of the room: the counter and its order board on the left, the sheet rack on the right', holds: ['door', 'reception_desk', 'display_sheet', 'storage_rack'] },
    { name: 'Seal line (round work)', where: 'the left side, front to back: a large press, the tank and a small press in one row, the mould cabinet on the wall beside them, then the trim bench', holds: ['storage_rack', 'fabricator', 'workbench'] },
    { name: 'Sheet line (flat work)', where: 'the right side, front to back: two cutting tables under their cutter bridges, then the cabinet bench', holds: ['workbench', 'fabricator', 'robot_arm'] },
    { name: 'Aisle', where: 'a painted lane down the middle, from the near end to the test frame', holds: ['floor_marking'] },
    { name: 'Drying band', where: 'across both lines, the 3 m before the test frame: seal trees on the left, panel racks on the right, a fan on each wall', holds: ['storage_rack', 'fan_housing', 'floor_marking'] },
    { name: 'Fit check and finished goods', where: 'the last 3.6 m: the fit check and its rail with a shut door, then shelves on the left and the out pad on the right', holds: ['guard_rail', 'door', 'display_sheet', 'storage_rack', 'cargo_crate', 'floor_marking'] },
  ],
  room: { theme: 'cupola', depth: 'long', width: 'medium', ceiling: 'vault', light: 'troughs', floor: 'lanes', floorTone: 'terracotta', palette: 'rose', eye: 2.6, lens: 0.47, frame: 'round', centre: 0.5 },
  draw(K) {
    const { hw, Dp } = K, SEAL = '#8a5a3a', SHEET = '#f3ead9', CRATE = '#c9a77c';
    const xL = -(hw * 0.5 - 0.1), xR = hw * 0.5 + 0.1;   // the centre line of the seal line and of the sheet line
    const zT = Dp - 3.6;                                  // the fit check: its rail and its shut door
    const zD = zT - 3.1;                                  // the drying band: the last station before the fit check
    const zBn = zD - 2.1;                                 // the two benches (1 m deep), 1.1 m before the drying band
    const zC2 = 5.8 + (zBn - 7.5) / 2;                    // the second cutting table: half way between the first table and the bench

    // ---- 1. The way in (open), order counter and stock ----
    K.door('door', 0, 0, 2.0);
    K.counter('reception_desk', -hw * 0.55, 0.9, 2.0, { label: 'ORDERS' });
    K.sideScreen('display_sheet', -1, 0.7, 1.7, 1.0, 2.6);                 // the order board: number and step, never a name
    K.rack('storage_rack', hw - 2.9, hw - 0.7, 0.8, 1.5, { depth: 0.9 });  // full sheets, lying flat in a low rack, their ends toward the door
    K.sign('SHEET', hw - 2.2, 1.85, 0.75);
    // Both side walls stay clear from z 1.8 to 6: the room's own side hatch is on one of them, somewhere in that stretch.

    // ---- 2. The aisle between the two lines ----
    K.mark('floor_marking', [[-0.8, 0.7], [0.8, 0.7], [0.8, zT - 0.3], [-0.8, zT - 0.3]], { style: 'line' });

    // ---- 3. Seal line (left): a large press, the compound tank, a small press, all in one row; the mould cabinet; the trim bench ----
    const zP1 = 4.4, zP2 = zC2 + 0.85, zTank = (zP1 + zP2) / 2;
    const press = (z, r) => {
      K.cyl('fabricator', xL, z, r, 0, 0.8, { band: true });               // the lower mould plate
      for (const s of [-1, 1]) K.pipe('fabricator', [xL + s * (r - 0.08), 0.8, z], [xL + s * (r - 0.08), 1.45, z], 4);   // two guide posts
      K.cyl('fabricator', xL, z, r, 1.45, 1.75);                           // the upper mould plate
      K.cyl('fabricator', xL, z, 0.2, 1.75, 2.2, { band: true });          // the ram that closes the mould
    };
    press(zP1, 0.75);
    press(zP2, 0.55);
    K.tank('fabricator', xL, zTank, 0.45, 2.2);                            // seal compound for both presses, between them
    K.pipe('fabricator', [xL, 2.15, zP1], [xL, 2.15, zP2], 3);             // the feed line from the tank to both rams
    K.sign('SEAL PRESS', xL, 3.0, zP1);
    K.wallUnit('storage_rack', -1, 6.0, 1.4, { style: 'cabinet', tall: true });   // the seal moulds, one for each hatch size
    K.sign('MOULDS', -(hw - 1.9), 2.45, 6.0);
    K.table('workbench', xL, zBn, 2.2, 1.0);                               // a pressed seal is trimmed and measured here
    K.sign('TRIM', xL + 0.6, 1.25, zBn);

    // ---- 4. Sheet line (right): two cutting tables, each under a cutter bridge, then the cabinet bench; two arms ----
    const cutter = (z, w, dep, xHead) => {
      K.table('workbench', xR, z, w, dep);
      const zb = z + dep * 0.62, half = w / 2 + 0.12;
      for (const s of [-1, 1]) K.box('fabricator', xR + s * half - 0.07, xR + s * half + 0.07, 0, 1.25, zb - 0.1, zb + 0.1, { detail: false });   // the bridge's legs
      K.box('fabricator', xR - half - 0.07, xR + half + 0.07, 1.25, 1.45, zb - 0.1, zb + 0.1, { edge: true, detail: false });                  // the bridge beam
      K.box('fabricator', xR + xHead - 0.14, xR + xHead + 0.14, 0.9, 1.25, zb - 0.16, zb + 0.16, { edge: true, detail: false });               // the cutting head
      return zb;
    };
    const zb1 = cutter(3.0, 2.0, 2.8, -0.45);                              // full sheets: panels and cabinet sides
    cutter(zC2, 1.8, 1.7, 0.3);                                            // small work: covers
    K.arm('robot_arm', xR - 1.45, 3.6, -1);                                // stands on the aisle side and lifts a full sheet onto the first table
    K.sign('CUTTER', xR, 1.72, zb1);
    K.table('workbench', xR, zBn, 2.0, 1.0);                               // cut panels are edge-coated and joined into a cabinet here
    K.arm('robot_arm', xR - 1.45, zBn + 0.5, -1);                          // holds the cabinet square
    K.sign('CABINETS', xR, 2.3, zBn);

    // ---- 5. Drying band: seal trees (left), low panel racks (right), a fan on each wall ----
    for (const s of [-1, 1]) {
      K.wallUnit('fan_housing', s, zD - 0.15, 2.6, { style: 'turbine' });
      K.mark('floor_marking', [[s * 1.3, zD - 0.3], [s * (hw - 0.6), zD - 0.3], [s * (hw - 0.6), zD + 2.6], [s * 1.3, zD + 2.6]], { style: 'dash' });
    }
    for (const x of [-2.2, -(hw - 2.15)]) for (const dz of [0.45, 1.85]) {   // four trees: a post with four round tiers, seals lying on each
      const z = zD + dz;
      K.cyl('storage_rack', x, z, 0.07, 0, 1.6);
      for (const y of [0.45, 0.8, 1.15, 1.5]) K.cyl('storage_rack', x, z, 0.42, y, y + 0.07, { color: SEAL });
    }
    K.sign('SEALS DRYING', xL, 2.3, zD + 0.45);
    for (let r = 0; r < 2; r++) {                                            // two slotted racks: a base, two end posts, a top rail, panels on edge
      const z = zD + r * 1.6, x0 = 1.7, x1 = hw - 1.8;
      K.box('storage_rack', x0, x1, 0, 0.2, z, z + 0.7, { detail: false });
      for (const x of [x0, x1]) K.pipe('storage_rack', [x, 0.2, z + 0.35], [x, 1.3, z + 0.35], 3);
      K.pipe('storage_rack', [x0, 1.3, z + 0.35], [x1, 1.3, z + 0.35], 3);
      for (let x = x0 + 0.22, i = 0; x < x1 - 0.15; x += 0.3, i++) {
        if (K.rnd('slot' + r + ':' + i) > 0.9) continue;                     // a slot that is empty just now
        K.box('storage_rack', x - 0.03, x + 0.03, 0.2, 0.85 + 0.35 * K.rnd('panel' + r + ':' + i), z + 0.05, z + 0.65, { color: SHEET, detail: false });
      }
    }
    K.sign('PANELS DRYING', xR, 2.65, zD);

    // ---- 6. Fit check: a shut door across the aisle; a rail on both sides makes it the only way through ----
    K.sign('FIT CHECK', 0, 2.35, zT - 0.14);
    for (const s of [-1, 1]) K.rail('guard_rail', s * 1.3, zT, s * (hw - 0.6), zT);
    K.door('door', 0, zT, 2.4, 2.6, { closed: true });
    K.screen('display_sheet', 1.5, 2.5, 1.15, 1.95, zT - 0.02);              // the fit reading: closed tight, or back to the line

    // ---- 7. Finished goods: shelves for seals and covers (left), packed crates on the out pad (right) ----
    K.wallUnit('storage_rack', -1, zT + 0.6, 1.4, { style: 'cabinet', tall: true });
    K.rack('storage_rack', -(hw - 0.5), -hw * 0.36, Dp - 1.2, 2.0);
    K.sign('FINISHED', -hw * 0.5, 3.0, Dp - 1.2);
    K.mark('floor_marking', [[1.6, zT + 0.6], [hw - 0.6, zT + 0.6], [hw - 0.6, Dp - 0.4], [1.6, Dp - 0.4]], { style: 'dash' });
    for (const y of [0, 0.9]) K.box('cargo_crate', hw - 3.4, hw - 2.3, y, y + 0.9, Dp - 1.6, Dp - 0.6, { color: CRATE });
    K.box('cargo_crate', hw - 2.1, hw - 1.0, 0, 0.9, Dp - 1.6, Dp - 0.6, { color: CRATE });
    K.box('cargo_crate', hw - 1.9, hw - 0.8, 0, 1.8, zT + 0.9, zT + 1.8, { color: CRATE });   // a crated cabinet
    K.sign('GOODS OUT', hw * 0.62, 3.1, Dp - 0.14);
  },
});

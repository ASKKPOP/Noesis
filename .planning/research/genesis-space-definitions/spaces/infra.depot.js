// Spares and Logistics Depot: spares that are kept ready stand in bays along both walls, because that is where the
// feed lines are; freight crates need no feed, so they stand in four lanes in the middle, under the crane. Crews swap
// a module at the front and never pass the rail; they come in at an open door at the near end, and keepers pass the rail
// at a shut door in the left aisle. Freight comes and goes through two shut doors in the far wall.
SPACE('infra.depot', {
  name: 'Spares and Logistics Depot',
  purpose: 'The station\'s store of swap-ready spares and its freight node. It keeps life support units, battery banks and server racks plugged in and tested, so a failed one can be swapped at once, and it sorts the crates that come from the hub\'s Freight berths. It sells nothing, repairs nothing, and never holds keys or money.',
  users: 'A desk clerk, a store keeper and a crane keeper (Nous) who work here; crews from the air, power and compute rooms of the infrastructure wing, who come to swap a failed module for a ready one; freight carriers from the hub, who use the two freight doors in the far wall.',
  needs: [
    { need: 'A crew says which module failed and books its spare', object: 'reception_desk', why: 'One desk between the near end and the rail: every swap is booked here before a load moves.' },
    { need: 'A crew sees where it comes in, and where the floor and the freight line are closed to it', object: 'door', why: 'An open pressure door in the middle of the near end is the way in; a shut door in the rail, in the left aisle, is the keepers\' way onto the floor; two shut freight doors in the far wall, one at each freight pad, lead to the hub.' },
    { need: 'A crew sees what is ready before it asks, and the keeper reads a test', object: 'display_sheet', why: 'A stock board at the near end counts the ready spares of each kind, never who drew one; a readout on the test bench shows the module under test.' },
    { need: 'A failed air unit can be replaced at once', object: 'life_support_unit', why: 'Spare life support units stand primed in their own bays on the right wall; a new one hangs on the crane, on its way into the empty slot.' },
    { need: 'A dead power bank can be replaced at once', object: 'battery_bank', why: 'Spare battery banks stand charged in bays on the left wall; a fresh one waits on the READY pad and the dead one stands on the OLD pad.' },
    { need: 'A failed compute rack can be replaced at once', object: 'server_rack', why: 'Spare server racks stand powered in bays on the left wall; one more stands at the test bench.' },
    { need: 'A spare works the moment it is fitted', object: 'pipe_run', why: 'A pipe run is a feed line: one runs above each wall of bays and drops a lead to every slot, so banks stay charged, racks stay powered and air units stay primed. A thin lead joins the test bench to the module under test.' },
    { need: 'Freight for the wing waits in order, and a dead module leaves packed', object: 'cargo_crate', why: 'All freight travels in closed crates: they stand in four lanes in the middle of the room, one lane for each place they go to.' },
    { need: 'A module too heavy to carry reaches any bay, lane or pad', object: 'gantry_crane', why: 'A rail high on each side wall, a bridge beam across the room and a hoist under it: the crane covers the whole floor.' },
    { need: 'Everyone sees where a module belongs and where loads move', object: 'floor_marking', why: 'Paint on the deck: a dashed slot for every bay (an empty slot means its spare is out), the two swap pads, the four crate lanes, the crane\'s way down each aisle and a freight pad at each end of the far wall.' },
    { need: 'No module goes into a bay or out to a crew untested', object: 'workbench', why: 'One test bench between the two freight pads: each new or returned module is plugged in and checked there before it is stored or crated.' },
    { need: 'Nobody walks under a hanging load', object: 'guard_rail', why: 'A rail across the room keeps crews at the front: it has a shut door for staff, and an opening where the crane brings loads to the swap pads. A second rail fences the pads from the desk side.' },
  ],
  zones: [
    { name: 'Front desk', where: 'the first 4.7 m of the room, on the left, up to the staff door in the rail; the open door in the middle of the near end, and the deck behind it kept clear for a crew that carries a module in', holds: ['door', 'reception_desk', 'display_sheet'] },
    { name: 'Swap dock', where: 'the first 4.7 m of the room, on the right: the OLD pad, the READY pad and the striped strip where the crane comes in', holds: ['floor_marking', 'battery_bank', 'guard_rail'] },
    { name: 'Module bays', where: 'both side walls behind the rail: power banks and compute racks on the left, air units on the right, each in its own slot under a feed line', holds: ['battery_bank', 'server_rack', 'life_support_unit', 'pipe_run', 'floor_marking'] },
    { name: 'Crate stacks', where: 'the middle of the room behind the rail: four lanes, sorted by where the freight goes', holds: ['cargo_crate', 'floor_marking'] },
    { name: 'Crane ways', where: 'the two aisles between the bays and the crates, and the whole room overhead', holds: ['gantry_crane', 'floor_marking', 'life_support_unit'] },
    { name: 'Freight line', where: 'the last 4.5 m: a freight pad before each shut freight door in the far wall, with the test bench between them', holds: ['door', 'floor_marking', 'cargo_crate', 'workbench', 'server_rack', 'display_sheet', 'pipe_run'] },
  ],
  room: { theme: 'pewter', depth: 'long', width: 'wide', ceiling: 'vault', light: 'troughs', floor: 'tiles', floorTone: 'cream', palette: 'indigo', eye: 2.6, lens: 0.4, frame: 'octa', centre: 0.5 },
  draw(K) {
    const { hw, Dp } = K;
    const CRATE = '#c9a77c', BATT = '#d6c2a2', RACK = '#e2d4bd', LSU = '#f1e9dc';
    const rect = (x0, x1, z0, z1) => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];

    const xi = 2.45;                              // half the width of the crate lanes in the middle
    const xf = hw - 1.5;                          // the front face of a module that stands in a wall bay
    const xa = (xi + xf) / 2;                     // the centre of each aisle: the crane carries modules along it
    const zR = 4.7;                               // the rail: crews stay on the near side of it
    const zB0 = 6.0, zB1 = Dp - 3.6, L = zB1 - zB0;   // the bays along both walls
    const yr = K.yv - 0.15;                       // the crane's rails, just under the curve of the ceiling
    const yh = 2.85;                              // the feed lines above the bays

    // ---- 1. The way in, open; the front desk (left): book the swap; the stock board on the wall beside the door ----
    K.door('door', 0, 0, 2.0);
    K.counter('reception_desk', -hw * 0.5, 2.4, 2.2, { label: 'SPARES' });
    K.sideScreen('display_sheet', -1, 0.7, 2.0, 1.4, 2.7);
    K.sign('IN STOCK', -(hw - 0.2), 2.95, 1.35);

    // ---- 2. Swap dock (right): the dead module is set on OLD, the ready one is taken from READY ----
    const xr = xa - 0.95, xo = xa + 0.95;
    K.mark('floor_marking', rect(xr - 0.8, xr + 0.8, 1.1, 3.1), { style: 'dash' });
    K.mark('floor_marking', rect(xo - 0.8, xo + 0.8, 1.1, 3.1), { style: 'dash' });
    K.box('battery_bank', xr - 0.65, xr + 0.65, 0, 2.2, 1.6, 2.5, { color: BATT, edge: true });   // charged, ready to go
    K.box('battery_bank', xo - 0.65, xo + 0.65, 0, 2.2, 1.6, 2.5, { color: '#b3a084' });          // the dead one, handed in
    K.sign('READY', xr, 2.5, 1.6);
    K.sign('OLD', xo, 2.5, 1.6);
    K.mark('floor_marking', rect(xa - 1.0, xa + 1.0, 3.4, zR), { style: 'line' });                // where the crane comes in
    for (let k = 0; k < 3; k++) { const xs = xa - 1.0 + k * 0.55; K.mark('floor_marking', [[xs, 3.45], [xs + 0.3, 3.45], [xs + 0.9, zR - 0.05], [xs + 0.6, zR - 0.05]], { style: 'fill' }); }
    K.rail('guard_rail', xa - 1.95, 1.3, xa - 1.95, zR);                                          // the dock is fenced from the desk side

    // ---- 3. The rail across the room: a shut staff door in the left aisle, an open load gap where the crane's way meets
    //      the dock (a door frame there would stand in the hanging load's path) ----
    K.rail('guard_rail', -(hw - 0.6), zR, -(xa + 0.6), zR);
    K.door('door', -xa, zR, 1.2, 2.2, { closed: true });                                           // keepers only
    K.rail('guard_rail', -(xa - 0.6), zR, xa - 1.0, zR);
    K.rail('guard_rail', xa + 1.0, zR, hw - 0.6, zR);
    K.sign('CRANE FLOOR', 0, 1.4, zR);

    // ---- 4. Module bays: every slot has its mark on the deck and its lead from the feed line ----
    for (const s of [-1, 1]) {
      K.pipe('pipe_run', [s * (hw - 0.1), yh, zB0 - 0.3], [s * (hw - 1.05), yh, zB0 - 0.3], 5);   // the feed comes out of the wall
      K.pipe('pipe_run', [s * (hw - 1.05), yh, zB0 - 0.3], [s * (hw - 1.05), yh, zB1], 5);
    }
    // left wall: three power banks, then three compute racks (slot 2 is empty: its bank is on the READY pad)
    const pL = (L - 0.7) / 6;
    for (let i = 0; i < 6; i++) {
      const z = zB0 + i * pL + (i >= 3 ? 0.7 : 0), len = pL - 0.12;
      K.mark('floor_marking', rect(-(hw - 0.55), -(xf - 0.25), z - 0.04, z + len + 0.04), { style: 'dash' });
      if (i !== 1) K.wallUnit(i < 3 ? 'battery_bank' : 'server_rack', -1, z, len, { style: i < 3 ? 'battery' : 'rack' });
      K.pipe('pipe_run', [-(hw - 1.05), yh, z + len / 2], [-(hw - 1.05), 2.2, z + len / 2], 3);
    }
    K.sign('POWER', -(hw - 1.05), 2.5, zB0);
    K.sign('COMPUTE', -(hw - 1.05), 2.5, zB0 + 3 * pL + 0.7);
    // right wall: five air unit slots (slot 3 is empty: the crane is bringing its new unit)
    const pR = L / 5, lenR = Math.min(1.6, pR - 0.3);
    for (let i = 0; i < 5; i++) {
      const z = zB0 + i * pR;
      K.mark('floor_marking', rect(xf - 0.25, hw - 0.55, z - 0.04, z + lenR + 0.04), { style: 'dash' });
      if (i !== 2) K.wallUnit('life_support_unit', 1, z, lenR, { style: 'lsu' });
      K.pipe('pipe_run', [hw - 1.05, yh, z + lenR / 2], [hw - 1.05, 2.6, z + lenR / 2], 3);
    }
    K.sign('AIR', xf, 2.35, zB0);

    // ---- 5. Crate stacks: four lanes in the middle, one for each place the freight goes to ----
    const zI0 = 5.9, zI1 = Dp - 5.4, nI = Math.floor((zI1 - zI0 + 0.25) / 1.25);
    const lanes = [
      ['TO AIR', -1.95, [1, 2, 2, 0, 1, 2, 1]],
      ['TO POWER', -0.65, [1, 1, 0, 2, 2, 1, 2]],
      ['TO COMPUTE', 0.65, [0, 1, 2, 1, 0, 2, 2]],
      ['TO HUB', 1.95, [1, 0, 0, 1, 2, 0, 1]],     // dead modules, crated, on their way back
    ];
    lanes.forEach(([label, x, high], l) => {
      K.mark('floor_marking', rect(x - 0.6, x + 0.6, zI0 - 0.15, zI1 + 0.1), { style: 'line' });
      for (let i = 0; i < nI; i++) for (let lv = 0; lv < high[i]; lv++) {
        const d = 0.05 * K.rnd('crate' + l + ':' + i + ':' + lv), z = zI0 + i * 1.25;
        K.box('cargo_crate', x - 0.5 + d, x + 0.5 - d, lv * 0.92, lv * 0.92 + 0.9, z, z + 1.0, { color: CRATE, detail: lv === 0 });
      }
      K.sign(label, x, l % 2 ? 2.6 : 2.15, zI0 - 0.15);
    });

    // ---- 6. Crane ways and the crane: modules travel along the aisles, hung just clear of the deck ----
    K.mark('floor_marking', rect(-(xa + 1.0), -(xa - 1.0), zR + 0.3, zB1 + 0.3), { style: 'line' });
    K.mark('floor_marking', rect(xa - 1.0, xa + 1.0, zR, zB1 + 0.3), { style: 'line' });
    for (const s of [-1, 1]) K.pipe('gantry_crane', [s * (hw - 0.3), yr, 0.9], [s * (hw - 0.3), yr, Dp - 0.6], 6);   // the two rails
    const zc = zB0 + 2 * pR + lenR / 2;                                                           // level with the empty air slot
    K.box('gantry_crane', -(hw - 0.3), hw - 0.3, yr - 0.1, yr + 0.1, zc - 0.18, zc + 0.18, { edge: true, detail: false });   // the bridge
    K.box('gantry_crane', xa - 0.35, xa + 0.35, yr - 0.4, yr - 0.1, zc - 0.32, zc + 0.32, { detail: false });                 // the hoist
    K.pipe('gantry_crane', [xa, yr - 0.4, zc], [xa, yr - 0.55, zc], 2);
    K.box('life_support_unit', xa - 0.45, xa + 0.45, yr - 2.75, yr - 0.55, zc - 0.65, zc + 0.65, { color: LSU, edge: true }); // the new air unit, on the hook

    // ---- 7. Freight line: freight in on the left, freight out on the right, each through a shut door in the far wall;
    //      the test bench between them ----
    const xd = hw * 0.72;
    for (const s of [-1, 1]) {
      const c = s * xd;
      K.door('door', c, Dp - 0.05, 2.0, 2.2, { closed: true });                                    // the freight door to the hub
      K.sign(s < 0 ? 'FROM HUB' : 'TO HUB', c, 2.9, Dp - 0.3);
      K.mark('floor_marking', rect(c - 1.0, c + 1.0, Dp - 2.9, Dp - 0.5), { style: 'fill' });     // the set-down pad
    }
    K.box('cargo_crate', -xd - 0.9, -xd, 0, 0.9, Dp - 2.5, Dp - 1.6, { color: CRATE });           // just in from the hub
    K.box('cargo_crate', -xd + 0.05, -xd + 0.95, 0, 0.9, Dp - 2.3, Dp - 1.4, { color: CRATE });
    K.box('cargo_crate', -xd - 0.85, -xd - 0.05, 0.92, 1.72, Dp - 2.45, Dp - 1.65, { color: CRATE, detail: false });
    K.box('cargo_crate', xd - 0.5, xd + 0.5, 0, 0.9, Dp - 2.2, Dp - 1.2, { color: CRATE });       // a dead module, crated, going back
    K.table('workbench', 0, Dp - 4.4, 2.6, 1.1);
    K.screen('display_sheet', -1.2, -0.1, 0.85, 1.55, Dp - 3.35);                                 // the test readout, on the bench
    K.sign('TEST', -0.65, 1.85, Dp - 3.35);
    K.box('server_rack', 0.2, 1.5, 0, 2.2, Dp - 2.6, Dp - 1.7, { color: RACK, edge: true });      // the module under test
    K.pipe('pipe_run', [0.7, 0.82, Dp - 3.4], [0.85, 1.5, Dp - 2.6], 2);                          // the test lead
  },
});

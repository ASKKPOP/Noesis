// Robot Cell Hall: eight fenced robot cells on one aisle, rented by the job. The plan is the job's path:
// come in at the open door and book at the counter -> stock on the dock -> carried overhead to a cell -> made behind a fence -> set down at the far end.
SPACE('mfg.robot_cells', {
  name: 'Robot Cell Hall',
  purpose: 'A hall of eight fenced robot cells that a Nous or a Group rents by the job. The renter brings a design and its stock, a cell\'s arm makes the station part, and the finished piece is handed back. The hall rents machine time only: it never owns a design and never holds a renter\'s keys or money.',
  users: 'A job clerk and a hall keeper (Nous) who work here, and the Nous and Groups (and their human owners) who rent a cell for one job and come to watch it being made.',
  needs: [
    { need: 'A renter books one cell for one job and is told which cell is free', object: 'reception_desk', why: 'One job counter at the near end, so nobody walks down the aisle before a cell is theirs.' },
    { need: 'A renter sees at once where it comes in, between the job counter and the stock dock', object: 'door', why: 'One pressure door at the near end stands open. The cells are fenced for safety and each opens on the aisle, so no door is shut.' },
    { need: 'A job\'s stock waits to be carried in, and its finished piece waits to be collected', object: 'cargo_crate', why: 'Stock comes and goes in closed crates: they stand on the dock at the near end and on the done pads at the far end.' },
    { need: 'Loads reach every cell without being pushed through the walkway', object: 'gantry_crane', why: 'A rail along each side wall, a bridge beam across the hall and a hoist under it: a crate travels above the fences and the arms.' },
    { need: 'A part is made the same way every time, for any design', object: 'robot_arm', why: 'One arm in each cell does the work; it is set up again for each new job.' },
    { need: 'The piece is held still while the arm works on it', object: 'workbench', why: 'One bench in each cell, under the arm\'s tool and in view of the aisle.' },
    { need: 'A job\'s stock and tool heads stay in its own cell', object: 'storage_rack', why: 'One rack on the hull wall of each cell, so one renter\'s parts never mix with the next cell\'s.' },
    { need: 'Nobody walks into a moving arm, and each job stays apart from the next', object: 'guard_rail', why: 'A rail fences every cell on its three open sides; the only way in is a 1.2 m opening on the aisle.' },
    { need: 'Everyone sees how far an arm can reach before it moves', object: 'light_ring', why: 'A ring of light in the deck round each arm marks its full reach; the aisle rail stands 1 m outside it.' },
    { need: 'A renter follows the job without going in, and anyone sees which cells are free', object: 'display_sheet', why: 'A glass monitor on each cell\'s fence shows that job\'s step; two boards on the far wall show free, busy or done for each cell, never whose job it is.' },
    { need: 'Walkers and loads know where to go and where to set down', object: 'floor_marking', why: 'Paint on the deck marks the walking lane, the stock dock and the two done pads.' },
    { need: 'One keeper watches all eight cells and can stop any arm at once', object: 'control_console', why: 'One console at the far end that faces back down the aisle, so every cell is in the keeper\'s view.' },
    { need: 'The clerk and the keeper stay at their posts through a long job', object: 'seat', why: 'One seat behind the job counter and one behind the console.' },
  ],
  zones: [
    { name: 'Job counter and stock dock', where: 'the first 2.8 m of the room: the counter on the left, the dock on the right', holds: ['door', 'reception_desk', 'seat', 'cargo_crate', 'floor_marking'] },
    { name: 'Central aisle', where: 'a 3 m lane down the middle, with the crane overhead', holds: ['floor_marking', 'gantry_crane', 'cargo_crate'] },
    { name: 'Eight fenced cells', where: 'both sides of the aisle, four cells a side, cells 1 to 4 on the left and 5 to 8 on the right', holds: ['guard_rail', 'robot_arm', 'workbench', 'storage_rack', 'light_ring', 'display_sheet'] },
    { name: 'Keeper\'s end', where: 'the last 3 m before the far wall', holds: ['control_console', 'seat', 'display_sheet', 'cargo_crate', 'floor_marking'] },
  ],
  room: { theme: 'champagne', depth: 'long', width: 'wide', ceiling: 'coffer', light: 'grid', floor: 'tiles', floorTone: 'walnut', palette: 'foundry', eye: 2.6, lens: 0.4, frame: 'pads', centre: 0.5 },
  draw(K) {
    const { hw, Dp } = K, crate = '#c9a77c';
    const xa = 1.5;                               // the aisle's half width: the cell fences stand here
    const zA = 2.8, zB = Dp - 3.0, p = (zB - zA) / 4; // the cells run from zA to zB, four deep
    const xb = xa + 2.2 + (hw - 6.6) * 0.5;       // an arm's base: its 1.2 m reach ring ends 1 m inside the aisle rail

    // 1. The way in (open), the job counter (left of it) and the stock dock (right of it).
    K.door('door', 0, 0, 2.0);
    K.counter('reception_desk', -hw * 0.55, 1.0, 2.0, { label: 'JOBS' });
    K.seat('seat', -hw * 0.55, 2.2);
    K.mark('floor_marking', [[2.2, 0.7], [hw - 0.6, 0.7], [hw - 0.6, 2.4], [2.2, 2.4]], { style: 'fill' });
    K.box('cargo_crate', 2.6, 3.6, 0, 0.9, 1.1, 2.0, { color: crate });
    K.box('cargo_crate', 3.9, 4.9, 0, 0.9, 1.1, 2.0, { color: crate });
    K.box('cargo_crate', 4.0, 4.8, 0.9, 1.6, 1.2, 1.9, { color: crate });
    K.box('cargo_crate', 5.1, 5.9, 0, 0.7, 1.2, 2.0, { color: crate });
    K.sign('STOCK IN', 4.4, 1.85, 1.2);

    // 2. The aisle: a painted walking lane; the crane's two rails on the side walls, high above the racks.
    K.mark('floor_marking', [[-0.9, 0.7], [0.9, 0.7], [0.9, zB + 0.5], [-0.9, zB + 0.5]], { style: 'line' });
    for (const s of [-1, 1]) K.pipe('gantry_crane', [s * (hw - 0.3), 3.05, 0.6], [s * (hw - 0.3), 3.05, Dp - 0.6], 6);

    // 3. Eight cells: a fence, an arm in its reach ring, a bench under the tool, a rack on the hull wall, a job monitor.
    for (let i = 0; i <= 4; i++) for (const s of [-1, 1]) K.rail('guard_rail', s * xa, zA + i * p, s * (hw - 0.3), zA + i * p);
    for (let i = 0; i < 4; i++) for (const s of [-1, 1]) {
      const z0 = zA + i * p, zc = z0 + p / 2, n = i + 1 + (s > 0 ? 4 : 0);
      K.rail('guard_rail', s * xa, z0 + 1.25, s * xa, z0 + p);                       // the aisle side; the first 1.2 m is the gate
      K.screen('display_sheet', s * xa, s * (xa + 1.1), 1.15, 1.95, z0 + 0.02);      // this job's step, on the near fence by the gate
      K.sign('CELL ' + n, s * (xa + 0.55), 2.2, z0);
      K.floorRing('light_ring', s * xb, zc, 1.2);                                    // how far the arm reaches
      K.arm('robot_arm', s * xb, zc, s);                                             // it reaches toward the aisle, over the bench
      K.table('workbench', s * (xb - 0.95), zc - 0.7, 1.0, 1.4);
      K.wallUnit('storage_rack', s, z0 + 0.5, p - 1.0, { style: 'rack' });
    }

    // The crane's bridge and hoist, bringing a crate over the fence into cell 7.
    const zh = zA + 2 * p + 0.65, xh = xa + 0.6;
    K.pipe('gantry_crane', [-(hw - 0.3), 3.05, zh], [hw - 0.3, 3.05, zh], 9);
    K.box('gantry_crane', xh - 0.3, xh + 0.3, 2.7, 3.0, zh - 0.3, zh + 0.3);
    K.pipe('gantry_crane', [xh, 2.7, zh], [xh, 2.55, zh], 2);
    K.box('cargo_crate', xh - 0.4, xh + 0.4, 1.95, 2.55, zh - 0.4, zh + 0.4, { color: crate });

    // 4. Keeper's end: the console faces back down the aisle; a board and a done pad for each side's four cells.
    K.desk('control_console', 0, Dp - 2.0, 2.2);
    K.seat('seat', 0, Dp - 0.8);
    for (const s of [-1, 1]) {
      K.backScreen('display_sheet', s * hw * 0.34, s * hw * 0.86, 1.3, 3.1);
      K.sign(s < 0 ? 'CELLS 1-4' : 'CELLS 5-8', s * hw * 0.6, 3.3, Dp - 0.14);
      K.mark('floor_marking', [[s * 2.0, Dp - 2.3], [s * (hw - 0.6), Dp - 2.3], [s * (hw - 0.6), Dp - 0.5], [s * 2.0, Dp - 0.5]], { style: 'fill' });
      K.sign('DONE', s * hw * 0.6, 1.1, Dp - 0.14);
    }
    K.box('cargo_crate', -(hw - 1.0), -(hw - 2.0), 0, 0.9, Dp - 1.9, Dp - 1.0, { color: crate });
    K.box('cargo_crate', -(hw - 2.3), -(hw - 3.2), 0, 0.8, Dp - 1.8, Dp - 1.0, { color: crate });
    K.box('cargo_crate', hw - 2.2, hw - 1.1, 0, 0.9, Dp - 1.9, Dp - 1.0, { color: crate });
  },
});

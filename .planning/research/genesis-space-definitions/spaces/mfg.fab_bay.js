// Fabrication Bay: six numbered machine bays on a truss grid, rented by the hour. The plan is a rental's path:
// come in at the open door, book at the counter and proof the program -> pass a shut door in the rail -> walk an aisle to the bay -> set up at the bench,
// run from the console outside the hazard zone -> stock comes from the racks at the far wall by the crane over the grid.
// The bays are not rooms: each is the space between four truss columns, so bays can be joined or split without walls.
SPACE('mfg.fab_bay', {
  name: 'Fabrication Bay',
  purpose: 'A hall of six numbered machine bays that a Nous or a Group rents by the hour when a job needs a machine for a while: four bays cut a part from stock, two run multi-process jobs tended by an arm. It rents machine time only and never owns a design or holds a renter\'s keys or money.',
  users: 'A bay clerk Nous who books the bays, and a hall keeper Nous who sets up the machines and runs the crane; the Nous and Groups (and their human owners) who rent a bay for a few hours.',
  needs: [
    { need: 'A renter books a bay for a stretch of hours and is told which bay is its own', object: 'reception_desk', why: 'One counter at the near end hands out bay time, so nobody walks into the bay hall before a bay is booked. The renter pays from its own wallet; the counter holds no money.' },
    { need: 'Anyone sees which bays are free, running or about to free up', object: 'display_sheet', why: 'A glass board behind the counter shows each bay number with its state and the time left, never whose job it is.' },
    { need: 'A Nous sees where it comes in, and that the bay hall is closed to visitors who are not renting', object: 'door', why: 'A pressure door at the near end, between the counter and the proof consoles, stands open. A shut door stands in each of the two aisle openings of the front zone\'s back rail; a renter passes one to reach its bay.' },
    { need: 'A renter tries its program before its time starts, then runs and stops the machine from a safe spot', object: 'control_console', why: 'Two proof consoles in the front zone run the job on a model of the machine first. In each bay a console stands at the front, outside the hazard zone, and holds the stop control.' },
    { need: 'Bays can be marked out, joined or split without building walls', object: 'truss_column', why: 'A truss column is a lattice post. A grid of them stands at the bay corners and carries the overhead beams, so a bay is simply the space between four columns.' },
    { need: 'Everyone sees where a bay ends, where a machine can hurt, and where to walk', object: 'floor_marking', why: 'Paint on the deck: a dashed outline round each bay, a filled hazard zone round each machine, the two long aisles and the cross aisle, and the pad where stock is set down.' },
    { need: 'Visitors who are not renting stay out of the bays, and nobody walks into a moving arm', object: 'guard_rail', why: 'A rail across the room closes the front zone, with a shut door at each aisle. In the two multi-process bays a rail fences the arm and the machine, with a 1 m opening.' },
    { need: 'Material is cut away to shape, or one piece goes through several steps in one setup', object: 'fabricator', why: 'Each bay holds one machine: a mill, a turning lathe, a plate cutter and a five-axis mill cut away; in bays 4 and 6 a closed machine mills, prints and measures in one setup.' },
    { need: 'Stock is clamped in its holder before the run, and the finished piece is measured after it', object: 'workbench', why: 'A setup bench at the front of every bay, beside its console. In the multi-process bays a pallet stand inside the fence is where the arm picks up and sets down the work.' },
    { need: 'A multi-process job runs for hours without anyone inside the fence', object: 'robot_arm', why: 'In bays 4 and 6 an arm loads the machine from the pallet stand and unloads it, so the renter can leave the job running and watch from the console.' },
    { need: 'Chips and dust from cutting do not drift through the hall', object: 'fan_housing', why: 'A duct from each machine runs under the truss to a main duct on each side wall, which ends in an extraction fan at the far end.' },
    { need: 'Heavy bar and plate reach any bay without being carried through the aisles', object: 'gantry_crane', why: 'Rails on both side walls carry a bridge above the truss grid; its hoist lowers stock straight down into a bay between the beams.' },
    { need: 'Stock waits until a job needs it, and a renter\'s own stock is kept apart', object: 'storage_rack', why: 'Two stock racks across the far wall, bar on the left and plate on the right, with a shelf for each bay number; the crane picks from them.' },
  ],
  zones: [
    { name: 'Front zone (no hazard)', where: 'the first 4.5 m of the room: the counter and its board on the left, two proof consoles on the right, a rail with a shut door at each aisle at its back', holds: ['door', 'reception_desk', 'display_sheet', 'control_console', 'guard_rail', 'floor_marking'] },
    { name: 'Bay grid', where: 'the middle of the room: six bays in two rows of three between truss columns, with an aisle on each side of the middle bays and one aisle across', holds: ['truss_column', 'fabricator', 'control_console', 'workbench', 'robot_arm', 'guard_rail', 'floor_marking', 'fan_housing', 'gantry_crane'] },
    { name: 'Stock end', where: 'the last 3 m: stock racks against the far wall, a set-down pad between them, an extraction fan on each side wall', holds: ['storage_rack', 'floor_marking', 'fan_housing', 'gantry_crane'] },
  ],
  room: { theme: 'champagne', depth: 'long', width: 'wide', ceiling: 'coffer', light: 'grid', floor: 'tiles', floorTone: 'terracotta', palette: 'foundry', eye: 2.6, lens: 0.34, frame: 'octa', centre: 0.5 },
  draw(K) {
    const { hw, Dp } = K;
    const ytr = 2.7;                                   // the truss grid's top beams
    const yd = 2.5;                                    // extraction ducts, hung just under the truss
    const yc = Math.min(K.yv, 3.6) - 0.15;             // the crane runs above the truss
    const xc = 1.7, xs = 3.0;                          // middle bays reach |x| 1.7; side bays start at |x| 3.0 (1.3 m aisles between)
    const zA = 5.0, zB = Dp - 3.0;                     // the bay grid runs from zA to zB
    const p = (zB - zA - 1.3) / 2, zX = zA + p;        // two rows of bays, a 1.3 m cross aisle from zX
    const xsb = (xs + hw) / 2, bws = (hw - xs) / 2;    // a side bay's centre and half width
    const zR = zA - 0.45;                              // the rail that closes the front zone
    const rect = (x0, z0, x1, z1) => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
    const ducts = [];                                  // [x, top of hood, z, wall side]

    // ---- 1. Front zone: the way in (open), book at the counter (left), proof the program (right), then a rail with two shut doors ----
    K.door('door', 0, 0, 2.0);
    K.counter('reception_desk', -hw * 0.55, 0.9, 2.2, { label: 'BAY HIRE' });
    K.screen('display_sheet', -hw + 0.5, -hw * 0.3, 1.3, 2.7, 2.4);          // the bay board: number, state, time left
    K.sign('BAYS 1-6', -hw * 0.65, 2.85, 2.4);
    for (const x of [hw - 1.6, hw - 3.3]) K.desk('control_console', x, 1.4, 1.4);   // proof consoles
    K.sign('PROOF', hw - 2.45, 1.75, 1.4);
    K.rail('guard_rail', -(hw - 0.3), zR, -xs, zR);
    K.rail('guard_rail', -xc, zR, xc, zR);
    K.rail('guard_rail', xs, zR, hw - 0.3, zR);
    for (const s of [-1, 1]) K.door('door', s * (xc + xs) / 2, zR, xs - xc, 2.6, { closed: true });   // one in each aisle opening
    K.sign('BAY HALL', 0, 1.3, zR);

    // ---- 2. Aisles: two along the room (through the doors), one across between the rows ----
    for (const s of [-1, 1]) K.mark('floor_marking', rect(s * (xc + 0.05), zR, s * (xs - 0.05), zB), { style: 'line' });
    K.mark('floor_marking', rect(-(hw - 0.3), zX + 0.05, hw - 0.3, zX + 1.25), { style: 'line' });

    // ---- 3. The truss grid: a column at every bay corner, beams along and across, knee braces ----
    const colX = [-xs, -xc, xc, xs], colZ = [zA, zX, zX + 1.3, zB];
    for (const x of colX) for (const z of colZ) {
      K.box('truss_column', x - 0.14, x + 0.14, 0, ytr, z - 0.14, z + 0.14, { edge: true });
      const dz = (z === zA || z === zX + 1.3) ? 1 : -1;
      K.pipe('truss_column', [x, ytr - 0.6, z], [x, ytr, z + dz * 0.6], 3);
    }
    for (const x of colX) K.pipe('truss_column', [x, ytr, zA], [x, ytr, zB], 6);
    for (const z of colZ) K.pipe('truss_column', [-(hw - 0.2), ytr, z], [hw - 0.2, ytr, z], 6);

    // ---- 4. Six bays. a = the side of the bay its console stands on (toward the aisle for side bays) ----
    const bays = [
      { n: 1, x: -xsb, bw: bws, z0: zA, z1: zX, kind: 'mill', a: 1, d: -1 },
      { n: 2, x: 0, bw: xc, z0: zA, z1: zX, kind: 'lathe', a: -1, d: -1 },
      { n: 3, x: xsb, bw: bws, z0: zA, z1: zX, kind: 'cutter', a: -1, d: 1 },
      { n: 4, x: -xsb, bw: bws, z0: zX + 1.3, z1: zB, kind: 'multi', a: 1, d: -1 },
      { n: 5, x: 0, bw: xc, z0: zX + 1.3, z1: zB, kind: 'five', a: 1, d: 1 },
      { n: 6, x: xsb, bw: bws, z0: zX + 1.3, z1: zB, kind: 'multi', a: -1, d: 1 },
    ];
    const title = { mill: 'MILL', lathe: 'LATHE', cutter: 'CUTTER', multi: 'MULTI', five: '5-AXIS' };
    for (const b of bays) {
      const { x, bw, z0, z1, a } = b, zm0 = z0 + 1.75, zm1 = z1 - 0.45;   // the machine stands from zm0 to zm1
      K.mark('floor_marking', rect(x - bw + 0.15, z0 + 0.15, x + bw - 0.15, z1 - 0.15), { style: 'dash' });   // the bay
      K.mark('floor_marking', rect(x - bw + 0.3, zm0 - 0.2, x + bw - 0.3, z1 - 0.3), { style: 'fill' });     // the hazard zone
      K.sign('BAY ' + b.n + ' ' + title[b.kind], x, 2.45, z0);                                               // hangs from the cross beam
      K.desk('control_console', x + a * (bw - 0.65), z0 + 0.55, 1.0);    // run and stop, outside the hazard zone
      K.table('workbench', x - a * (bw - 0.65), z0 + 0.55, 1.0, 0.75);   // setup and measuring; 1.1 m walkway between them

      if (b.kind === 'mill') {
        K.box('fabricator', x - 1.0, x + 1.0, 0, 0.85, zm0 + 0.3, zm0 + 1.5);                  // the knee and saddle
        K.box('fabricator', x - 1.15, x + 1.15, 0.85, 0.95, zm0 + 0.35, zm0 + 1.45, { edge: true }); // the work table
        K.box('fabricator', x - 0.45, x + 0.45, 0, 2.1, zm0 + 1.5, zm0 + 2.3);                  // the column
        K.box('fabricator', x - 0.3, x + 0.3, 1.45, 2.0, zm0 + 0.85, zm0 + 1.5, { edge: true }); // the spindle head
        K.cyl('fabricator', x, zm0 + 1.9, 0.25, 2.1, 2.3, { band: true });                     // the spindle motor
        ducts.push([x, 2.0, zm0 + 1.1, b.d]);
      } else if (b.kind === 'lathe') {
        K.box('fabricator', x - 1.25, x + 1.25, 0, 0.9, zm0 + 0.5, zm0 + 1.5);                  // the base
        K.box('fabricator', x - 1.25, x - 0.7, 0.9, 1.75, zm0 + 0.55, zm0 + 1.45, { edge: true }); // the headstock
        K.box('fabricator', x + 0.75, x + 1.1, 0.9, 1.4, zm0 + 0.75, zm0 + 1.25);               // the tailstock
        K.box('fabricator', x - 0.15, x + 0.25, 0.9, 1.25, zm0 + 0.65, zm0 + 1.35);             // the carriage and tool post
        K.glass('fabricator', x - 1.25, zm0 + 0.45, x + 1.25, zm0 + 0.45, 0.8, 0.95);           // the chip shield
        K.box('fabricator', x - 0.7, x + 0.7, 1.95, 2.1, zm0 + 0.7, zm0 + 1.3);                 // the extraction hood
        ducts.push([x, 2.1, zm0 + 1.0, b.d]);
      } else if (b.kind === 'cutter') {
        K.box('fabricator', x - 1.2, x + 1.2, 0, 0.8, zm0, zm1 - 0.1, { edge: true });          // the cutting table, plate on it
        const zb = (zm0 + zm1) / 2;
        for (const s of [-1, 1]) K.box('fabricator', x + s * 1.32 - 0.07, x + s * 1.32 + 0.07, 0, 1.4, zb - 0.1, zb + 0.1);
        K.box('fabricator', x - 1.39, x + 1.39, 1.4, 1.6, zb - 0.1, zb + 0.1, { edge: true });  // the bridge
        K.box('fabricator', x + 0.16, x + 0.44, 1.0, 1.4, zb - 0.16, zb + 0.16, { edge: true }); // the cutting head
        ducts.push([x + 0.9, 0.8, zm1 - 0.2, b.d]);                                              // draws down through the table
      } else if (b.kind === 'five') {
        K.box('fabricator', x - 1.0, x + 1.0, 0, 0.85, zm0 + 0.3, zm0 + 1.2);                   // the base of the work zone
        K.box('fabricator', x - 1.0, x + 1.0, 0, 2.2, zm0 + 1.2, zm1, { edge: true });          // the column cabinet
        K.cyl('fabricator', x, zm0 + 0.75, 0.38, 0.85, 1.0, { band: true });                    // the tilting rotary table
        K.box('fabricator', x - 0.22, x + 0.22, 1.35, 2.0, zm0 + 0.6, zm0 + 1.2);               // the spindle
        K.box('fabricator', x - 1.0, x + 1.0, 2.2, 2.3, zm0 + 0.3, zm1);                        // the enclosure's top
        K.glass('fabricator', x - 1.0, zm0 + 0.3, x + 1.0, zm0 + 0.3, 1.35, 0.85);              // the front door
        for (const s of [-1, 1]) K.glass('fabricator', x + s * 1.0, zm0 + 0.3, x + s * 1.0, zm0 + 1.2, 1.35, 0.85);
        ducts.push([x, 2.3, zm0 + 1.6, b.d]);
      } else {                                                                                   // multi-process cell
        const w = -a, xm0 = x + w * (bw - 0.25), xm1 = x + w * (bw - 1.65);                      // the machine stands against the wall
        K.box('fabricator', Math.min(xm0, xm1), Math.max(xm0, xm1), 0, 2.2, zm0 + 0.6, zm1, { edge: true });   // 0.8 m clear inside the gate
        K.glass('fabricator', xm1, zm0 + 0.9, xm1, zm1 - 0.4, 1.3, 0.6);                        // the door the arm loads through
        K.arm('robot_arm', x + a * 0.1, zm0 + 1.2, a);                                          // reaches toward the machine
        K.table('workbench', x + a * (bw - 0.8), zm1 - 0.95, 0.9, 0.8);                         // the pallet stand
        const zf = zm0 - 0.2, zk = z1 - 0.2, xa = x + a * (bw - 0.2), xw = x + w * (bw - 0.2);
        K.rail('guard_rail', xw, zf, x + w * 0.5, zf);                                          // front, with a 1 m gate in the middle
        K.rail('guard_rail', x + a * 0.5, zf, xa, zf);
        K.rail('guard_rail', xa, zf, xa, zk);                                                   // aisle side
        K.rail('guard_rail', xa, zk, xw, zk);                                                   // back
        ducts.push([(xm0 + xm1) / 2, 2.2, (zm0 + zm1) / 2, b.d]);
      }
    }

    // ---- 5. Extraction: a duct from each machine to a main duct on its wall, ending in a fan at the far end ----
    for (const [x, y, z, s] of ducts) {
      K.pipe('fan_housing', [x, y, z], [x, yd, z], 4);
      K.pipe('fan_housing', [x, yd, z], [s * (hw - 0.9), yd, z], 4);
    }
    for (const s of [-1, 1]) {
      K.pipe('fan_housing', [s * (hw - 0.9), yd, zA + 1.0], [s * (hw - 0.9), yd, Dp - 2.3], 7);
      K.pipe('fan_housing', [s * (hw - 0.9), yd, Dp - 2.3], [s * (hw - 0.9), 2.2, Dp - 2.3], 7);
      K.wallUnit('fan_housing', s, Dp - 2.9, 1.2, { style: 'turbine' });
    }

    // ---- 6. The crane: rails on both side walls, a bridge above the truss, its hoist over the cross aisle ----
    for (const s of [-1, 1]) K.pipe('gantry_crane', [s * (hw - 0.3), yc, zA - 0.6], [s * (hw - 0.3), yc, Dp - 0.5], 6);
    const zh = zX + 0.65, xh = (xc + xs) / 2;
    K.box('gantry_crane', -(hw - 0.3), hw - 0.3, yc - 0.2, yc, zh - 0.15, zh + 0.15, { edge: true });
    K.box('gantry_crane', xh - 0.3, xh + 0.3, yc - 0.45, yc - 0.2, zh - 0.3, zh + 0.3);
    K.pipe('gantry_crane', [xh, yc - 0.45, zh], [xh, 2.15, zh], 2);
    K.box('gantry_crane', xh - 0.18, xh + 0.18, 1.95, 2.15, zh - 0.18, zh + 0.18);             // the hook block

    // ---- 7. Stock end: bar on the left, plate on the right, a set-down pad between (the hull camera stays in view) ----
    K.rack('storage_rack', -(hw - 0.3), -2.2, Dp - 1.1, 2.2, { depth: 0.8 });
    K.rack('storage_rack', 2.2, hw - 0.3, Dp - 1.1, 2.2, { depth: 0.8 });
    K.sign('BAR STOCK', -hw * 0.55, 2.45, Dp - 1.1);
    K.sign('PLATE STOCK', hw * 0.55, 2.45, Dp - 1.1);
    K.mark('floor_marking', rect(-1.7, zB + 0.4, 1.7, Dp - 0.4), { style: 'fill' });
    K.sign('SET DOWN', 0, 0.9, Dp - 0.5);
  },
});

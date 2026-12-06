// Repair and Rebuild Dock: the plan is one loop. A broken unit comes in at the open door, rides the crane down the centre
// over three lifters, is proven on the test stand at the far end, and comes back up the right wall to the out racks.
// Left of the lifters is hand work and spares; right of them is the machines and the way out.
SPACE('mfg.repair_dock', {
  name: 'Repair and Rebuild Dock',
  purpose: 'A service dock that keeps the station\'s equipment running. An operator brings in a broken pump, valve, tool or small craft; it is lifted, stripped, rebuilt with spare or newly made parts, proven on a test stand and handed back. It repairs only: it sells no new goods and never holds an owner\'s keys or money.',
  users: 'Repairer Nous and one intake clerk who work here, and the infrastructure operators (Nous and Groups, sometimes with their human owners) who bring a broken unit and come back for it.',
  needs: [
    { need: 'An owner hands in a broken unit and says what is wrong', object: 'reception_desk', why: 'One desk at the near end logs the fault and gives the unit a job number, so the owner never walks onto the dock floor.' },
    { need: 'Units wait safely before and after the work', object: 'cargo_crate', why: 'A unit travels and waits in a crate: broken ones on the intake pad, rebuilt ones sealed by the out racks.' },
    { need: 'An owner sees at once where it comes in, beside the intake desk', object: 'door', why: 'One pressure door at the near end, between the intake desk and the rebuilt-out rack, stands open. Nothing in the dock is private, so no door is shut.' },
    { need: 'Heavy units move without being carried', object: 'gantry_crane', why: 'A crane on two rails runs down the centre, from the intake pad over each lifter to the test stand.' },
    { need: 'A unit is held at working height and reached from every side', object: 'lifter', why: 'A lifting deck on four posts raises a pump, a valve bank or a small craft to the height the work needs.' },
    { need: 'The job is a real piece of station equipment', object: 'station_unit', why: 'The pump, craft or valve bank itself, shown on its lifter and on the test stand, so the room reads as what it mends.' },
    { need: 'A unit is opened and parts are fitted with precision', object: 'robot_arm', why: 'One arm beside each lifter, on the machine side, holds and turns the heavy pieces while the repairer works.' },
    { need: 'A repairer finds the fault and fits parts by hand', object: 'workbench', why: 'A bench beside each lifter, on the hand-work side, where small parts are laid out in order and checked.' },
    { need: 'Worn parts are swapped for good ones, and rebuilt units are stored until collected', object: 'storage_rack', why: 'Spares racks line the left wall next to the benches; the rebuilt-out rack stands at the near end on the right.' },
    { need: 'A part that is not in stock is made', object: 'fabricator', why: 'A fabricator at the far end of the spares wall makes the missing part from its design.' },
    { need: 'A rebuilt unit is proven before it leaves', object: 'control_console', why: 'A raised test pad under the end of the crane, and the console beside it that runs the unit under load.' },
    { need: 'Everyone can see which unit is at which step', object: 'display_sheet', why: 'Glass monitors show the job board at intake, the strip-down list at each bench and the test reading, by job number only.' },
    { need: 'A proven unit goes back to the near end without crossing the work', object: 'conveyor', why: 'A roller line along the right wall carries it from the test stand back to the out rack.' },
  ],
  zones: [
    { name: 'Intake', where: 'the first 3 m of the room: the desk on the left, the intake pad in the middle', holds: ['door', 'reception_desk', 'display_sheet', 'cargo_crate', 'gantry_crane'] },
    { name: 'Lifter bays', where: 'down the centre of the room, three in a row under the crane: a pump, a small craft, a valve bank', holds: ['lifter', 'station_unit', 'gantry_crane', 'robot_arm'] },
    { name: 'Hand-work and spares side', where: 'the left half, between the lifters and the left wall', holds: ['workbench', 'display_sheet', 'storage_rack', 'fabricator'] },
    { name: 'Test end', where: 'the last 4.2 m before the far wall', holds: ['control_console', 'station_unit', 'robot_arm', 'display_sheet', 'fabricator'] },
    { name: 'Return line and rebuilt-out', where: 'along the right wall, from the test end back to the near end', holds: ['conveyor', 'storage_rack', 'cargo_crate'] },
  ],
  room: { theme: 'terracotta', depth: 'long', width: 'wide', ceiling: 'vault', light: 'troughs', floor: 'lanes', floorTone: 'terracotta', palette: 'deepblue', eye: 2.6, lens: 0.4, frame: 'round', centre: 0.5 },
  draw(K) {
    const { hw, Dp } = K, crate = '#c9a77c';
    const xl = 1.6;                              // the lifters' half width: the spine of the room
    const xr = 1.85;                             // the crane's rails
    const yR = Math.min(K.yv - 0.2, 3.0);        // the rails' height
    const zA = 3.4, zT = Dp - 4.2;               // lifters run from zA; the test pad starts at zT
    const gap = 1.1, room = zT - gap - zA - 2 * gap;
    const L = [room * 0.3, room * 0.4, room * 0.3];   // the middle lifter is longer: it takes a small craft
    const xb = 3.5;                              // the centre of each hand-work bench (left)
    const xa = 2.9;                              // each lifter's arm (right)
    const xc0 = hw - 1.4, xc1 = hw - 0.6;        // the return conveyor along the right wall

    // 1. Intake: the way in (open), the desk on the left, the job board behind it, broken units in crates on the pad in the middle.
    K.door('door', 0, 0, 2.0);
    const xd = -(hw - 2.5);                      // the desk keeps 1 m clear of the crane post beside the pad
    K.counter('reception_desk', xd, 0.8, 2.2, { label: 'INTAKE' });
    K.screen('display_sheet', xd - 1.0, xd + 1.0, 1.5, 2.4, 1.9);
    K.box('cargo_crate', -1.1, -0.2, 0, 0.8, 1.2, 2.0, { color: crate });
    K.box('cargo_crate', 0.2, 1.1, 0, 0.6, 1.3, 2.1, { color: crate });
    K.box('cargo_crate', -0.9, 0.9, 0, 0.45, 2.3, 2.8, { color: crate });          // a long one: a valve run

    // 2. The crane: posts in the gaps between the lifters, rails from the intake pad to the test end.
    const zs = [1.0];
    let z = zA;
    const bays = L.map(len => { const b = { z0: z, len }; z += len + gap; return b; });
    for (const b of bays) zs.push(b.z0 + b.len + gap / 2);
    zs.push(Dp - 2.2);
    for (const s of [-1, 1]) {
      for (const zp of zs) K.box('gantry_crane', s * xr - 0.12, s * xr + 0.12, 0, yR, zp - 0.12, zp + 0.12, { detail: false });
      K.pipe('gantry_crane', [s * xr, yR, 1.0], [s * xr, yR, Dp - 2.2], 6);
    }
    const zh = 2.7, xh = 0;                      // the bridge is over the intake pad, lifting a crate toward lifter 1
    K.box('gantry_crane', -xr - 0.2, xr + 0.2, yR + 0.1, yR + 0.35, zh - 0.15, zh + 0.15, { edge: true, detail: false });
    K.box('gantry_crane', xh - 0.28, xh + 0.28, yR - 0.15, yR + 0.1, zh - 0.28, zh + 0.28, { detail: false });
    K.pipe('gantry_crane', [xh, yR - 0.15, zh], [xh, 2.0, zh], 2);
    K.box('cargo_crate', xh - 0.35, xh + 0.35, 1.3, 2.0, zh - 0.3, zh + 0.3, { color: crate });

    // 3. Three lifters down the centre, each at the height its unit needs; an arm on the right, a bench and spares on the left.
    const deckY = [1.1, 0.55, 0.95];
    bays.forEach((b, i) => {
      const { z0, len } = b, zc = z0 + len / 2, y = deckY[i];
      K.platform('lifter', -xl, xl, z0, z0 + len, 0.2);
      for (const s of [-1, 1]) for (const zp of [z0 + 0.25, z0 + len - 0.25])
        K.box('lifter', s * 1.45 - 0.1, s * 1.45 + 0.1, 0.2, 2.4, zp - 0.1, zp + 0.1, { detail: false });
      K.cyl('lifter', 0, zc, 0.18, 0.2, y - 0.12);                                     // the ram under the deck
      K.box('lifter', -1.35, 1.35, y - 0.12, y, z0 + 0.3, z0 + len - 0.3, { edge: true, detail: false });
      K.sign('LIFTER ' + (i + 1), -1.45, 2.55, z0 + 0.25);

      if (i === 0) {                                                                  // a pump with its motor off
        K.cyl('station_unit', 0, zc, 0.55, y, y + 1.1, { band: true });
        K.box('station_unit', -0.35, 0.35, y, y + 0.55, zc + 0.6, zc + 0.95);
        K.pipe('station_unit', [0.55, y + 0.5, zc], [1.15, y + 0.5, zc], 6);
      } else if (i === 1) {                                                           // a small craft, its side panel off
        K.box('station_unit', -0.8, 0.8, y, y + 0.9, z0 + 0.45, z0 + len - 0.45);
        K.cyl('station_unit', 0, zc, 0.35, y + 0.9, y + 1.2);
        K.box('station_unit', 0.9, 1.0, y + 0.1, y + 0.8, zc - 0.5, zc + 0.5);        // the panel, held off by the arm
      } else {                                                                        // a valve bank on its header
        K.box('station_unit', -1.0, 1.0, y, y + 0.25, zc - 0.35, zc + 0.35);
        for (const xv of [-0.6, 0, 0.6]) K.cyl('station_unit', xv, zc, 0.22, y + 0.25, y + 1.0, { band: true });
        K.pipe('station_unit', [-1.0, y + 0.6, zc], [1.0, y + 0.6, zc], 7);
      }

      K.arm('robot_arm', xa, zc, 1);                                                   // reaches in over the deck
      K.table('workbench', -xb, z0 + 0.2, 1.0, len - 0.4);
      K.screen('display_sheet', -xb - 0.45, -xb + 0.45, 0.95, 1.7, z0 + len - 0.25);    // the strip-down list
      K.wallUnit('storage_rack', -1, z0, len, { style: 'rack' });
    });
    K.sign('SPARES', -(hw - 1.05), 2.45, zA);

    // 4. Test end: the raised pad under the end of the crane with a rebuilt pump on it, the console on the left,
    //    the fabricator in the far left corner, and an arm on the right that moves the proven unit onto the line.
    K.platform('control_console', -xl, xl, zT, zT + 1.8, 0.3);
    K.cyl('station_unit', 0, zT + 0.9, 0.5, 0.3, 1.3, { band: true });
    K.desk('control_console', -3.6, Dp - 4.0, 1.6);
    K.sign('TEST', 0, 0.2, zT);
    K.box('fabricator', -(hw - 0.5), -(hw - 2.7), 0, 2.3, Dp - 2.3, Dp - 0.5, { edge: true });
    K.cyl('fabricator', -(hw - 1.6), Dp - 1.4, 0.35, 2.3, 2.9);                         // its stock feed
    K.sign('FAB', -(hw - 1.6), 1.6, Dp - 2.32);
    K.arm('robot_arm', 3.3, Dp - 3.3, 1);
    K.sideScreen('display_sheet', 1, Dp - 3.8, Dp - 1.6, 1.3, 2.8);                    // the test reading

    // 5. Return line and rebuilt-out: the conveyor back up the right wall to the out rack by the door.
    K.conveyor('conveyor', xc0, xc1, 3.3, Dp - 1.2);
    K.wallUnit('storage_rack', 1, 0.8, 2.4, { style: 'rack', tall: true });
    K.sign('REBUILT OUT', hw - 1.05, 2.5, 0.75);
    K.box('cargo_crate', 2.4, 3.2, 0, 0.7, 1.0, 1.8, { color: crate });
    K.box('cargo_crate', 2.4, 3.3, 0, 0.6, 2.1, 2.8, { color: crate });
  },
});

// Water Works: a long, narrow pipe gallery. The plan is the water's path:
// used water in at the near end -> held -> strained -> boiled off -> polished -> tested -> held clean -> out through the far wall.
// The way in is an open door at the near end; the lines are walked by visitors too, so no part is closed and no door is shut.
// Two matching lines, A on the left wall and B on the right, with one control desk between them under the crossover.
SPACE('infra.water_works', {
  name: 'Water Works',
  purpose: 'It turns the station\'s used water back into clean water. Used water comes in at the near end and is strained, boiled off and polished along two matching lines, so one can rest while the other runs. Clean water leaves at the far end for the station and for oxygen making. It never holds keys or money.',
  users: 'Water keeper Nous who run the two lines, and a clerk at the near end. Inspectors from the Polis, crews from the oxygen works and other visitors come to read the board or to walk the lines.',
  needs: [
    { need: 'A visitor says why it came and is logged before it walks between running machines', object: 'reception_desk', why: 'One counter at the near end, so nobody walks the lines unannounced.' },
    { need: 'A visitor sees where it comes in, and that the whole gallery is open to walk', object: 'door', why: 'One pressure door in the middle of the near end stands open; visitors may walk the lines once logged, so nothing is closed off and no door is shut.' },
    { need: 'Used water waits until a line can take it, and clean water waits until the station draws it', object: 'life_support_unit', why: 'A closed standing tank at each end of each line: a dark one for used water at the near end, a pale one for clean water by the far wall.' },
    { need: 'Used water is made clean in steps: strained, boiled off and caught again, then polished', object: 'life_support_unit', why: 'Three treatment units stand in that order along each wall (a strainer cabinet, a boiler drum with its cooler, two polishing columns), so the water\'s path is the room\'s length.' },
    { need: 'Water moves from step to step, failed water goes round again, and clean water leaves', object: 'pipe_run', why: 'Pipes hang overhead, clear of the walkway: a feed pipe and a thin return pipe along each line, one crossover with its valve in the middle, and two outlets through the far wall.' },
    { need: 'The pumps keep turning when the station\'s power dips', object: 'battery_bank', why: 'One bank for each line at the middle of its wall, so a fault on one line never stops the other.' },
    { need: 'Flow and purity are measured at every step and the valves are driven', object: 'server_rack', why: 'One rack of control computers for each line, beside that line\'s battery bank.' },
    { need: 'One keeper runs both lines and can send water from one line to the other', object: 'control_console', why: 'One desk in the middle of the aisle, under the crossover valve: every step of either line is at most half the hall away.' },
    { need: 'The keeper and the clerk stay at their posts through a long watch', object: 'seat', why: 'One seat behind the control desk and one behind the counter.' },
    { need: 'Anyone walking a line reads what each step is doing, and everyone sees how much clean water there is', object: 'display_sheet', why: 'A glass monitor before each step shows its flow and purity, the last one the test result; a sheet at the near end shows the water\'s path; the board on the far wall shows both lines, the clean level and the share sent to oxygen making.' },
    { need: 'Nobody walking the aisle brushes a hot boiler', object: 'guard_rail', why: 'A short rail on the aisle side of each boiler; the other steps are cold and stand open.' },
    { need: 'A later treatment step has a place kept for it, and the control post is not walked through', object: 'floor_marking', why: 'Paint on the deck: a dashed pad on each line kept free for a fourth step, and a filled pad round the control desk.' },
    { need: 'The water flows one way, from the near end to the far wall', object: 'room', why: 'A long, narrow gallery: as long as a line, and no wider than two lines and the walkway between them.' },
  ],
  zones: [
    { name: 'Near end', where: 'the first 2.6 m of the room: the open door in the middle, the counter on the left, the water-path sheet on the right wall, the two inlet pipes overhead', holds: ['door', 'reception_desk', 'seat', 'display_sheet', 'pipe_run'] },
    { name: 'Line A', where: 'the whole left wall, from the used tank at the near end to the clean tank by the far wall', holds: ['life_support_unit', 'life_support_unit', 'battery_bank', 'server_rack', 'display_sheet', 'guard_rail', 'pipe_run', 'floor_marking'] },
    { name: 'Line B', where: 'the whole right wall: the same steps in the same order, mirrored', holds: ['life_support_unit', 'life_support_unit', 'battery_bank', 'server_rack', 'display_sheet', 'guard_rail', 'pipe_run', 'floor_marking'] },
    { name: 'Control desk', where: 'the middle of the aisle, between the two battery banks and under the crossover', holds: ['control_console', 'seat', 'pipe_run', 'floor_marking'] },
    { name: 'Clean end', where: 'the far wall: the board, the header pipe that joins both clean tanks, and the two outlets', holds: ['display_sheet', 'pipe_run'] },
  ],
  room: { theme: 'glacier', depth: 'long', width: 'narrow', ceiling: 'vault', light: 'troughs', floor: 'lanes', floorTone: 'walnut', palette: 'deepblue', eye: 2.6, lens: 0.47, frame: 'round', centre: 0.58 },
  draw(K) {
    const { hw, Dp } = K, zc = K.fz;
    const yp = K.yv - 0.15;                       // the pipes hang here, above every unit and below the ceiling's curve
    const xl = hw - 1.35;                         // a line's axis: its tanks stand on it and its feed pipe runs over it
    const xm = hw - 2.3;                          // the aisle's edge: monitors and rails reach this far, nothing further
    const g1 = (zc - 1.1 - 2.9 - 5.8) / 3;        // the gap between steps before the middle (about 0.4 to 0.6 m)
    const g2 = (Dp - 0.7 - (zc + 1.1) - 5.0) / 3; // the gap between steps after the middle

    // 1. Near end: the way in, open; the counter on the left, the water's path on the right wall.
    K.door('door', 0, 0, 2.0);
    K.counter('reception_desk', -(hw - 1.7), 0.9, 1.6, { label: 'SIGN IN' });
    K.seat('seat', -(hw - 1.7), 2.15);
    K.sideScreen('display_sheet', 1, 0.8, 2.5, 1.0, 2.4);

    // 2. The two lines: A on the left wall, B on the right, the same steps in the same order.
    for (const s of [-1, 1]) {
      const reading = (z, text) => {              // a monitor in the gap before a step, turned to whoever walks down the aisle
        K.screen('display_sheet', s * xm, s * (hw - 1.5), 1.2, 1.9, z - 0.12);
        K.sign(text, s * (hw - 1.9), 2.15, z - 0.12);
      };
      let z = 2.9;

      // used water is held
      const zU = z + 0.75;
      K.cyl('life_support_unit', s * xl, zU, 0.75, 0, 2.7, { color: '#76828f', band: true });
      K.sign(s < 0 ? 'LINE A' : 'LINE B', s * xl, 2.25, zU - 0.78);
      K.sign('USED', s * xl, 1.6, zU - 0.78);
      z += 1.5 + g1;

      // step 1: strained
      const zS = z;
      reading(zS, '1 STRAIN');
      K.wallUnit('life_support_unit', s, zS, 2.0, { style: 'lsu' });
      z += 2.0 + g1;

      // step 2: boiled off in a drum and caught again in a cooler; the drum is hot, so it has a rail
      const zB = z + 0.75;
      reading(z, '2 BOIL');
      K.cyl('life_support_unit', s * xl, zB, 0.75, 0, 2.4, { color: '#d6a77e', band: true });
      K.cyl('life_support_unit', s * (hw - 1.2), z + 1.95, 0.35, 0, 2.0, { color: '#e3eaf0' });
      K.rail('guard_rail', s * xm, z - 0.12, s * xm, z + 2.3);
      z += 2.3 + g1;                              // = zc - 1.1

      // the middle of the wall: this line's own power and its own control computers
      K.wallUnit('battery_bank', s, zc - 1.1, 1.1, { style: 'battery' });
      K.wallUnit('server_rack', s, zc, 1.1, { style: 'rack' });

      // step 3: polished in two columns
      z = zc + 1.1 + g2;
      const zP = z;
      reading(zP, '3 POLISH');
      for (const q of [0.45, 1.45]) K.cyl('life_support_unit', s * (hw - 1.15), zP + q, 0.45, 0, 2.5, { color: '#e3eaf0', band: true });
      z += 1.9 + g2;

      // a pad kept free for a fourth step
      K.mark('floor_marking', [[s * xm, z], [s * (hw - 0.6), z], [s * (hw - 0.6), z + 1.6], [s * xm, z + 1.6]], { style: 'dash' });
      K.sign('STEP 4', s * (hw - 1.45), 1.0, z + 0.8);
      z += 1.6 + g2;

      // tested, then held clean
      const zC = z + 0.75, zT = zC - 0.87;
      reading(zC - 0.75, 'TEST');
      K.tank('life_support_unit', s * xl, zC, 0.75, 2.7);
      K.sign('CLEAN', s * (hw - 1.1), 2.5, zC - 0.78);

      // the feed pipe: in over the near end, along the line, out to the header on the far wall; a drop into each vessel
      K.pipe('pipe_run', [s * xl, yp, 0.15], [s * xl, yp, zU], 5);
      K.pipe('pipe_run', [s * xl, yp, zU], [s * xl, yp, zc], 5);
      K.pipe('pipe_run', [s * xl, yp, zc], [s * xl, yp, zC], 5);
      K.pipe('pipe_run', [s * xl, yp, zC], [s * xl, yp, Dp - 0.35], 5);
      for (const [zz, top] of [[zU, 2.7], [zS + 1.0, 2.6], [zB, 2.4], [zP + 0.45, 2.5], [zP + 1.45, 2.5], [zC, 2.7]]) K.pipe('pipe_run', [s * xl, yp, zz], [s * xl, top, zz], 3);

      // the return pipe: water that fails the test goes back to the used tank, along the wall side of the line
      const xr = s * (hw - 0.8);
      K.pipe('pipe_run', [s * xl, yp, zT], [xr, yp, zT], 3);
      K.pipe('pipe_run', [xr, yp, zT], [xr, yp, zU], 3);
      K.pipe('pipe_run', [xr, yp, zU], [s * xl, yp, zU], 3);
    }

    // 3. Control desk: in the middle of the aisle, under the crossover that joins line A to line B.
    K.mark('floor_marking', [[-1.3, zc - 0.6], [1.3, zc - 0.6], [1.3, zc + 1.6], [-1.3, zc + 1.6]], { style: 'fill' });
    K.desk('control_console', 0, zc - 0.2, 1.8);
    K.seat('seat', 0, zc + 1.0);
    K.pipe('pipe_run', [-xl, yp, zc + 0.2], [xl, yp, zc + 0.2], 5);
    K.box('pipe_run', -0.3, 0.3, yp - 0.35, yp + 0.1, zc - 0.05, zc + 0.45, { color: '#aeb9c4', edge: true, detail: false }); // the crossover valve
    K.sign('CROSSOVER', 0, yp + 0.5, zc - 0.05);

    // 4. Clean end: the board on the far wall (it covers the hull-camera screen on purpose: a works needs no view out),
    //    the header that joins both clean tanks, and the two outlets that rise through the far wall.
    K.backScreen('display_sheet', -hw * 0.42, hw * 0.42, 1.1, 2.75);
    K.pipe('pipe_run', [-xl, yp, Dp - 0.35], [xl, yp, Dp - 0.35], 5);
    for (const s of [-1, 1]) {
      K.pipe('pipe_run', [s * 1.4, yp, Dp - 0.35], [s * 1.4, 4.2, Dp - 0.35], 5);
      K.sign(s < 0 ? 'TO STATION' : 'TO OXYGEN', s * 1.45, yp + 0.4, Dp - 0.4);
    }
  },
});

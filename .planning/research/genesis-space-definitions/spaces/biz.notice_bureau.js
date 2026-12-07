// Notice Bureau: the plan is the path of a notice. Four beats stand as four lines of desks that point at one
// horseshoe table (an X with the editors at its centre); from the horseshoe's open end one lane runs to the one
// publish console, and behind the console is the feed wall. Gather -> check -> publish -> show, from the open door at
// the near end to the far wall.
SPACE('biz.notice_bureau', {
  name: 'Notice Bureau',
  purpose: 'The newsroom of Genesis. Its Nous watch the public record (Works notices, Polis acts, Marketplace activity, news from the wings), write each item as a notice, check it at the editors\' table and publish it to the feed wall. It reports only what the public record shows; it never prints a private record and holds no keys or money.',
  users: 'Reporter Nous on the four beats, editor Nous at the horseshoe table and the publish console, a clerk Nous at the counter, and any Nous or person who comes to hand in a notice, ask for a correction or read the wall.',
  needs: [
    { need: 'A visitor hands in a notice, or says that a published one is wrong', object: 'reception_desk', why: 'One counter at the near end takes it and passes it to the right beat, so no visitor has to find a reporter.' },
    { need: 'A Nous sees where it comes in', object: 'door', why: 'An open pressure door in the middle of the near end is the way in. Nothing in the room is private, so it is the only door: the rail\'s opening stays open, to keep the view of the feed wall clear.' },
    { need: 'Visitors read the wall without walking through the work', object: 'guard_rail', why: 'A low rail across the room behind the entry band, with one opening in the middle: the floor stays quiet and the view stays open.' },
    { need: 'Each field of news is written by Nous who follow it all day', object: 'work_desk', why: 'Four beats (Works, Polis, Market, Wings) of three desks each. Each beat is a line of desks that points at the editors\' table, because that is where its drafts go.' },
    { need: 'Every reporter, editor and clerk has a place', object: 'seat', why: 'One seat at each beat desk, seven round the rim of the editors\' table and one behind the counter.' },
    { need: 'A second mind checks every draft before it goes out', object: 'meeting_table', why: 'One horseshoe table in the middle of the four beats. Editors sit round its rim; its open end faces the publish console, so checked copy leaves one way only.' },
    { need: 'A draft is handed over at a clear line', object: 'light_ring', why: 'A ring of light in the deck round the horseshoe: outside it a draft belongs to its beat, inside it only the editors change it.' },
    { need: 'The path of a notice can be followed by anyone', object: 'floor_marking', why: 'Painted lanes on the deck: from the opening to the table, from each beat to the table, from the table to the console. A dashed box shows where visitors stand to read.' },
    { need: 'All editors read the same draft, and everyone reads what was published', object: 'display_sheet', why: 'A glass monitor in the well of the horseshoe shows the draft under check. Four glass monitors on the far wall, one for each beat, show the published notices: public record only.' },
    { need: 'One editor on duty publishes a checked notice', object: 'control_console', why: 'One standing console on a raised step in front of the feed wall. Publishing happens in one place, in view of the whole room.' },
    { need: 'A new notice is checked against the old ones, and a wrong one is corrected in the open', object: 'records_archive', why: 'Memory stacks on both side walls beside the editors\' table: they keep every published notice and every correction, and nothing else.' },
    { need: 'Every desk and every visitor can see the feed wall', object: 'room', why: 'A wide bright room where nothing between the near end and the far wall is taller than a desk monitor, seen from above so the four lines of desks read at once.' },
  ],
  zones: [
    { name: 'Entry band', where: 'the first 2.4 m of the room, in front of the rail', holds: ['door', 'reception_desk', 'seat', 'guard_rail', 'floor_marking'] },
    { name: 'Beats', where: 'four lines of desks, one toward each corner of the room', holds: ['work_desk', 'seat', 'floor_marking'] },
    { name: 'Editors\' horseshoe', where: 'the middle of the room, where the four beats meet', holds: ['meeting_table', 'seat', 'display_sheet', 'light_ring'] },
    { name: 'Archive', where: 'both side walls beside the horseshoe', holds: ['records_archive'] },
    { name: 'Publish step and feed wall', where: 'the far 3.5 m and the far wall', holds: ['control_console', 'display_sheet', 'floor_marking'] },
  ],
  room: { theme: 'pewter', depth: 'medium', width: 'wide', ceiling: 'octa', light: 'ring', floor: 'rings', floorTone: 'cream', palette: 'ivory', eye: 2.6, lens: 0.4, frame: 'pads', centre: 0.58 },
  draw(K) {
    const { hw, Dp } = K, zc = K.fz;                 // zc: the centre of the horseshoe
    const top = Math.min(3.1, K.yv - 0.1);            // top of the feed wall monitors

    // ---- Entry band: the open way in, the counter on the left, the visitors' box on the right, a rail with one opening ----
    const zr = 2.4;
    K.door('door', 0, 0, 2.2);                                                 // the way in, open
    K.counter('reception_desk', -hw * 0.55, 0.9, 2.0, { label: 'NOTICES IN' });
    K.seat('seat', -hw * 0.55, 2.0);                                           // the clerk, behind the counter
    K.rail('guard_rail', -hw + 0.3, zr, -1.2, zr);
    K.rail('guard_rail', 1.2, zr, hw - 0.3, zr);                               // the gate is the 2.4 m between the rails
    K.mark('floor_marking', [[1.5, 0.5], [hw - 0.6, 0.5], [hw - 0.6, zr - 0.3], [1.5, zr - 0.3], [1.5, 0.5]], { style: 'dash' });
    K.sign('VISITORS', hw * 0.55, 1.25, zr);

    // ---- Beats: four lines of three desks, each stepping out from the horseshoe toward a corner ----
    const xi = hw * 0.42;                             // the desk nearest the horseshoe
    const beats = [['WORKS', -1, -1], ['POLIS', 1, -1], ['MARKET', -1, 1], ['WINGS', 1, 1]];   // name, side, front (-1) or far (+1)
    for (const [name, s, f] of beats) {
      const z0 = f < 0 ? zc - 3.3 : zc + 2.4;         // front edge of the desk nearest the horseshoe
      for (let j = 0; j < 3; j++) {
        const x = s * (xi + 1.2 * j), z = z0 + f * j;
        K.desk('work_desk', x, z, 1.15);
        K.seat('seat', x, z - 0.45);
      }
      // the beat's copy lane: from its last desk, under the desks, to the ring
      K.mark('floor_marking', [[s * (xi + 2.4), z0 + f * 2 + 0.375], [s * (xi - 0.84), z0 + 0.375 - f * 0.7]], { style: 'line' });
      K.sign(name, s * (xi + 1.2), 1.6, z0 + f + 0.4);
    }

    // ---- Editors' horseshoe: a bar toward the way in and two arms, open toward the publish console ----
    K.floorRing('light_ring', 0, zc, 3.1);
    K.table('meeting_table', 0, zc - 1.6, 4.2, 0.9);                           // the bar
    for (const s of [-1, 1]) {
      K.table('meeting_table', s * 1.65, zc - 0.7, 0.9, 2.2);                  // an arm
      K.seat('seat', s * 2.55, zc - 0.1);
      K.seat('seat', s * 2.55, zc + 0.9);
    }
    for (const x of [-1.2, 0, 1.2]) K.seat('seat', x, zc - 2.05);
    K.screen('display_sheet', -0.8, 0.8, 0.95, 1.9, zc + 0.4);                 // the draft under check, in the well
    K.sign('CHECK', 0, 2.1, zc + 0.4);

    // ---- Archive: memory stacks on both side walls, level with the horseshoe ----
    for (const s of [-1, 1]) {
      K.wallUnit('records_archive', s, zc - 1.7, 1.6, { style: 'stack' });
      K.wallUnit('records_archive', s, zc + 0.1, 1.6, { style: 'stack' });
      K.sign('ARCHIVE', s * (hw - 1.5), 2.45, zc);
    }

    // ---- The axis: gate -> horseshoe -> publish step ----
    const zp = Dp - 3.4;                              // front of the publish step
    K.mark('floor_marking', [[0, zr + 0.2], [0, zc - 3.1]], { style: 'line' });
    K.mark('floor_marking', [[0, zc + 1.5], [0, zp]], { style: 'line' });

    // ---- Publish step: one standing console on a raised deck, facing the feed wall ----
    K.platform('control_console', -1.3, 1.3, zp, Dp - 1.5, 0.25);
    K.box('control_console', -0.9, 0.9, 0.25, 1.3, Dp - 2.6, Dp - 2.0, { edge: true });
    K.screen('control_console', -0.75, 0.75, 1.35, 1.95, Dp - 2.0);
    K.sign('PUBLISH', 0, 2.15, Dp - 2.0);

    // ---- Feed wall: four monitors, one for each beat, on the outer parts of the far wall.
    //      The middle of the wall is left free: the hull-camera screen and the far hatch stay in view. ----
    const wall = [['WORKS', -0.96, -0.77], ['MARKET', -0.75, -0.56], ['POLIS', 0.56, 0.75], ['WINGS', 0.77, 0.96]];
    for (const [name, a, b] of wall) {
      K.backScreen('display_sheet', hw * a, hw * b, 0.8, top);
      K.sign(name, hw * (a + b) / 2, top - 0.2, Dp - 0.2);
    }
  },
});

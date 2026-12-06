// Prototype and Apprentice Lab: a teaching round. The plan is the lesson's path:
// come in at the open door, sign in and draw stock -> sit on the bench arc and watch the master at the centre ->
// carry the trial round six process stations in order (1 PRINT ... 6 TEST) -> lay the sample in the library at the far end.
SPACE('mfg.prototype_school', {
  name: 'Prototype and Apprentice Lab',
  purpose: 'A teaching shop where a new craft business learns its trade and tries one idea on every process before choosing one: print, cut, form, join, finish and test. Each trial that works is written down as a recipe and its sample is kept. It teaches and samples only: no production runs, no claim on a design, no keys or money.',
  users: 'Master Nous who teach and keep the sample library, apprentice Nous and new craft Groups who come to learn or to try an idea, and their human owners who come to watch.',
  needs: [
    { need: 'A newcomer says what it wants to learn or try, and is given a place in the round', object: 'reception_desk', why: 'One intake counter at the near end, so nobody walks into a running lesson unannounced.' },
    { need: 'A newcomer sees at once where it comes in, between the intake counter and the stock pad', object: 'door', why: 'One pressure door at the near end stands open. Every lesson may be watched, so nothing in the lab is shut behind a door.' },
    { need: 'Each trial starts from raw stock', object: 'cargo_crate', why: 'Closed crates of blank stock stand on a pad at the near end, so an apprentice takes its stock on the way in.' },
    { need: 'Apprentices plan a trial, practise a step by hand and write down what worked', object: 'workbench', why: 'Low benches in an arc facing the round, low so nothing hides the master; and a long bench in the library where a new sample is laid beside the old ones.' },
    { need: 'Apprentices sit through a lesson and the clerk stays at the intake', object: 'seat', why: 'Two seats at each bench on the side away from the round, and one seat behind the intake counter.' },
    { need: 'The master shows a step so that every apprentice sees it at once', object: 'demo_table', why: 'A demonstration table: one low table at the centre of the round, in plain view of every bench and every station.' },
    { need: 'One idea is tried on several ways of making', object: 'fabricator', why: 'Three different machines, a print cabinet, a cutting table with a moving head and a forming press, each its own station on the round.' },
    { need: 'Parts are joined the same way every time', object: 'robot_arm', why: 'The join station is one arm that apprentices learn to set up for each new part.' },
    { need: 'Finishing dust and fumes do not reach the rest of the room', object: 'fan_housing', why: 'A hood over the finishing bench draws the air off through a duct to the hull.' },
    { need: 'Each sample is measured, and the numbers go into its recipe', object: 'control_console', why: 'A console with a glass load chamber beside it: the sample is pressed or run until it fails and the result is read off.' },
    { need: 'Samples and their recipes are kept so the next apprentice starts from them', object: 'storage_rack', why: 'The sample library: racks along the far wall and the far ends of both side walls.' },
    { need: 'Everyone reads the same step, close up', object: 'display_sheet', why: 'A glass monitor over the centre table shows the master\'s work close up; one at each station shows its recipe step; one on each bench holds the apprentice\'s notes; the far wall lists recipes by process, never whose design they came from.' },
    { need: 'Everyone sees the order of the stations and where each one ends', object: 'floor_marking', why: 'A painted route curves past the six stations in order, each station sits on a dashed pad, and the stock pad is filled.' },
  ],
  zones: [
    { name: 'Intake and stock', where: 'the first 2.5 m of the room: the counter on the left, the stock pad on the right', holds: ['door', 'reception_desk', 'seat', 'cargo_crate', 'floor_marking'] },
    { name: 'Bench arc', where: 'a curved row of four benches across the room, facing the round, with a 1.8 m gap in the middle', holds: ['workbench', 'seat', 'display_sheet'] },
    { name: 'The round', where: 'the middle of the room: the demonstration table at its centre, six process stations in a horseshoe round it, open toward the benches', holds: ['demo_table', 'display_sheet', 'fabricator', 'robot_arm', 'workbench', 'fan_housing', 'control_console', 'floor_marking'] },
    { name: 'Sample library', where: 'the last 3.5 m before the far wall', holds: ['storage_rack', 'workbench', 'display_sheet'] },
  ],
  room: { theme: 'nostromo', depth: 'long', width: 'wide', ceiling: 'octa', light: 'ring', floor: 'rings', floorTone: 'cream', palette: 'coral', eye: 2.6, lens: 0.4, frame: 'round', centre: 0.5 },
  draw(K) {
    const { hw, Dp } = K, zc = K.fz, crate = '#c9a77c';
    const R = 4.6;                                                     // the stations stand on this circle round the centre
    const at = d => { const a = d * Math.PI / 180; return [R * Math.sin(a), zc + R * Math.cos(a)]; };

    // 1. The way in (open), the intake (left of it) and the stock pad (right of it).
    K.door('door', 0, 0, 2.0);
    K.counter('reception_desk', -hw * 0.55, 0.9, 2.0, { label: 'INTAKE' });
    K.seat('seat', -hw * 0.55, 2.2);
    K.mark('floor_marking', [[2.3, 0.8], [hw - 0.7, 0.8], [hw - 0.7, 2.4], [2.3, 2.4]], { style: 'fill' });
    K.box('cargo_crate', 2.5, 3.4, 0, 0.8, 1.0, 1.9, { color: crate });
    K.box('cargo_crate', 3.7, 4.6, 0, 0.8, 1.0, 1.9, { color: crate });
    K.box('cargo_crate', 3.8, 4.5, 0.8, 1.4, 1.1, 1.8, { color: crate });
    K.box('cargo_crate', 4.9, hw - 0.9, 0, 0.6, 1.1, 2.1, { color: crate });
    K.sign('STOCK', 3.6, 1.7, 1.0);

    // 2. The bench arc: four low benches on a 5.6 m arc round the centre, seats on the near side, a gap in the middle.
    for (const s of [-1, 1]) {
      const zi = zc - Math.sqrt(5.6 * 5.6 - 1.9 * 1.9), zo = zc - Math.sqrt(5.6 * 5.6 - 4.4 * 4.4);
      K.table('workbench', s * 1.9, zi, 2.0, 0.8);
      K.screen('display_sheet', s * 1.5, s * 2.3, 0.82, 1.2, zi + 0.78);
      K.seat('seat', s * 1.4, zi - 0.5); K.seat('seat', s * 2.4, zi - 0.5);
      K.table('workbench', s * 4.4, zo, 1.6, 0.8);
      K.screen('display_sheet', s * 4.1, s * 4.7, 0.82, 1.2, zo + 0.78);
      K.seat('seat', s * 4.0, zo - 0.5); K.seat('seat', s * 4.8, zo - 0.5);
    }

    // 3. The centre: the master's table, with the close-up monitor above and behind it.
    K.table('demo_table', 0, zc - 0.5, 1.6, 1.0);
    K.screen('display_sheet', -1.1, 1.1, 2.0, 2.9, zc + 0.9);

    // The route: a painted band at 3 m from the centre, past the six stations in order.
    const band = [];
    for (let d = -115; d <= 115; d += 23) { const a = d * Math.PI / 180; band.push([3.2 * Math.sin(a), zc + 3.2 * Math.cos(a)]); }
    for (let d = 115; d >= -115; d -= 23) { const a = d * Math.PI / 180; band.push([2.8 * Math.sin(a), zc + 2.8 * Math.cos(a)]); }
    K.mark('floor_marking', band, { style: 'line' });

    // 4. Six stations in a horseshoe, numbered in the order a trial goes round: left near -> far -> right near.
    const st = [[-100, '1 PRINT'], [-62, '2 CUT'], [-22, '3 FORM'], [22, '4 JOIN'], [62, '5 FINISH'], [100, '6 TEST']];
    for (const [d, label] of st) {
      const [sx, sz] = at(d);
      K.mark('floor_marking', [[sx - 0.85, sz - 0.9], [sx + 0.85, sz - 0.9], [sx + 0.85, sz + 0.9], [sx - 0.85, sz + 0.9]], { style: 'dash' });
      K.screen('display_sheet', sx - 0.5, sx + 0.5, 2.3, 2.95, sz + 0.88);
      K.sign(label, sx, 3.1, sz + 0.88);
    }
    let [sx, sz] = at(-100);                                          // 1 PRINT: a closed print cabinet
    K.box('fabricator', sx - 0.6, sx + 0.6, 0, 1.6, sz - 0.6, sz + 0.6, { edge: true, detail: true });
    K.box('fabricator', sx - 0.45, sx + 0.45, 1.6, 1.85, sz - 0.45, sz + 0.45);
    [sx, sz] = at(-62);                                               // 2 CUT: a flat cutting table with a head on a bridge
    K.box('fabricator', sx - 0.5, sx + 0.5, 0, 0.9, sz - 0.8, sz + 0.8, { edge: true });
    K.box('fabricator', sx - 0.5, sx + 0.5, 1.25, 1.4, sz - 0.1, sz + 0.1);
    K.box('fabricator', sx - 0.15, sx + 0.15, 0.95, 1.25, sz - 0.1, sz + 0.1);
    [sx, sz] = at(-22);                                               // 3 FORM: a press, base and head on two posts
    K.box('fabricator', sx - 0.6, sx + 0.6, 0, 0.85, sz - 0.6, sz + 0.6, { edge: true });
    K.box('fabricator', sx - 0.6, sx + 0.6, 1.7, 2.2, sz - 0.6, sz + 0.6);
    for (const q of [-1, 1]) K.cyl('fabricator', sx + q * 0.48, sz, 0.09, 0.85, 1.7, { band: false });
    [sx, sz] = at(22);                                                // 4 JOIN: an arm reaching toward the hull side, over its jig bench
    K.arm('robot_arm', sx - 0.35, sz, -1);
    K.table('workbench', sx + 0.35, sz - 0.45, 0.8, 0.9);
    [sx, sz] = at(62);                                                // 5 FINISH: a bench under an extraction hood
    K.table('workbench', sx, sz - 0.45, 1.4, 0.9);
    K.box('fan_housing', sx - 0.7, sx + 0.7, 2.0, 2.3, sz - 0.5, sz + 0.5, { edge: true });
    K.pipe('fan_housing', [sx, 2.3, sz], [sx, 3.0, sz], 7);
    K.pipe('fan_housing', [sx, 3.0, sz], [hw - 0.3, 3.0, sz], 7);
    [sx, sz] = at(100);                                               // 6 TEST: a console and its glass load chamber
    K.desk('control_console', sx, sz - 0.85, 1.4);
    K.cyl('control_console', sx, sz + 0.4, 0.38, 0, 1.6, { color: '#dfe8ee', band: true });

    // 5. The sample library: racks on the far wall (the hull screen left clear), racks on the side walls,
    //    a long bench to lay a new sample beside the old ones, and the recipe index above the racks.
    for (const s of [-1, 1]) {
      K.rack('storage_rack', s * 2.1, s * (hw - 0.5), Dp - 1.0, 2.0, { depth: 0.6 });
      K.wallUnit('storage_rack', s, Dp - 4.6, 1.4, { style: 'cabinet' });
      K.wallUnit('storage_rack', s, Dp - 3.0, 1.4, { style: 'cabinet' });
      K.backScreen('display_sheet', s * 2.2, s * (hw - 0.7), 2.3, 3.05);
    }
    K.table('workbench', 0, Dp - 3.3, 3.0, 0.9);
    K.sign('SAMPLES', -hw * 0.6, 2.15, Dp - 1.0);
    K.sign('RECIPES', hw * 0.6, 3.15, Dp - 0.14);
  },
});

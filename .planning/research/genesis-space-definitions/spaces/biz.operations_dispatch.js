// Operations and Dispatch: a watch room in three steps toward a wall of boards.
// Open door at the near end -> visitors' band (deck level) -> planning bridge (raised) -> console floor (deck level)
// -> board wall.
SPACE('biz.operations_dispatch', {
  name: 'Operations and Dispatch',
  purpose: 'A dispatch office for Groups that run deliveries between the wings. A Group books a run here; dispatchers plan its route and watch it on the boards until it arrives. It only advises and reports: it has no control over the Grid\'s runtime, and it never holds cargo, keys or money.',
  users: 'Dispatcher Nous who work the counter, the consoles and the duty desk; Groups (and their human owners) who come to book a run or to ask where a run is.',
  needs: [
    { need: 'A Group says what run it wants, or asks where its run is', object: 'reception_desk', why: 'One dispatch counter at the near end meets every visitor first, so nobody walks onto the working floor to ask.' },
    { need: 'A Nous sees where it comes in', object: 'door', why: 'An open pressure door in the middle of the near end is the way in. No part of the room is walled off, so it is the only door, and nothing tall stands between the bridge and the boards.' },
    { need: 'Clients wait for an answer, and dispatchers stay at their place for a whole watch', object: 'seat', why: 'A short row for waiting clients, and one seat at each console, at the duty desk and round the planning table. Every working seat faces the boards.' },
    { need: 'Every run in a wing is watched by one dispatcher', object: 'control_console', why: 'Six watch consoles in two bent rows that face the far wall, so each dispatcher sees its own screens and the big boards at once.' },
    { need: 'Everyone reads the same picture of all runs', object: 'display_sheet', why: 'The far wall is all boards (all runs, lane load, station feed), the side walls show each wing\'s routes, and small sheets serve the waiting row and the planning table. A board shows run numbers and places, never a name or a cargo.' },
    { need: 'The duty lead sees at once which console needs help', object: 'light_ring', why: 'A ring of light in the deck round each console grows bright when its runs fall late, and it is seen from the bridge above.' },
    { need: 'A run that crosses several wings is planned together with the client', object: 'meeting_table', why: 'One planning table on the bridge, with its route sheet on the far edge, low enough to look over at the boards.' },
    { need: 'Planners and the duty lead see every board over the dispatchers', object: 'column_platform', why: 'A raised deck two steps up, between the visitors\' band and the consoles. From it the whole wall of boards and every console is in view.' },
    { need: 'One dispatcher on duty shares out the runs and answers for the late ones', object: 'work_desk', why: 'The duty desk stands at the far edge of the bridge and looks down on all six consoles.' },
    { need: 'Nobody steps off the bridge by mistake, and visitors stay on it', object: 'guard_rail', why: 'A glass guard runs round the bridge and is open only at the two steps, so the view of the boards stays clear.' },
    { need: 'Visitors know where they may walk, and the way to every console stays clear', object: 'floor_marking', why: 'Paint on the deck shows where a client stands at the counter, where the visitors\' band ends, and the centre aisle that is kept free.' },
    { need: 'The boards are easy to read from every place', object: 'room', why: 'A dark room with low light, so only the boards, the consoles and the rings are bright.' },
    { need: 'The office only watches and advises', object: 'room', why: 'The room has screens and no switch for any lane or hatch: nothing here can command the Grid (D-V3-36).' },
  ],
  zones: [
    { name: 'Visitors\' band', where: 'the first 3 m of the room', holds: ['door', 'reception_desk', 'seat', 'display_sheet', 'floor_marking'] },
    { name: 'Planning bridge', where: 'a raised deck across the middle, with a walkway on each side', holds: ['column_platform', 'guard_rail', 'meeting_table', 'display_sheet', 'work_desk', 'seat'] },
    { name: 'Console floor', where: 'the far half of the room, beyond the bridge', holds: ['control_console', 'seat', 'light_ring', 'floor_marking'] },
    { name: 'Board wall', where: 'the whole far wall, and both side walls beside the consoles', holds: ['display_sheet'] },
  ],
  room: { theme: 'champagne', depth: 'medium', width: 'wide', ceiling: 'octa', light: 'troughs', floor: 'tiles', floorTone: 'walnut', palette: 'royal', eye: 2.6, lens: 0.4, frame: 'octa', centre: 0.66 },
  draw(K) {
    const { hw, Dp } = K;
    const hb = 0.45, bw = hw * 0.6, zb0 = 3.2, zb1 = 7.0;          // the bridge: its height, half width, near and far edge
    // a seat that faces the boards (its back is toward the way in); y lifts it onto the bridge
    const seat = (x, z, y = 0) => {
      K.box('seat', x - 0.28, x + 0.28, y, y + 0.42, z - 0.28, z + 0.28, { color: '#c98a4e', detail: false });
      K.box('seat', x - 0.28, x + 0.28, y + 0.42, y + 0.85, z - 0.3, z - 0.16, { color: '#c98a4e', detail: false });
    };

    // ---- Visitors' band: the open way in, the counter on the left, the waiting row and its run-state sheet on the right ----
    K.door('door', 0, 0, 2.2);                                                                  // the way in, open
    const cx = -hw * 0.52;
    K.mark('floor_marking', [[cx - 1.3, 0.3], [cx + 1.3, 0.3], [cx + 1.3, 1.1], [cx - 1.3, 1.1]], { style: 'dash' });   // where a client stands
    K.counter('reception_desk', cx, 1.2, 2.6, { label: 'DISPATCH' });
    K.seat('seat', cx, 2.5);                                                                    // the dispatcher at the counter faces the way in
    const wx = hw * 0.42;
    for (let i = 0; i < 3; i++) seat(wx + i * 0.8, 1.6);
    K.screen('display_sheet', wx - 0.4, wx + 2.0, 0.9, 2.1, 2.9);                               // the state of each run, by run number
    K.sign('RUN STATE', wx + 0.8, 2.3, 2.9);
    for (const s of [-1, 1]) K.mark('floor_marking', [[s * bw, 3.12], [s * (hw - 0.6), 3.12], [s * (hw - 0.6), 3.28], [s * bw, 3.28]], { style: 'fill' });   // the visitors' band ends here

    // ---- Planning bridge: a raised island; the side walkways stay at deck level ----
    K.platform('column_platform', -bw, bw, zb0, zb1, hb);
    K.platform('column_platform', -1.1, 1.1, zb0 - 0.45, zb0, hb / 2);                             // the step up from the visitors' band
    K.platform('column_platform', -1.1, 1.1, zb1, zb1 + 0.45, hb / 2);                             // the step down to the console floor
    for (const s of [-1, 1]) {
      K.glass('guard_rail', s * 1.1, zb0, s * bw, zb0, 0.9, hb);                                // near edge, either side of the step
      K.glass('guard_rail', s * bw, zb0, s * bw, zb1, 0.9, hb);                                 // side edge
      K.glass('guard_rail', s * 1.1, zb1, s * bw, zb1, 0.9, hb);                                // far edge, either side of the step
    }
    const tx = -1.6;                                                                            // the planning table, on the left of the bridge
    K.box('meeting_table', tx - 0.25, tx + 0.25, hb, hb + 0.7, 5.3, 5.8, { color: '#e0cfb2', detail: false });
    K.box('meeting_table', tx - 1.3, tx + 1.3, hb + 0.7, hb + 0.8, 4.95, 6.15, { color: '#f6efe2', edge: true, detail: false });
    K.screen('display_sheet', tx - 1.0, tx + 1.0, hb + 0.85, hb + 1.4, 6.15);                   // the route sheet on the table's far edge
    for (const dx of [-0.9, 0, 0.9]) seat(tx + dx, 4.45, hb);
    seat(tx - 1.75, 5.55, hb); seat(tx + 1.75, 5.55, hb);
    const ux = 2.5;                                                                             // the duty desk, on the right of the bridge
    K.box('work_desk', ux - 0.9, ux + 0.9, hb, hb + 0.76, 5.95, 6.65, { color: '#e9dcc6', edge: true });
    K.screen('work_desk', ux - 0.6, ux + 0.6, hb + 0.8, hb + 1.3, 6.65);
    seat(ux, 5.4, hb);
    K.sign('DUTY', ux, hb + 1.55, 6.65);

    // ---- Console floor: four consoles in the back row, two in the front row, bent toward the boards ----
    const zA = zb1 + 1.7, zF = Dp - 3.5;
    const spots = [[-1.65, zA], [1.65, zA], [-hw * 0.66, zA + 1.2], [hw * 0.66, zA + 1.2], [-2.2, zF], [2.2, zF]];
    for (const [x, z] of spots) {
      K.floorRing('light_ring', x, z - 0.15, 1.2);
      K.box('control_console', x - 0.9, x + 0.9, 0, 0.8, z, z + 0.75, { color: '#e9dcc6', edge: true });
      K.screen('control_console', x - 0.85, x + 0.85, 0.85, 1.45, z + 0.75);
      seat(x, z - 0.55);
    }
    K.mark('floor_marking', [[-0.4, zb1 + 0.6], [0.4, zb1 + 0.6], [0.4, Dp - 0.8], [-0.4, Dp - 0.8]], { style: 'line' });   // the centre aisle, kept free

    // ---- Board wall: the far wall is all boards (the main board covers the hull-camera screen on purpose) ----
    K.backScreen('display_sheet', -hw * 0.5, hw * 0.5, 0.9, 3.1);
    K.backScreen('display_sheet', -hw * 0.93, -hw * 0.55, 0.9, 3.1);
    K.backScreen('display_sheet', hw * 0.55, hw * 0.93, 0.9, 3.1);
    K.sign('ALL RUNS', 0, 3.3, Dp - 0.15);
    K.sign('LANE LOAD', -hw * 0.74, 3.3, Dp - 0.15);
    K.sign('STATION FEED', hw * 0.74, 3.3, Dp - 0.15);
    const zs0 = zA - 0.3, zs1 = Dp - 1.0, zm = (zs0 + zs1) / 2;                                 // each wing's routes, on both side walls
    for (const s of [-1, 1]) {
      K.sideScreen('display_sheet', s, zs0, zm - 0.15, 0.9, 2.9);
      K.sideScreen('display_sheet', s, zm + 0.15, zs1, 0.9, 2.9);
      K.sign('ROUTES', s * (hw - 0.2), 3.05, zm);
    }
  },
});

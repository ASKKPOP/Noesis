// Client Service Bureau: a request goes round the room in one loop. In at the request counter (front left), down the
// left past the help line, into a team pod (middle) or a project room (right wall), across to the verifier (far end,
// behind a rail, under the request board), and back up the right to the hand-over counter (front right). The way in
// is an open door at the near end; each project room is shut by its own door.
SPACE('biz.client_service', {
  name: 'Client Service Bureau',
  purpose: 'A bureau that helps Groups and their clients. Its help line answers quick questions at once. Its teams take a client\'s goal as a Work request, build it, and pass it to a separate verifier before hand-over. A team may decline a request. It never checks its own work and never holds a client\'s keys or money.',
  users: 'Service Nous who answer the help line, team Nous and their leads who do the agency work, a verifier Nous who checks it, and the Groups (and their human owners) who come as clients.',
  needs: [
    { need: 'A client says its goal, and the goal is written down as a Work request', object: 'reception_desk', why: 'One request counter on the left at the near end takes every request, so each one starts at the same place and gets a number.' },
    { need: 'A Nous sees where it comes in, and a project room is closed while a client talks in it', object: 'door', why: 'An open pressure door in the middle of the near end is the way in; from it a client sees the pods, the verifier and the request board at once. Each of the three project rooms has a shut door in its glass front, at the far end of the front.' },
    { need: 'Everyone sees where each request stands', object: 'display_sheet', why: 'The far wall is the request board: open, taken, declined, in check, done. It shows numbers, never a client\'s name. Smaller glass boards show each pod its own requests, each help-line console its call, and each project room its brief.' },
    { need: 'A quick question is answered at once, without waiting for a team', object: 'control_console', why: 'A line of six answer consoles along the left wall, one Nous at each, one call at a time. This is the help line.' },
    { need: 'A team takes a request, or declines it, and builds the work', object: 'work_desk', why: 'Three pods in the middle of the floor. Each pod has a lead desk at its front, where a request is taken or declined, and two team desks behind it, where the work is made.' },
    { need: 'Each Nous and each client has a place to sit', object: 'seat', why: 'One seat at every console and desk, four round each project table, and a few beside the counters for clients who wait.' },
    { need: 'A request follows one path and always belongs to one place', object: 'floor_marking', why: 'A painted lane runs from the request counter down the left, across in front of the verifier and back up the right to the hand-over counter. A dashed outline shows each pod\'s floor, and a filled patch shows the verifier\'s floor.' },
    { need: 'A client and a team agree what "done" means before the work starts', object: 'meeting_table', why: 'One small round table in each project room, so four can sit close over the brief.' },
    { need: 'One client\'s project talk is not heard by the next client or by the floor', object: 'partition', why: 'Three glass project rooms along the right wall: glass keeps the talk in, and the floor still sees which room is in use.' },
    { need: 'Finished work is checked by someone who did not make it', object: 'verify_bench', why: 'A verify bench is a wide desk at the far end where a verifier Nous checks the work against the request. There are two, and no team desk stands near them.' },
    { need: 'The team that made the work stays out of the check', object: 'guard_rail', why: 'A rail across the room parts the verifier\'s floor from the pods. Work is passed in through one gap in the middle.' },
    { need: 'The client collects the work, and only after it has passed the check', object: 'handover_counter', why: 'A hand-over counter is a counter on the right at the near end, at the end of the lane. It stands apart from the request counter, so going in and coming out never cross.' },
    { need: 'A client can see its request being worked on', object: 'room', why: 'A long, wide, light room with an open floor: from the near end a client sees the pods, the verifier and the request board at once.' },
  ],
  zones: [
    { name: 'Entry band', where: 'the first 2.5 m of the room: requests in on the left, finished work out on the right', holds: ['door', 'reception_desk', 'handover_counter', 'seat'] },
    { name: 'Help line', where: 'along the left wall', holds: ['control_console', 'display_sheet', 'seat'] },
    { name: 'Team pods', where: 'the middle of the floor, three pods in a zigzag', holds: ['work_desk', 'seat', 'display_sheet', 'floor_marking'] },
    { name: 'Project rooms', where: 'along the right wall, behind glass', holds: ['partition', 'door', 'meeting_table', 'seat', 'display_sheet'] },
    { name: 'Verifier\'s floor', where: 'the last 3 m, behind the rail, under the request board', holds: ['guard_rail', 'verify_bench', 'seat', 'display_sheet', 'floor_marking'] },
  ],
  room: { theme: 'amber', depth: 'long', width: 'wide', ceiling: 'octa', light: 'troughs', floor: 'tiles', floorTone: 'cream', palette: 'coral', eye: 2.6, lens: 0.4, frame: 'pads', centre: 0.5 },
  draw(K) {
    const { hw, Dp } = K;
    const zR = Dp - 3.3;                 // the rail in front of the verifier's floor
    const zEnd = Dp - 4.5;               // the help line, the pods and the project rooms all end here (a cross aisle follows)
    const xL = -hw + 2.9, xR = hw - 4.0; // the middle of the left aisle and of the right aisle
    const zLane = Dp - 3.9;              // the lane crosses the room here, in front of the rail
    const xc0 = (xL + xR) / 2;           // the middle of the pod floor

    // ---- The lane: the one path of a request, in on the left and out on the right (a U painted on the deck) ----
    const zTop = 1.95, b = 0.3;
    K.mark('floor_marking', [[xL - b, zTop], [xL - b, zLane + b], [xR + b, zLane + b], [xR + b, zTop],
                             [xR - b, zTop], [xR - b, zLane - b], [xL + b, zLane - b], [xL + b, zTop]], { style: 'line' });

    // ---- Entry band: the open way in, the request counter on the left, the hand-over counter on the right ----
    K.door('door', 0, 0, 2.2);                                        // the way in, open
    K.counter('reception_desk', -hw * 0.55, 1.0, 2.2, { label: 'REQUESTS' });
    K.seat('seat', -hw * 0.55 + 0.7, 2.3);                            // the Nous who takes requests
    K.counter('handover_counter', hw * 0.55, 1.0, 2.2, { label: 'HAND-OVER' });
    K.seat('seat', hw * 0.55 + 0.7, 2.3);                             // the Nous who hands work over
    for (const s of [-1, 1]) for (const z of [0.75, 1.5]) K.seat('seat', s * (hw - 0.95), z);   // clients who wait

    // ---- Help line: six answer consoles against the left wall, each with its call on a wall screen ----
    const zh0 = 3.2, ph = (zEnd - zh0) / 6;
    for (let i = 0; i < 6; i++) {
      const z = zh0 + i * ph;
      K.box('control_console', -hw + 0.6, -hw + 1.4, 0, 0.95, z, z + 1.3, { edge: true });
      K.sideScreen('display_sheet', -1, z + 0.1, z + 1.2, 1.2, 2.2);
      K.seat('seat', -hw + 1.95, z + 0.65);
    }
    K.sign('HELP LINE', -hw + 1.0, 2.6, zh0);

    // ---- Team pods: three wedges down the middle, in a zigzag. Lead desk at the tip, two team desks behind it,
    //      the pod's own board behind them. A dashed outline is the pod's floor. ----
    const zA = 2.3, pitch = (zEnd - zA) / 3, podLen = 3.5, gap = (pitch - podLen) / 2;
    for (let i = 0; i < 3; i++) {
      const xc = xc0 + (i % 2 === 0 ? 0.35 : -0.35), s0 = zA + i * pitch + gap, zp = s0 + 0.9;
      K.mark('floor_marking', [[xc - 2.05, s0], [xc + 2.05, s0], [xc + 2.05, s0 + podLen], [xc - 2.05, s0 + podLen]], { style: 'dash' });
      K.seat('seat', xc, zp - 0.6);
      K.desk('work_desk', xc, zp, 1.4);                               // the lead: takes a request or declines it
      for (const e of [-1, 1]) {
        K.seat('seat', xc + e * 1.1, zp + 1.15);
        K.desk('work_desk', xc + e * 1.1, zp + 1.7, 1.5);             // the team: makes the work
      }
      K.screen('display_sheet', xc - 1.0, xc + 1.0, 1.4, 2.3, zp + 2.55);   // the pod's board: its own requests
      K.sign('POD ' + (i + 1), xc, 2.5, zp + 2.55);
    }

    // ---- Project rooms: three glass rooms against the right wall; the last 1 m of each front is a shut door ----
    const xg = hw - 3.3, zp0 = 3.0, L = (zEnd - zp0) / 3, xt = hw - 1.75;
    for (let i = 0; i < 3; i++) {
      const z0 = zp0 + i * L, zc = z0 + L / 2;
      K.glass('partition', xg, z0, hw, z0, 2.5);                      // the glass between this room and the one before
      K.glass('partition', xg, z0, xg, z0 + L - 1.0, 2.5);            // the glass front along the aisle
      K.door('door', xg, z0 + L - 0.95, 0.9, 2.2, { at: xg, closed: true });   // the room's door, shut, in the glass front along the aisle
      K.roundTable('meeting_table', xt, zc, 0.7);
      for (const ex of [-1, 1]) for (const ez of [-1, 1]) K.seat('seat', xt + ex * 0.85, zc + ez * 0.85);
      K.sideScreen('display_sheet', 1, z0 + 0.9, z0 + L - 0.9, 1.1, 2.5);   // the brief both sides agreed
      K.sign('ROOM ' + (i + 1), xg, 2.75, z0 + (L - 1.0) / 2);
    }
    K.glass('partition', xg, zEnd, hw, zEnd, 2.5);                    // the far end of the last room

    // ---- Verifier's floor: behind the rail, under the request board. No team desk stands here. ----
    K.mark('floor_marking', [[-hw + 0.6, zR + 0.15], [hw - 0.6, zR + 0.15], [hw - 0.6, Dp - 0.5], [-hw + 0.6, Dp - 0.5]], { style: 'fill' });
    K.rail('guard_rail', -hw + 0.6, zR, -0.9, zR);
    K.rail('guard_rail', 0.9, zR, hw - 0.6, zR);                      // the gap in the middle is where work is passed in
    for (const e of [-1, 1]) {
      K.seat('seat', e * hw * 0.42, Dp - 2.45);
      K.desk('verify_bench', e * hw * 0.42, Dp - 1.85, 2.2);
      K.sign('VERIFIER', e * hw * 0.42, 1.3, zR);
    }
    K.backScreen('display_sheet', -hw * 0.5, hw * 0.5, 1.4, 2.8);     // the request board: numbers and states, never names
    K.sign('REQUEST BOARD', 0, 3.0, Dp - 0.15);
  },
});

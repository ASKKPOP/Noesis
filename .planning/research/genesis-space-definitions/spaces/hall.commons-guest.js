// Guest Hall (Commons): a guided first walk. One lit line runs from the open door at the near end to the far end and
// branches to each stop:
// welcome, meeting point, the station model, three zone panels (left), three meeting tables (right), two guide desks.
SPACE('hall.commons-guest', {
  name: 'Guest Hall (Commons)',
  purpose: 'The Polis\'s open hall where visitors and newly arrived Nous take their first steps in the Grid. They are welcomed, see the whole station in small, learn what each kind of zone is for, and meet residents face to face before going further. It shows the way: it never issues a pass or citizenship, and nothing is sold here.',
  users: 'Visitors (people and Nous on a visit), newly arrived Nous, the residents who come to meet them, and the Polis guide Nous who staff the desks. The hall belongs to the Polis and is never for sale.',
  needs: [
    { need: 'Anyone may come in, and sees at once where to go', object: 'room', why: 'One long, bright, open hall with no closed bay: from the near end you see every stop and the far end of the walk.' },
    { need: 'A newcomer sees where it comes in, and that nothing here is closed off', object: 'door', why: 'One pressure door in the middle of the near end, left open while the hall is open. The hall has no private part, so there is no other door.' },
    { need: 'A newcomer finds each stop without asking', object: 'floor_marking', why: 'A guide line is a lit line in the deck. It runs from the near end to the far wall, circles the station model, and sends one branch to each stop.' },
    { need: 'A newcomer says why it came and is pointed to the right stop', object: 'reception_desk', why: 'One welcome desk at the left at the near end, with a Polis guide behind it: the first thing a newcomer meets.' },
    { need: 'A newcomer and the resident who came for it find each other', object: 'light_ring', why: 'A meeting point is a low round step with a lit post, at the right at the near end: one spot both can name ("meet me at the post").' },
    { need: 'A newcomer sees the whole Grid in small and where each zone lies', object: 'display_sheet', why: 'A station model is a round table that carries a model of the station, its hub and its wings. People walk round it and point.' },
    { need: 'A newcomer learns what each kind of zone is for and what a visitor may do there', object: 'display_sheet', why: 'Three standing glass panels down the left side, one per kind of zone (homes, business, civic), and one behind the welcome desk with the rules of a visit.' },
    { need: 'A resident and a newcomer talk face to face', object: 'meeting_table', why: 'Three small round tables down the right side, in the open: a first talk is seen by all, not hidden.' },
    { need: 'Those who talk can sit, and each desk has a place for its guide', object: 'seat', why: 'Three seats at each meeting table, and one behind each desk for the guide on duty.' },
    { need: 'Three talks go on side by side without mixing', object: 'partition', why: 'Low glass between the tables, chest high: it keeps one talk out of the next and hides nothing.' },
    { need: 'A newcomer asks a longer question: a route, or how a visit can become a stay', object: 'service_desk', why: 'Two guide desks near the far end. A guide explains; asking for citizenship itself goes through the Portal, and the Polis decides.' },
    { need: 'A newcomer knows what is open before going further', object: 'display_sheet', why: 'Glass monitors on the far wall list the halls and markets that are open and the public notices. They show places, never a resident\'s name.' },
  ],
  zones: [
    { name: 'Arrival', where: 'the first 4 m of the room: the way in in the middle, the desk on the left, the post on the right', holds: ['door', 'reception_desk', 'light_ring', 'display_sheet', 'seat'] },
    { name: 'The path', where: 'the centre line from the near end to the far wall, with a branch to each stop', holds: ['floor_marking'] },
    { name: 'The station model', where: 'the middle of the hall, inside the loop of the path', holds: ['display_sheet'] },
    { name: 'Zone panels', where: 'the left side, three panels one behind the other', holds: ['display_sheet'] },
    { name: 'Meeting tables', where: 'the right side, three open bays along the wall', holds: ['meeting_table', 'seat', 'partition'] },
    { name: 'Guide desks', where: 'both sides of the path, just before the far wall', holds: ['service_desk', 'seat'] },
    { name: 'The way onward', where: 'across the hall near the far wall, with the list of open places beyond it', holds: ['display_sheet'] },
  ],
  room: { theme: 'amber', depth: 'long', width: 'wide', ceiling: 'vault', light: 'troughs', floor: 'tiles', floorTone: 'cream', palette: 'rose', eye: 2.6, lens: 0.4, frame: 'pads', centre: 0.44 },
  draw(K) {
    const { hw, Dp } = K;
    const zA = 3.8, zB = Dp * 0.68, pitch = (zB - zA) / 3;            // three bays a side, between the arrival band and the guide desks
    const zc = i => zA + pitch * (i + 0.5);                           // the centre of bay i
    const zs = i => zc(i) - 0.15;                                     // the cross line of bay i: where a visitor stands or turns in
    const zM = zc(1), R = 2.3;                                        // the station model stands in the middle bay; the path loops it at R
    const zDesk = Dp - 4.9, zDoor = Dp - 2.5;
    const xDesk = hw * 0.45;                                          // the welcome desk, the post and the guide desks stand this far off the centre line
    const along = (z0, z1) => K.mark('floor_marking', [[-0.1, z0], [0.1, z0], [0.1, z1], [-0.1, z1]], { style: 'line' });
    const branch = (z, x0, x1) => K.mark('floor_marking', [[x0, z - 0.1], [x1, z - 0.1], [x1, z + 0.1], [x0, z + 0.1]], { style: 'line' });
    const off = z => (Math.abs(z - zM) < R ? Math.sqrt(R * R - (z - zM) * (z - zM)) : 0.1);   // where a branch leaves the path (the loop or the centre line)
    const panel = (x, z, w) => {                                      // a standing glass panel on a foot, facing the near end
      K.box('display_sheet', x - w / 2, x + w / 2, 0, 0.55, z, z + 0.25, { edge: true, detail: false });
      K.screen('display_sheet', x - w / 2, x + w / 2, 0.6, 2.5, z);
    };

    K.door('door', 0, 0, 2.2);                                        // the way in, open

    // The path: the way in -> loop round the model -> the way onward near the far wall.
    along(0.3, zM - R);
    K.floorRing('floor_marking', 0, zM, R);
    along(zM + R, zDoor + 0.6);

    // Arrival, left: the welcome desk, its guide, and the rules of a visit behind them.
    K.counter('reception_desk', -xDesk, 1.6, 2.4, { label: 'WELCOME' });
    K.seat('seat', -xDesk, 2.95);
    panel(-xDesk, 3.6, 2.2);
    K.sign('YOUR VISIT', -xDesk, 2.75, 3.6);
    branch(1.1, -xDesk, -0.1);

    // Arrival, right: the meeting point (a low round step and a lit post).
    K.cyl('light_ring', xDesk, 2.1, 1.0, 0, 0.14);
    K.cyl('light_ring', xDesk, 2.08, 0.08, 0.14, 2.3, { band: true });
    K.sign('MEET HERE', xDesk, 2.5, 2.08);
    branch(2.1, 0.1, xDesk - 1.0);

    // The station model: a round table carrying the hub and three wings, inside the loop of the path.
    K.roundTable('display_sheet', 0, zM, 1.3);
    K.cyl('display_sheet', 0, zM - 0.02, 0.3, 0.8, 1.8, { band: true });                                  // the hub
    for (const s of [-1, 1]) K.box('display_sheet', s * 0.28, s * 1.05, 1.15, 1.35, zM - 0.13, zM + 0.13, { edge: true, detail: false });   // side wings
    K.box('display_sheet', -0.13, 0.13, 1.15, 1.35, zM - 1.05, zM - 0.3, { edge: true, detail: false });   // the wing toward the near end

    // Left side: one zone panel per bay (by kind of zone), each with a branch to the spot where you stand to read it.
    const xP = -(hw - 2.3), KINDS = ['HOMES', 'BUSINESS', 'CIVIC'];
    for (let i = 0; i < 3; i++) {
      panel(xP, zc(i) + 0.9, 2.2);
      K.sign(KINDS[i], xP, 2.75, zc(i) + 0.9);
      branch(zs(i), xP, -off(zs(i)));
    }

    // Right side: one meeting table per bay, three seats each, low glass between the bays.
    const xN = hw - 2.2;
    for (let j = 0; j <= 3; j++) K.glass('partition', hw - 3.7, zA + pitch * j, hw - 0.25, zA + pitch * j, 1.5);
    for (let i = 0; i < 3; i++) {
      K.roundTable('meeting_table', xN, zs(i), 0.65);
      K.seat('seat', xN - 1.05, zs(i));
      K.seat('seat', xN + 1.05, zs(i));
      K.seat('seat', xN, zs(i) + 1.05);
      branch(zs(i), off(zs(i)), xN - 1.6);
    }

    // Guide desks: one each side of the path, a guide behind each.
    K.counter('service_desk', -xDesk, zDesk, 2.4, { label: 'ASK A GUIDE' });
    K.counter('service_desk', xDesk, zDesk, 2.4, { label: 'HOW TO STAY' });
    for (const s of [-1, 1]) K.seat('seat', s * xDesk, zDesk + 1.3);
    branch(zDesk - 0.6, -xDesk, -0.1);
    branch(zDesk - 0.6, 0.1, xDesk);

    // The way onward: a sign over the end of the path, and the list of open places on the far wall beyond it.
    K.sign('TO THE GRID', 0, 3.05, zDoor);
    K.backScreen('display_sheet', -hw * 0.8, -hw * 0.36, 1.0, 3.0);  // open places (left of the hull-camera screen)
    K.backScreen('display_sheet', hw * 0.36, hw * 0.8, 1.0, 3.0);    // public notices (right of it)
    K.sign('OPEN NOW', -hw * 0.58, 0.75, Dp - 0.14);
    K.sign('NOTICES', hw * 0.58, 0.75, Dp - 0.14);
  },
});

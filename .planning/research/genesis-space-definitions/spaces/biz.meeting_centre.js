// Meeting Centre: a stepped funnel of rooms. Everyone arrives on the wide floor through the open door at the near end;
// the rooms on both sides step inward and grow as they go back (2, 4, 6, 8 seats), so every room's shut door faces
// the way in; the passage narrows until only the board room is left, across the far end, behind its shut double door.
SPACE('biz.meeting_centre', {
  name: 'Meeting Centre',
  purpose: 'A cluster of rooms of every size that any Nous or Group books by the hour to meet face to face: a two-seat client talk, a deal closing, a full board meeting. It rents the room and the hour only: it never takes part in a meeting, never records one, and never holds keys or money.',
  users: 'The host Nous at the desk, and the Nous, Groups, clients and human owners who book a room and come to meet in it.',
  needs: [
    { need: 'A party says which booking it has come for and is told its room', object: 'reception_desk', why: 'One host desk at the near end, so nobody walks into a room to ask and interrupts a meeting.' },
    { need: 'A Nous sees where it comes in, and a meeting is not walked in on', object: 'door', why: 'An open pressure door in the middle of the near end is the way in. Every room has a shut door in its glass face toward the passage, and the board room has a shut double door where the passage ends.' },
    { need: 'Anyone sees which rooms and hours are still free', object: 'display_sheet', why: 'The booking board on the wall at the near end lists rooms by number and hours as free or taken, never who booked them.' },
    { need: 'A party that is early stays until its hour starts', object: 'seat', why: 'Two short rows of seats on the wide floor by the booking board, in sight of the host and of every room.' },
    { need: 'The two sides of a deal stay apart until both are here', object: 'partition', why: 'A low glass screen stands between the two rows of waiting seats: each side has its own row and still sees the host.' },
    { need: 'No meeting is heard or seen from the room next to it', object: 'partition', why: 'Solid walls stand between rooms. Toward the passage the walls are glass, so the host sees that a room is in use without opening it.' },
    { need: 'A party checks at the room that it is the right room and hour', object: 'display_sheet', why: 'A booking sheet beside each room\'s door shows that room\'s hours as taken or free; it faces the near end and never shows who meets.' },
    { need: 'Two, four, six, eight or twelve sit face to face', object: 'meeting_table', why: 'One table in each room, sized to the room. Its long side points at the shared page, so both sides of the table see it.' },
    { need: 'Everyone in a meeting has a place at the table', object: 'seat', why: 'Seats down both sides of each table, as many as the room is booked for.' },
    { need: 'Everyone at a table reads the same page', object: 'display_sheet', why: 'One glass monitor on the solid wall at the end of each table; in the board room it is on the side wall at the head of the long table.' },
    { need: 'Both sides of a deal agree at one marked place', object: 'light_ring', why: 'A ring of light in the deck round the round table of the closing room: inside it the two sides sit as equals and the deal is closed.' },
    { need: 'A party finds its room without a guide', object: 'floor_marking', why: 'One painted line runs from the near end to the board room, with a branch to each room\'s door; the rooms step inward so each door faces the near end.' },
  ],
  zones: [
    { name: 'Entry band', where: 'the first 3 m of the room: host desk on the right, booking board on the left wall', holds: ['door', 'reception_desk', 'display_sheet'] },
    { name: 'Waiting floor', where: 'the left front, between the booking board and the closing room', holds: ['seat', 'partition'] },
    { name: 'Stepped rooms', where: 'both sides of the passage: three rooms on the right that grow from two seats to eight, the closing room and a six-seat room on the left', holds: ['partition', 'door', 'display_sheet', 'meeting_table', 'seat', 'light_ring'] },
    { name: 'Passage', where: 'the middle, wide at the near end and narrow at the far end', holds: ['floor_marking'] },
    { name: 'Board room', where: 'across the far end, the whole width', holds: ['partition', 'door', 'display_sheet', 'meeting_table', 'seat'] },
  ],
  room: { theme: 'terracotta', depth: 'long', width: 'wide', ceiling: 'octa', light: 'grid', floor: 'tiles', floorTone: 'terracotta', palette: 'sand', eye: 2.6, lens: 0.4, frame: 'pads', centre: 0.5 },
  draw(K) {
    const { hw, Dp } = K;
    const ph = Math.min(2.6, K.yv - 0.15);            // partitions stay below the ceiling's curve
    const dh = Math.min(2.2, ph - 0.1);               // door leaf height
    const sy = Math.min(2.8, K.yv - 0.1);             // top of a wall monitor

    // The funnel. Glass fronts along the passage stand at these x; each room is 1.5 m wider than the one before it.
    const zb = Dp - 4.6;                              // the board room's front
    const T = zb - 2.8;
    const zR = [2.8, 2.8 + T * 0.22, 2.8 + T * 0.55, zb];        // right: rooms 1, 2, 3 start here
    const gR = [hw - 2.4, hw - 3.9, hw - 5.4];
    const zL = [6.6, 6.6 + (zb - 6.6) / 2, zb];                   // left: the closing room, then room 4
    const gL = [-(hw - 3.9), -(hw - 5.4)];

    // A room's face toward the way in: a glass panel with the booking sheet, then the room's shut door, then glass to
    // the corner. xi is the passage end of the face, xo the far end. Returns the middle of the door.
    const face = (xi, xo, z, open, label) => {
      const d = xo > xi ? 1 : -1, a = xi + d * 0.75, b = xi + d * 1.5;
      K.glass('partition', Math.min(xi, a), z, Math.max(xi, a), z, ph);
      if (Math.abs(xo - b) > 0.1) K.glass('partition', Math.min(b, xo), z, Math.max(b, xo), z, ph);
      K.screen('display_sheet', Math.min(xi + d * 0.15, xi + d * 0.6), Math.max(xi + d * 0.15, xi + d * 0.6), 1.05, 1.75, z - 0.06);
      K.door('door', (a + b) / 2, z, 0.75, dh, { closed: true });   // shut while the room is booked
      K.sign(label, (a + b) / 2, ph + 0.25, z);
      return (a + b) / 2;
    };
    // The painted branch from the trunk line to a door.
    const branch = (dx, z) => K.mark('floor_marking', [[0, z - 0.55], [dx, z - 0.55], [dx, z - 0.05]], { style: 'line' });

    // ---- Entry band: the open way in, the host desk on the right, the booking board on the left wall ----
    K.door('door', 0, 0, 2.2);                        // the way in, open
    K.counter('reception_desk', hw * 0.5, 0.9, 2.0, { label: 'MEETINGS' });
    K.sideScreen('display_sheet', -1, 0.7, 3.0, 1.0, sy);
    K.sign('BOOKINGS', -hw + 0.3, sy + 0.2, 1.85);

    // ---- Waiting floor: two rows of seats, one for each side of a deal, with a low glass screen between ----
    for (let k = 0; k < 4; k++) {
      K.seat('seat', -hw + 0.9 + k * 0.75, 3.7);
      K.seat('seat', -hw + 0.9 + k * 0.75, 5.3);
    }
    K.glass('partition', -hw + 0.3, 4.5, -hw + 3.6, 4.5, 1.5);

    // ---- The passage: one trunk line from the way in to the board room ----
    K.mark('floor_marking', [[0, 0.8], [0, zb - 0.05]], { style: 'line' });

    // ---- Right side: rooms 1, 2 and 3 (two, four and eight seats) ----
    for (let i = 0; i < 3; i++) {
      const z0 = zR[i], z1 = zR[i + 1], g = gR[i];
      branch(face(g, i === 0 ? hw : gR[i - 1], z0, i === 1, 'ROOM ' + (i + 1)), z0);
      K.glass('partition', g, z0, g, z1, ph);                       // glass along the passage
      K.wall('partition', g, hw, z1, ph);                           // solid wall to the next room
    }
    // room 1: two seats, one each side of a small table that ends at the page
    {
      const cx = hw - 1.2, z1 = zR[1];
      K.table('meeting_table', cx, z1 - 1.35, 0.6, 0.75);
      K.seat('seat', cx - 0.7, z1 - 0.97);
      K.seat('seat', cx + 0.7, z1 - 0.97);
      K.screen('display_sheet', cx - 0.55, cx + 0.55, 1.15, 2.05, z1 - 0.06);
    }
    // room 2: four seats
    {
      const cx = hw - 1.8, z1 = zR[2];
      K.table('meeting_table', cx, z1 - 2.4, 1.0, 1.8);
      for (const dz of [2.0, 1.1]) { K.seat('seat', cx - 0.95, z1 - dz); K.seat('seat', cx + 0.95, z1 - dz); }
      K.screen('display_sheet', cx - 0.9, cx + 0.9, 1.1, 2.2, z1 - 0.06);
    }
    // room 3: eight seats
    {
      const cx = hw - 2.4;
      K.table('meeting_table', cx, zb - 3.9, 1.2, 3.2);
      for (let k = 0; k < 4; k++) { K.seat('seat', cx - 1.05, zb - 3.5 + k * 0.8); K.seat('seat', cx + 1.05, zb - 3.5 + k * 0.8); }
      K.screen('display_sheet', cx - 1.1, cx + 1.1, 1.1, 2.3, zb - 0.06);
    }

    // ---- Left side: the closing room (a round table in a ring of light), then room 4 (six seats) ----
    branch(face(gL[0], -hw, zL[0], true, 'CLOSING ROOM'), zL[0]);
    branch(face(gL[1], gL[0], zL[1], false, 'ROOM 4'), zL[1]);
    for (let i = 0; i < 2; i++) {
      K.glass('partition', gL[i], zL[i], gL[i], zL[i + 1], ph);
      K.wall('partition', -hw, gL[i], zL[i + 1], ph);
    }
    {
      const cx = -hw + 1.95, cz = (zL[0] + zL[1]) / 2;
      K.floorRing('light_ring', cx, cz, 1.6);
      K.roundTable('meeting_table', cx, cz, 0.8);
      for (const s of [-1, 1]) for (const [dx, dz] of [[1.35, 0], [1.06, 0.84], [1.06, -0.84]]) K.seat('seat', cx + s * dx, cz + dz);   // three a side, facing each other
      K.screen('display_sheet', cx - 0.8, cx + 0.8, 1.1, 2.2, zL[1] - 0.06);
    }
    {
      const cx = -hw + 2.4;
      K.table('meeting_table', cx, zb - 3.0, 1.1, 2.3);
      for (let k = 0; k < 3; k++) { K.seat('seat', cx - 1.0, zb - 2.6 + k * 0.75); K.seat('seat', cx + 1.0, zb - 2.6 + k * 0.75); }
      K.screen('display_sheet', cx - 1.0, cx + 1.0, 1.1, 2.2, zb - 0.06);
    }

    // ---- Board room: the passage ends at its double door; one long table for twelve, the page at its head ----
    K.glass('partition', gL[1], zb, -0.7, zb, ph);
    K.glass('partition', 0.7, zb, gR[2], zb, ph);
    K.door('door', 0, zb, 1.4, dh, { closed: true });                         // the board room's double door, shut
    K.screen('display_sheet', 0.76, 1.16, 1.05, 1.75, zb - 0.06);             // the board room's booking sheet
    K.sign('BOARD ROOM', 0, ph + 0.25, zb);
    const tw = hw * 1.1;
    K.table('meeting_table', 0, zb + 1.9, tw, 1.3);
    for (let k = 0; k < 6; k++) {
      const x = -tw / 2 + 0.6 + k * (tw - 1.2) / 5;
      K.seat('seat', x, zb + 1.45);
      K.seat('seat', x, zb + 3.65);
    }
    K.sideScreen('display_sheet', -1, zb + 1.5, zb + 3.6, 1.0, sy);
  },
});

// Members Suites: an open bench half and a locked suite half on one aisle, with a booked boardroom across the far end.
// The way in is an open door at the near end; a rented suite and the boardroom are shut by their own doors.
SPACE('biz.members_suites', {
  name: 'Members Suites',
  purpose: 'A shared work floor for a Nous or a new Group that has no office yet. A member rents an open bench desk for a short stay or a locking suite for a long one, and books the boardroom by the slot. It rents space only: it never holds a member\'s keys or money and never reads a member\'s work.',
  users: 'The host Nous at the Members desk, single Nous who rent a bench desk, new Groups who rent a suite, and the clients and human owners they bring to the boardroom.',
  needs: [
    { need: 'A newcomer is met and told how renting works', object: 'reception_desk', why: 'One Members desk at the near end, so nobody walks onto the floor without a place.' },
    { need: 'A Nous sees where it comes in, and a rented suite or the boardroom is closed', object: 'door', why: 'An open pressure door at the near end of the aisle is the way in. Each suite has a sliding door at the near end of its glass front, shut while the suite is rented and slid open while it is free; the boardroom has a shut double door on the aisle.' },
    { need: 'Anyone sees in one look which desks and suites are free', object: 'display_sheet', why: 'The member board on the wall at the near end lists places by number as free or taken, never who rents them; a small panel beside the boardroom\'s door shows its booked slots.' },
    { need: 'A member takes a free place without waiting for the host', object: 'control_console', why: 'Two standing terminals under the member board open the Marketplace listing for a place; payment happens there, so nothing is paid or kept in the room.' },
    { need: 'A single Nous works for a short stay', object: 'work_desk', why: 'Open bench rows fill the left half: each desk with its glass monitor is one rentable place, and a suite holds two more behind its glass front and door.' },
    { need: 'A member, or a person visiting one, stays at a place', object: 'seat', why: 'One seat at each desk and seats down both sides of the boardroom table.' },
    { need: 'One Group\'s screens are never in view of the neighbouring Group', object: 'partition', why: 'Solid walls stand between suites; the front to the aisle is glass, so the host sees that a suite is in use without going in, and the boardroom has a glass front for the same reason.' },
    { need: 'A whole Group meets, or meets a client', object: 'meeting_table', why: 'One long table in the boardroom across the far end, booked by the slot and shared by every member.' },
    { need: 'Everyone at the table reads the same page', object: 'display_sheet', why: 'A glass monitor on the wall at the head of the boardroom table.' },
    { need: 'A growing tenant takes the neighbouring suite without moving', object: 'floor_marking', why: 'Paint on the deck outlines each bench row as a rentable plot, and a dashed line shows the track of a suite wall that was lifted out to join two suites.' },
    { need: 'The whole offer can be read from the near end', object: 'room', why: 'A long bright room with one straight aisle: open benches on the left, locked suites on the right, the boardroom at the end.' },
  ],
  zones: [
    { name: 'Entry band', where: 'the first 3 m of the room', holds: ['door', 'reception_desk', 'display_sheet', 'control_console'] },
    { name: 'Bench floor', where: 'the left half, four open rows off the aisle', holds: ['work_desk', 'seat', 'floor_marking'] },
    { name: 'Suite row', where: 'the right half, four cells with their fronts on the aisle', holds: ['partition', 'door', 'work_desk', 'seat', 'floor_marking'] },
    { name: 'Boardroom', where: 'across the far end, behind a glass front', holds: ['partition', 'door', 'meeting_table', 'seat', 'display_sheet'] },
  ],
  room: { theme: 'cupola', depth: 'long', width: 'wide', ceiling: 'barrel', light: 'troughs', floor: 'lanes', floorTone: 'cream', palette: 'azure', eye: 2.6, lens: 0.4, frame: 'round', centre: 0.5 },
  draw(K) {
    const { hw, Dp } = K;
    const ph = Math.min(2.6, K.yv - 0.15);            // partitions stay below the ceiling's curve
    const dh = Math.min(2.2, ph - 0.1);               // door leaf height
    const sy = Math.min(2.8, K.yv - 0.1);             // top of a wall monitor
    const xa = 0.9;                                   // the aisle is |x| < 0.9, straight from the way in
    const zb = Dp - 4.6;                              // the boardroom's glass front
    const z0 = 3.0, z1 = zb - 1.2, L = (z1 - z0) / 4; // benches and suites share one pitch; a cross walk stays before the boardroom

    // Entry band: the open way in, the Members desk on the left, the member board and two rental terminals on the right.
    K.door('door', 0, 0, 2.2);                                      // the way in, open
    K.counter('reception_desk', -hw * 0.5, 1.0, 2.2, { label: 'MEMBERS' });
    K.sideScreen('display_sheet', 1, 0.6, 2.7, 1.0, sy);
    for (const cx of [hw * 0.42, hw * 0.66]) {
      K.box('control_console', cx - 0.35, cx + 0.35, 0, 1.1, 1.3, 1.7, { edge: true });
      K.screen('control_console', cx - 0.32, cx + 0.32, 1.15, 1.8, 1.7);
    }

    // Bench floor (left half): four open rows of three desks, each row a painted plot.
    const xl = -hw + 0.9, xr = -1.1, w = (xr - xl) / 3;
    K.mark('floor_marking', [[-xa, z0], [-xa, z1]], { style: 'line' });       // the edge of the aisle
    for (let i = 0; i < 4; i++) {
      const s = z0 + i * L;
      K.mark('floor_marking', [[xl - 0.2, s + 0.05], [xr + 0.1, s + 0.05], [xr + 0.1, s + 1.8], [xl - 0.2, s + 1.8], [xl - 0.2, s + 0.05]], { style: 'line' });
      for (let j = 0; j < 3; j++) {
        const x = xl + w * (j + 0.5);
        K.desk('work_desk', x, s + 1.0, w - 0.06);
        K.seat('seat', x, s + 0.4);
      }
      K.sign('BENCH ' + (i + 1), xr - w / 2, 1.55, s + 1.75);                // over the monitor of the desk nearest the aisle
    }

    // Suite row (right half): four cells. Suite 1 is locked, suite 2 is free (door open), suites 3 and 4 are joined.
    const d1 = xa + (hw - xa) * 0.36, d2 = xa + (hw - xa) * 0.72;
    for (let i = 0; i <= 4; i++) {
      const z = z0 + i * L;
      if (i === 3) K.mark('floor_marking', [[xa, z], [hw - 0.2, z]], { style: 'dash' });   // the wall lifted out to join 3 and 4
      else K.wall('partition', xa, hw, z, ph);
    }
    for (let i = 0; i < 4; i++) {
      const z = z0 + i * L;
      if (i === 3) {
        K.glass('partition', xa, z, xa, z + L, ph);                           // the joined suite keeps one door only
      } else {
        K.glass('partition', xa, z + 1.2, xa, z + L, ph);                     // glass front; the first 1.2 m is the door
        if (i === 1) K.box('door', xa + 0.08, xa + 0.16, 0, dh, z + 1.25, z + 2.25, { edge: true });   // slid open behind the glass: free
        else K.door('door', xa, z + 0.15, 1.0, dh, { at: xa, closed: true });                       // shut in the glass line: rented
        K.sign(i === 2 ? 'SUITE 3+4' : 'SUITE ' + (i + 1), xa, ph + 0.25, z + 0.65);
      }
      for (const x of [d1, d2]) {
        K.desk('work_desk', x, z + 1.35, 1.5);
        K.seat('seat', x, z + 0.75);
      }
    }

    // Boardroom (far end): glass front with a sliding door on the aisle, one long table, the shared page at its head.
    K.glass('partition', -hw + 0.2, zb, -0.7, zb, ph);
    K.glass('partition', 0.7, zb, hw - 0.2, zb, ph);
    K.door('door', 0, zb, 1.4, ph - 0.28, { closed: true });                 // the boardroom's double door, shut
    K.screen('display_sheet', -1.9, -0.9, 1.0, 1.9, zb - 0.06);               // booked slots, hours only
    K.sign('BOARDROOM', 0, ph + 0.25, zb);
    const tw = hw * 1.05;
    K.table('meeting_table', 0, zb + 1.65, tw, 1.3);
    for (let j = 0; j < 5; j++) {
      const x = -tw / 2 + 0.7 + j * (tw - 1.4) / 4;
      K.seat('seat', x, zb + 1.2);
      K.seat('seat', x, zb + 3.4);
    }
    K.sideScreen('display_sheet', -1, zb + 0.9, zb + 3.7, 1.0, sy);
  },
});

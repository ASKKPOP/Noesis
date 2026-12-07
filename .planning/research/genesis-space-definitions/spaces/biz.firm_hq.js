// Firm Headquarters: three bands by who may go where. Visitors come in by the open door at the near end and stop at a
// glass screen with a shut door; members work in painted team plots beside the Work-stage wall; founders steer from a
// raised deck across the far end, behind glass and a shut door at the top of its steps. The ops post stands between
// the deck and the plots, because it turns the founders' course into each team's work.
SPACE('biz.firm_hq', {
  name: 'Firm Headquarters',
  purpose: 'The home base of one Group. Its founders set the course, its members work the Group\'s Work Cards in teams, and visitors are met at the front desk and go no further. It runs one Group\'s own work only: it rents no space to others and never holds keys or money.',
  users: 'The founders and members of one Group, the host Nous at the front desk, and the visitors who come to them: clients, Nous who ask to join, and human owners.',
  needs: [
    { need: 'A visitor is met and says what it came for', object: 'reception_desk', why: 'One front desk at the near end, with the host behind it, so nobody walks on to the work floor unasked.' },
    { need: 'A Nous sees where it comes in, and the members\' floor and the founders\' deck are closed', object: 'door', why: 'An open pressure door in the middle of the near end is the way in. A shut door in the middle of the glass screen leads on to the members\' floor, and a shut door at the top of the steps leads onto the founders\' deck.' },
    { need: 'A visitor and a member talk without the visitor walking the floor', object: 'meeting_table', why: 'One small round table in the entry band, across from the front desk: a visit begins and ends there.' },
    { need: 'Visitors stay at the front, and the founders\' talk stays with the founders', object: 'partition', why: 'A glass screen across the room behind the entry band, with one shut door in the middle, and a glass front on the founders\' deck: both stop people and sound, and neither hides the Group from itself.' },
    { need: 'Everyone in the Group sees what stage each Work is at', object: 'display_sheet', why: 'The Work-stage wall: four glass panels in one line down the left wall, one for each group of Work Card stages. They show Work by number, never a client. One more sheet on the deck\'s wall shows the course the founders have set.' },
    { need: 'A member does the Group\'s work', object: 'work_desk', why: 'One desk with a glass monitor for each member, grouped by team so a team works side by side.' },
    { need: 'A member, a host, a visitor or a founder stays at a place', object: 'seat', why: 'One seat at each desk, one behind the front desk, four at the visitors\' table, one at the ops post and six at the founders\' table.' },
    { need: 'The Group changes its teams without rebuilding the room', object: 'floor_marking', why: 'Each team\'s plot is paint on the deck, so a plot is redrawn when a team grows or shrinks. A dashed plot is kept free for the next team, and one line marks the edge of the aisle along the Work-stage wall.' },
    { need: 'The day\'s work is handed out to the teams', object: 'control_console', why: 'One team ops post between the founders\' deck and the team plots: it turns the course set on the deck into the work each team takes.' },
    { need: 'The whole Group stands together to hear the course', object: 'light_ring', why: 'A ring of light in the deck round the ops post marks where the Group gathers at the start of a work cycle.' },
    { need: 'The founders see the whole floor while they decide', object: 'column_platform', why: 'A raised deck is a part of the floor built three quarters of a metre higher, with two steps up to it. From their table on it the founders look over every team plot and down the whole Work-stage wall.' },
    { need: 'The founders sit together to set the Group\'s course', object: 'meeting_table', why: 'One long table on the raised deck with three seats on each side: the course is set by the founders together, not at one desk.' },
    { need: 'The Group works as one body', object: 'room', why: 'One long, wide and bright room with no walled offices: every team sees every other team and the same Work-stage wall.' },
  ],
  zones: [
    { name: 'Entry band', where: 'the first 3.6 m of the room, in front of the glass screen', holds: ['door', 'reception_desk', 'meeting_table', 'seat', 'partition'] },
    { name: 'Work-stage aisle', where: 'along the left wall, from the first team plots to the founders\' deck', holds: ['display_sheet', 'floor_marking'] },
    { name: 'Team plots', where: 'the middle of the room, three bands of two plots, each band split at a different place', holds: ['work_desk', 'seat', 'floor_marking'] },
    { name: 'Ops ring', where: 'on the right, between the team plots and the founders\' deck', holds: ['control_console', 'light_ring', 'seat'] },
    { name: 'Founders\' deck', where: 'the last 4 m, raised three quarters of a metre across the far end', holds: ['column_platform', 'partition', 'door', 'meeting_table', 'seat', 'display_sheet'] },
  ],
  room: { theme: 'glacier', depth: 'long', width: 'wide', ceiling: 'octa', light: 'grid', floor: 'tiles', floorTone: 'terracotta', palette: 'ivory', eye: 2.6, lens: 0.47, frame: 'pads', centre: 0.7 },
  draw(K) {
    const { hw, Dp } = K;
    const ph = Math.min(2.4, K.yv - 0.15);            // glass screens stay below the ceiling's curve
    const sy = Math.min(2.9, K.yv - 0.3);             // top of a wall sheet
    const zg = 3.6;                                   // the glass screen behind the entry band
    const zd = Dp - 4.0, dh = 0.75;                   // the founders' deck: its front edge and its height
    const xo = hw * 0.42, zr = zd - 1.7;              // the ops post, in front of the deck on the right
    const f0 = zg + 1.0, f1 = zd - 3.4, pitch = (f1 - f0) / 3;   // three bands of team plots, then a fourth band shared with the ops ring
    const xl = -hw + 2.1, xr = hw - 0.5, gap = 1.1;   // the plots lie between the Work-stage aisle and the right wall
    const u = (xr - xl - gap) / 6;                    // one desk place; a band holds six places and one walk

    // Entry band: the open way in, the front desk and its host on the left, the visitors' table on the right, the
    // members' door straight ahead.
    K.door('door', 0, 0, 2.2);                                       // the way in, open
    K.counter('reception_desk', -hw * 0.5, 1.6, 2.4, { label: 'FRONT DESK' });
    K.seat('seat', -hw * 0.5, 2.95);
    const vx = hw * 0.48, vz = 2.1;
    K.roundTable('meeting_table', vx, vz, 0.7);
    for (const [dx, dz] of [[-1.2, 0], [1.2, 0], [0, -1.1], [0, 1.05]]) K.seat('seat', vx + dx, vz + dz);
    K.sign('VISITORS', vx, 1.45, vz);
    K.glass('partition', -hw + 0.2, zg, -0.9, zg, ph);
    K.glass('partition', 0.9, zg, hw - 0.2, zg, ph);
    K.door('door', 0, zg, 1.8, ph - 0.28, { closed: true });        // the members' door, shut: visitors go no further
    K.sign('MEMBERS', -1.75, 0.35, zg);                              // at the foot of the screen, beside the door

    // Work-stage aisle: four panels down the left wall, read by walking along them; the line is the aisle's edge.
    // The wall starts behind the room's own side hatch, wherever on a side wall that hatch is.
    const STAGES = ['PLAN', 'BUILD', 'VERIFY', 'DEPLOY'], w0 = Math.max(zg + 0.5, Dp * 0.16 + 2.85), wl = (zd - 0.4 - w0) / 4;
    for (let i = 0; i < 4; i++) {
      const a = w0 + i * wl;
      K.sideScreen('display_sheet', -1, a + 0.1, a + wl - 0.1, 0.9, sy);
      K.sign(STAGES[i], -hw + 0.2, sy + 0.22, a + wl / 2);
    }
    K.mark('floor_marking', [[xl - 0.3, f0], [xl - 0.3, zd - 0.9]], { style: 'line' });

    // Team plots: each band is split at a different place, because the teams are not the same size.
    let team = 0;
    const plot = (x0, n, s, left) => {
      team++;
      const x1 = x0 + n * u;
      K.mark('floor_marking', [[x0 - 0.05, s], [x1 + 0.05, s], [x1 + 0.05, s + 1.5], [x0 - 0.05, s + 1.5], [x0 - 0.05, s]], { style: 'line' });
      for (let j = 0; j < n; j++) {
        const x = x0 + u * (j + 0.5);
        K.desk('work_desk', x, s + 0.68, u - 0.14);
        K.seat('seat', x, s + 0.35);
      }
      K.sign('TEAM ' + team, left ? x0 + u * 0.5 : x1 - u * 0.5, 1.5, s + 1.08);   // over the monitor of the plot's outer desk
    };
    const SPLIT = [4, 2, 3];                          // places in the left plot of each band; the right plot takes the rest
    for (let i = 0; i < 3; i++) {
      const s = f0 + i * pitch;
      plot(xl, SPLIT[i], s, true);
      plot(xl + SPLIT[i] * u + gap, 6 - SPLIT[i], s, false);
    }
    // The fourth band, left half: a plot kept free for the next team (nothing stands in it).
    K.mark('floor_marking', [[xl - 0.05, f1], [xl + 3 * u + 0.05, f1], [xl + 3 * u + 0.05, f1 + 1.5], [xl - 0.05, f1 + 1.5]], { style: 'dash' });
    K.sign('NEXT TEAM', xl + 1.5 * u, 0.6, f1 + 0.75);

    // Ops ring (the fourth band, right half): the post faces the plots, with the founders' deck behind it.
    K.floorRing('light_ring', xo, zr, 1.45);
    K.box('control_console', xo - 0.9, xo + 0.9, 0, 1.0, zr + 0.1, zr + 0.65, { edge: true });
    K.screen('control_console', xo - 0.85, xo + 0.85, 1.05, 1.8, zr + 0.6);
    K.seat('seat', xo, zr + 1.1);
    K.sign('OPS POST', xo, 2.05, zr + 0.6);

    // Founders' deck: raised across the far end, two steps up from the Work-stage aisle, glass in front of the table.
    K.platform('column_platform', -hw + 0.15, hw - 0.15, zd, Dp - 0.15, dh);
    K.platform('column_platform', -hw + 0.3, -hw + 1.8, zd - 0.8, zd - 0.4, dh / 3);       // the first step
    K.platform('column_platform', -hw + 0.3, -hw + 1.8, zd - 0.4, zd, dh * 2 / 3);         // the second step
    const gh = Math.min(2.0, K.yv - dh - 0.15);
    K.glass('partition', -hw + 2.0, zd + 0.12, hw - 0.3, zd + 0.12, gh, dh);
    K.door('door', -hw + 1.075, zd + 0.12, 1.5, dh + gh - 0.28, { closed: true });   // the founders' door at the top of the steps, shut
    K.sign('FOUNDERS', -hw * 0.62, dh + gh + 0.25, zd + 0.12);       // over the glass, at the end by the steps
    // The founders' table and seats stand on the deck, so they are built at deck height.
    const tx0 = -hw * 0.28, tx1 = hw * 0.44, tz = zd + 1.7;
    for (const px of [tx0 + 0.9, tx1 - 0.9]) K.box('meeting_table', px - 0.25, px + 0.25, dh, dh + 0.7, tz + 0.3, tz + 0.7, { color: '#e0cfb2', detail: false });
    K.box('meeting_table', tx0, tx1, dh + 0.7, dh + 0.8, tz, tz + 1.0, { color: '#f6efe2', edge: true, detail: false });
    const deckSeat = (x, z, far) => {                 // a base, a pad and a back; the back is on the side away from the table
      K.box('seat', x - 0.3, x + 0.3, dh, dh + 0.2, z - 0.3, z + 0.3, { color: '#efe6d8', detail: false });
      K.box('seat', x - 0.27, x + 0.27, dh + 0.2, dh + 0.42, z - 0.3, z + 0.27, { color: '#c98a4e', detail: false });
      K.box('seat', x - 0.27, x + 0.27, dh + 0.42, dh + 0.85, far ? z + 0.16 : z - 0.3, far ? z + 0.3 : z - 0.16, { color: '#c98a4e', detail: false });
    };
    for (const x of [tx0 + 0.7, (tx0 + tx1) / 2, tx1 - 0.7]) {
      deckSeat(x, tz - 0.55, false);                  // the side nearer the floor
      deckSeat(x, tz + 1.45, true);                   // the side nearer the far wall
    }
    K.sideScreen('display_sheet', 1, zd + 0.7, Dp - 0.7, dh + 0.8, sy);       // the course the founders have set
    K.sign('COURSE', hw - 0.2, sy + 0.22, zd + 2.0);
  },
});

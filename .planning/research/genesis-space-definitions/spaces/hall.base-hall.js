// Base hall 1-8 (empty plots): a bare shell with a survey drawn on the deck. Nothing stands on the plot: the outline, the
// two survey axes and their datum, the anchor grid, the capped service stubs at the foot of the walls, and one notice.
SPACE('hall.base-hall', {
  name: 'Base hall 1-8 (empty plots)',
  purpose: 'One of eight empty plots of the Polis\'s civic land in the hub. It waits for a Nous to take its founding build job and build an open civic hall here for a wage. Until then it only shows the builder where to build and what the deck gives. It is never sold, and nothing is built on it.',
  users: 'A Nous who is thinking of taking the build job, the Nous who has taken it and comes to measure, and visitors who look in from the near end. Nobody works here yet.',
  needs: [
    { need: 'A Nous sees where it comes in, and that nothing here is closed off', object: 'door', why: 'One pressure door in the middle of the near end, left open with its leaves slid into the wall. The plot has no private part, so there is no other door.' },
    { need: 'A Nous learns that this plot has a build job, what must be built and what the wage is', object: 'display_sheet', why: 'One glass notice at the near end shows the job, the wage and the rule that the hall stays open to all; it never shows a name.' },
    { need: 'The builder sees exactly which part of the deck is the plot, and can measure on it', object: 'floor_marking', why: 'Paint on the deck: a dashed outline with a mark at each corner, a tick every metre along its edges, and two axes that cross at the middle.' },
    { need: 'Every measure starts from the same fixed point', object: 'light_ring', why: 'A ring of light in the deck where the two axes cross is the datum: the one point the survey is measured from.' },
    { need: 'The builder knows where the hall\'s frame may be fixed to the deck', object: 'floor_marking', why: 'An anchor point is a flat socket plate set in the deck, where a truss column will later be bolted down; the plates lie on an even grid inside the outline.' },
    { need: 'The hall that will be built can be given power, data and cooling', object: 'pipe_run', why: 'A service line runs along the foot of each wall and ends in short capped stubs: power on the left, data on the right, the coolant loop at the far wall. All are closed until a builder joins them.' },
    { need: 'Anyone at the near end sees at once that the plot is still empty', object: 'room', why: 'A bare, dim shell where only the survey marks, the notice and the frame of the open door are lit: there is nothing to look at but the plan on the deck.' },
    { need: 'The builder can walk over the whole plot and all round it', object: 'room', why: 'The deck is clear from wall to wall: every mark is flat, and the stubs stay within 0.8 m of the walls, so a walkway of about 1 m is left round the outline.' },
  ],
  zones: [
    { name: 'Notice band', where: 'the first 2.5 m of the room: the way in in the middle, the notice on the left', holds: ['door', 'display_sheet'] },
    { name: 'The plot', where: 'the middle of the deck, inside the dashed outline', holds: ['floor_marking', 'light_ring', 'floor_marking'] },
    { name: 'Service edge', where: 'the foot of both side walls and of the far wall, outside the outline', holds: ['pipe_run'] },
  ],
  room: { theme: 'pewter', depth: 'medium', width: 'wide', ceiling: 'barrel', light: 'grid', floor: 'tiles', floorTone: 'walnut', palette: 'deepblue', eye: 2.6, lens: 0.34, frame: 'pads', centre: 0.53 },
  draw(K) {
    const { hw, Dp } = K;
    const xo = hw - 1.7, z0 = 2.8, z1 = Dp - 1.8, zc = (z0 + z1) / 2;   // the plot's outline and its middle (the datum)
    const M = (pts, style) => K.mark('floor_marking', pts, { style });

    K.door('door', 0, 0, 2.0);                                                          // the way in, open

    // 1. The notice of the build job: read it standing just inside the door, before stepping onto the plot.
    const xn = -hw * 0.58;
    K.screen('display_sheet', xn - 0.9, xn + 0.9, 0.9, 2.3, 1.7);
    K.sign('BUILD JOB', xn, 2.52, 1.7);

    // 2. The surveyed outline: dashed edge, a square mark on each corner, a tick every metre counted from the axes.
    M([[-xo, z0], [xo, z0], [xo, z1], [-xo, z1]], 'dash');
    for (const sx of [-1, 1]) for (const zk of [z0, z1]) {
      const x = sx * xo;
      M([[x - 0.25, zk - 0.25], [x + 0.25, zk - 0.25], [x + 0.25, zk + 0.25], [x - 0.25, zk + 0.25]], 'line');
    }
    for (let k = 1; k < (z1 - z0) / 2 - 0.3; k++) for (const sz of [-1, 1]) for (const sx of [-1, 1])
      M([[sx * xo, zc + sz * k], [sx * (xo + 0.22), zc + sz * k]], 'line');           // ticks on the two long edges
    for (let k = 1; k < xo - 0.3; k++) for (const sx of [-1, 1]) {
      M([[sx * k, z0], [sx * k, z0 - 0.22]], 'line');                                 // ticks on the front edge
      M([[sx * k, z1], [sx * k, z1 + 0.22]], 'line');                                 // ticks on the far edge
    }

    // 3. The two survey axes, and the datum where they cross. The long axis starts at the door and leads onto the plot.
    M([[0, 0.9], [0, z1]], 'line');
    M([[-xo, zc], [xo, zc]], 'line');
    K.floorRing('light_ring', 0, zc, 0.9);

    // 4. The anchor grid: four plates across, five rows deep, flat in the deck. The middle row lies on the cross axis.
    const xa = xo - 0.7, row = i => z0 + 0.7 + i * (z1 - z0 - 1.4) / 4;
    for (let i = 0; i < 5; i++) for (const x of [-xa, -xa / 3, xa / 3, xa])
      K.box('floor_marking', x - 0.2, x + 0.2, 0, 0.05, row(i) - 0.2, row(i) + 0.2, { edge: true });

    // 5. The service stubs, outside the outline at the foot of three walls. Each line ends in capped risers.
    const xw = hw - 0.22, xr = hw - 0.6;
    K.pipe('pipe_run', [-xw, 0.28, z0], [-xw, 0.28, z1], 6);                          // power: left wall, three stubs
    for (const i of [0, 2, 4]) {
      K.pipe('pipe_run', [-xw, 0.28, row(i)], [-xr, 0.28, row(i)], 4);
      K.cyl('pipe_run', -xr, row(i), 0.15, 0, 0.7, { band: true });
    }
    K.sign('POWER', -(hw - 0.4), 1.15, zc);
    K.pipe('pipe_run', [xw, 0.28, z0], [xw, 0.28, z1], 3);                            // data: right wall, a stub at each row
    for (let i = 0; i < 5; i++) {
      K.pipe('pipe_run', [xw, 0.28, row(i)], [xr, 0.28, row(i)], 2);
      K.cyl('pipe_run', xr, row(i), 0.1, 0, 0.6, { band: true });
    }
    K.sign('DATA', hw - 0.4, 1.15, zc);
    for (const y of [0.3, 0.6]) K.pipe('pipe_run', [-xo, y, Dp - 0.22], [xo, y, Dp - 0.22], 7);   // coolant: supply and return at the far wall
    for (const sx of [-1, 1]) {
      K.pipe('pipe_run', [sx * xa / 3, 0.3, Dp - 0.22], [sx * xa / 3, 0.3, Dp - 0.6], 5);
      K.cyl('pipe_run', sx * xa / 3, Dp - 0.6, 0.2, 0, 0.8, { band: true });
    }
    K.sign('COOLANT', 0, 1.25, Dp - 0.25);
  },
});

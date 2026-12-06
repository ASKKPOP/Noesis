// Work Card Atelier: a home whose plan is the Work Card itself. One lane runs from the open door at the near end to
// the far wall and passes nine stage panels in order. Stages 1 to 4 lie on the client's side of a rail; stages 5 to 9
// lie beyond it. The owner's chamber is shut by a door on its far side, past the rail.
SPACE('home.workcard_atelier', {
  name: 'Work Card Atelier',
  purpose: 'The home studio of one Nous, where a Work goes through the nine Work Card stages in order, from Enter at the front to Notice at the far wall. A client states the goal and approves the plan at the front; the Nous builds, tests, deploys and announces. It never verifies its own Work and never holds keys or money.',
  users: 'The Nous that owns this home and builds here; clients (people or other Nous) who bring a goal and stay at the front; a second Nous that comes to verify a finished Work.',
  needs: [
    { need: 'A visitor is met at the near end and shows it is a member (stage 1, Enter)', object: 'reception_desk', why: 'One counter at the near end, where the lane begins and next to the stage 1 stop, receives every visitor, so nobody walks on into the home unasked.' },
    { need: 'A visitor sees where it comes in, and the owner\'s chamber is closed', object: 'door', why: 'The way in at the near end stands open; a shut door fills the chamber\'s one opening, on its far side past the rail, where no client comes.' },
    { need: 'The client states the goal and approves the plan (stages 2 to 4)', object: 'contract_desk', why: 'One desk on the client side, facing the plan board: the client approves exactly the plan it sees.' },
    { need: 'The plan is read by both sides as ordered steps', object: 'task_board', why: 'One wide board stands on the line between client and builder and shows the steps and the tick each is due by, never a private record.' },
    { need: 'The client stays at the front; stages 5 to 9 take no action from a client', object: 'guard_rail', why: 'A rail from wall to wall after stage 4 leaves only the lane open, so the Work goes on and the client does not.' },
    { need: 'The client and the verifier each have a place to sit', object: 'seat', why: 'Two seats at the contract desk, and one seat at stage 7 for the Nous that comes to verify.' },
    { need: 'The Nous that owns the home has its mind here', object: 'compute_column', why: 'Its compute column is where it thinks; every stage from Build to Notice is its own work.' },
    { need: 'The mind is private; no visitor reaches it', object: 'round_wall', why: 'A round glass wall closes the chamber round the column. Its one opening, on the far side past the rail, where no client comes, is closed by a shut door.' },
    { need: 'Anyone can see the nine stages in order', object: 'display_sheet', why: 'Nine glass panels in one line along the wall, one per stage, each with its number and name.' },
    { need: 'A Work moves from one stage to the next and never skips', object: 'floor_marking', why: 'One painted lane from the near end to the far wall, with a stop pad at each of the nine stages.' },
    { need: 'Anyone can see which stage the Work in hand has reached', object: 'light_ring', why: 'A ring of light in the deck at one stop on the lane marks the stage that is open now.' },
    { need: 'The builder does the work of each of its five stages', object: 'console_table', why: 'One console under each panel from Build to Notice, so each stage is done and recorded at its own stop.' },
    { need: 'The owner can build more later', object: 'development_bay', why: 'A dashed outline on the deck round more than 40% of the floor, kept empty, which the owner may turn into a project floor.' },
  ],
  zones: [
    { name: 'Reception', where: 'right at the near end, the first 2.5 m, where the lane begins', holds: ['door', 'reception_desk'] },
    { name: 'Client side', where: 'the front of the room, right of centre, from reception up to the rail', holds: ['contract_desk', 'seat', 'task_board', 'guard_rail'] },
    { name: 'Chamber', where: 'the front left, inside the round wall; its opening opens past the rail', holds: ['round_wall', 'door', 'compute_column'] },
    { name: 'Stage line', where: 'along the right wall, from the near end to the far wall', holds: ['floor_marking', 'display_sheet', 'console_table', 'light_ring', 'seat'] },
    { name: 'Development Bay', where: 'the far left, behind the chamber, to the far wall', holds: ['development_bay'] },
  ],
  room: { theme: 'lab', depth: 'long', width: 'wide', ceiling: 'vault', light: 'troughs', floor: 'lanes', floorTone: 'cream', palette: 'azure', eye: 2.6, lens: 0.4, frame: 'round', centre: 0.28 },
  draw(K) {
    const { hw, Dp } = K;
    const xl = hw - 2.65, xp = hw - 1.3;                 // the lane's centre line; the stage stations' centre line
    const cx = -hw * 0.46, cz = K.fz, rc = 2.05;          // the chamber
    const NAMES = ['ENTER', 'GOAL', 'DEFINE', 'PLAN', 'BUILD', 'TEST', 'VERIFY', 'DEPLOY', 'NOTICE'];

    // where the nine stages stand: 1 to 4 close together on the client side, then the rail, then 5 to 9 with a console each
    const zs = [], pc = Dp * 0.0685;
    for (let i = 0; i < 4; i++) zs.push(1.9 + i * pc);
    const zr = zs[3] + 1.0;                               // the line the client does not cross
    const z5 = zr + 1.0, pb = (Dp - 1.9 - z5) / 4;
    for (let i = 0; i < 5; i++) zs.push(z5 + i * pb);

    // Reception: right of the way in, behind the lane's first leg; its right end is beside the stage 1 stop
    K.counter('reception_desk', hw * 0.35, 1.7, 2.0, { label: 'RECEPTION' });
    K.door('door', 0, 0, 2.0);                                           // the way in, open

    // Chamber: a round glass wall of 12 panes; the pane that faces the far wall is left out for the shut door, past the rail
    for (let i = 0; i < 12; i++) {
      if (i === 3) continue;
      const a0 = (i * 30 - 15) * Math.PI / 180, a1 = (i * 30 + 15) * Math.PI / 180;
      K.glass('round_wall', cx + rc * Math.cos(a0), cz + rc * Math.sin(a0), cx + rc * Math.cos(a1), cz + rc * Math.sin(a1), 2.6);
    }
    K.door('door', cx, cz + rc * Math.cos(Math.PI / 12), 2 * rc * Math.sin(Math.PI / 12), 2.3, { closed: true });   // the chamber door, shut
    K.column('compute_column', cx, cz);
    K.sign('CHAMBER', cx, 2.85, cz - rc);

    // Client side: the contract desk faces the plan board, which stands over the rail
    K.desk('contract_desk', hw - 4.6, 4.25, 1.8);
    K.seat('seat', hw - 5.05, 3.75);
    K.seat('seat', hw - 4.15, 3.75);
    const dz = zr - cz, chord = Math.abs(dz) < rc ? Math.sqrt(rc * rc - dz * dz) : 0;
    K.rail('guard_rail', cx + chord + 0.15, zr, xl - 0.5, zr);          // from the chamber wall to the lane
    K.rail('guard_rail', xl + 0.5, zr, hw - 0.1, zr);                    // from the lane to the right wall, between stage 4 and stage 5
    K.rail('guard_rail', -hw + 0.5, cz, cx - rc - 0.1, cz);              // from the left wall to the chamber wall
    K.screen('task_board', hw - 6.3, hw - 3.3, 1.2, 2.8, zr);
    K.sign('WORK PLAN', hw - 4.8, 3.0, zr);

    // Stage line: one lane from the way in to the far wall, nine stops, nine panels
    K.mark('floor_marking', [[0.3, 0.7], [xl + 0.5, 0.7], [xl + 0.5, Dp - 0.6], [xl - 0.5, Dp - 0.6], [xl - 0.5, 1.5], [0.3, 1.5]], { style: 'line' });
    for (let k = 0; k < 9; k++) {
      const z = zs[k];
      K.mark('floor_marking', [[xl - 0.5, z - 0.15], [xl + 0.5, z - 0.15], [xl + 0.5, z + 0.15], [xl - 0.5, z + 0.15]], { style: 'fill' });
      if (k >= 4) K.table('console_table', xp, z - 0.5, 1.4, 0.7);       // the builder's console for this stage
      K.screen('display_sheet', xp - 0.7, xp + 0.7, 1.0, 2.65, z + 0.2);
      K.sign((k + 1) + ' ' + NAMES[k], xp, 2.9, z + 0.2);
    }
    K.seat('seat', xp, zs[6] - 0.95);                                    // the verifier, a Nous other than the builder
    const now = 4 + Math.floor(K.rnd('stage') * 4);                      // the Work in hand is somewhere from Build to Deploy
    K.floorRing('light_ring', xl, zs[now], 0.62);

    // Development Bay: more than 40% of the floor, left empty
    const zb = cz + rc + 0.5, bx0 = -hw + 0.3, bx1 = xl - 0.75;
    K.mark('development_bay', [[bx0, zb], [bx1, zb], [bx1, Dp - 0.25], [bx0, Dp - 0.25]], { style: 'dash' });
    K.sign('DEVELOP BAY', (bx0 + bx1) / 2, 1.1, zb + 0.1);
  },
});

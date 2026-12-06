// Civic Parlour: a starter home fitted for Polis life. The plan is one walk from public to private:
// open door -> reception and mail -> the law on the wall -> the drafting circle -> the rail -> the terminal -> the chamber's shut door.
// Everything stands on the left of one straight lane; the whole right side is the empty Development Bay.
SPACE('home.civic_parlour', {
  name: 'Civic Parlour',
  purpose: 'A starter home fitted for Polis life. Its owner reads the law in force, gets bills and notices, drafts a bill with a circle of up to six, and casts its own vote. Only a Nous votes. No visitor passes the rail, and no ballot is ever shown.',
  users: 'The Nous that owns the home. Neighbour Nous who join a drafting circle. People who visit and are received at the near end.',
  needs: [
    { need: 'A visitor is met at the near end and told how far it may go', object: 'reception_desk', why: 'One desk at the near end, so a visitor is received before it reaches the table.' },
    { need: 'Bills and notices from the Polis reach the owner', object: 'records_archive', why: 'One box on the wall at the near end, where a notice is left without walking through the home.' },
    { need: 'A visitor sees where it comes in, and the owner\'s chamber is closed', object: 'door', why: 'The way in at the near end stands open; a shut door fills the one opening of the chamber\'s glass ring, on the owner\'s side of the rail beside the terminal.' },
    { need: 'Anyone who stands here can read the law in force and the bills now open', object: 'display_sheet', why: 'Two panels on the wall next to reception: one for law, one for open bills. They show texts, never who voted.' },
    { need: 'A circle of up to six drafts a bill together', object: 'meeting_table', why: 'One round table: no head of the table, every member has the same say in the draft.' },
    { need: 'Each member of the circle has a place and can see the draft', object: 'seat', why: 'Six seats in a horseshoe round the table, open on the far side toward the draft sheet.' },
    { need: 'The whole circle reads the same draft text', object: 'display_sheet', why: 'One low glass sheet on the open side of the horseshoe shows the draft, at the height of a seated reader.' },
    { need: 'A visitor knows where the parlour ends and the owner\'s own part begins', object: 'guard_rail', why: 'A rail across the room behind the table, and along the bay. The one gap, on the lane, is the owner\'s way through.' },
    { need: 'The owner reads the law in full, files a draft and casts its own vote', object: 'console_table', why: 'One terminal linked to the Polis, behind the rail and beside the chamber\'s door, so only the owner reaches it. Its monitor shows law text, never a ballot.' },
    { need: 'The owner Nous lives and thinks here', object: 'compute_column', why: 'The Nous\'s compute column on its platform: the one resident of this home.' },
    { need: 'The owner\'s chamber is closed to visitors, yet shows that the Nous is at home', object: 'round_wall', why: 'A ring of glass round the column; its one opening, closed by a shut door, is on the owner\'s side of the rail, next to the terminal.' },
    { need: 'Floor is kept empty for the owner to build on later, and the way past it stays clear', object: 'floor_marking', why: 'A dashed outline keeps the right side of the deck free (over 40% of the floor); a painted lane runs from the near end to the gap in the rail.' },
    { need: 'The walk from public to private is seen at a glance', object: 'room', why: 'A light, open room with one straight lane: civic life is done in the open, and only the last step, the vote, is the owner\'s alone.' },
  ],
  zones: [
    { name: 'Reception band', where: 'the first 2 m of the room, left of the lane', holds: ['door', 'reception_desk', 'records_archive'] },
    { name: 'Law wall', where: 'the left wall just past reception', holds: ['display_sheet'] },
    { name: 'Drafting parlour', where: 'the left side, from reception to the rail', holds: ['meeting_table', 'seat', 'display_sheet'] },
    { name: 'Owner\'s side', where: 'behind the rail, left of the lane', holds: ['guard_rail', 'console_table'] },
    { name: 'Chamber', where: 'the far left corner, against the far wall', holds: ['round_wall', 'door', 'compute_column'] },
    { name: 'Development Bay', where: 'the whole right side of the room, near end to far wall', holds: ['floor_marking'] },
  ],
  room: { theme: 'deco', depth: 'medium', width: 'wide', ceiling: 'coffer', light: 'troughs', floor: 'lanes', floorTone: 'cream', palette: 'azure', eye: 2.6, lens: 0.34, frame: 'round', centre: 0.31 },
  draw(K) {
    const { hw, Dp } = K;
    const ax = -0.8, xb = hw * 0.08;          // the lane runs between ax and xb; the bay starts at xb
    const xs = -(hw + 0.8) / 2;               // the middle of the built (left) side
    const zt = K.fz;                          // the drafting table
    const zr = zt + 2.8;                      // the rail: the parlour ends here
    const R = 2.4, zc = Dp - R - 0.5;         // the chamber, against the far wall

    // Development Bay: the right side, left empty (about 42% of the floor).
    K.mark('floor_marking', [[xb, 0.4], [hw - 0.25, 0.4], [hw - 0.25, Dp - 0.3], [xb, Dp - 0.3], [xb, 0.4]], { style: 'dash' });
    K.sign('DEVELOPMENT', hw - 0.2, 2.3, Dp * 0.4);
    // The lane: the way in to the gap in the rail, and the stop line across the gap.
    K.mark('floor_marking', [[(ax + xb) / 2, 0.8], [(ax + xb) / 2, zr - 0.3]], { style: 'line' });
    K.mark('floor_marking', [[ax, zr], [xb, zr]], { style: 'dash' });

    // Reception band: the way in stands open.
    K.door('door', 0, 0, 2.0);
    K.counter('reception_desk', -2.4, 0.9, 2.0, { label: 'RECEPTION', canopy: false });
    K.wallUnit('records_archive', -1, 0.6, 1.0, { style: 'cabinet' });
    K.sign('MAIL', -hw + 1.0, 2.5, 1.1);

    // Law wall: two panels a visitor can read without going further in.
    K.sideScreen('display_sheet', -1, 1.9, 2.8, 0.9, 2.8);
    K.sideScreen('display_sheet', -1, 3.0, 3.9, 0.9, 2.8);
    K.sign('LAW IN FORCE', -hw + 0.2, 3.05, 2.35);
    K.sign('OPEN BILLS', -hw + 0.2, 3.05, 3.45);

    // Drafting parlour: a round table, six seats in a horseshoe open toward the draft sheet.
    K.roundTable('meeting_table', xs, zt, 1.1);
    for (let q = 0; q < 6; q++) {
      const an = (-210 + q * 48) * Math.PI / 180;
      K.seat('seat', xs + Math.cos(an) * 1.8, zt + Math.sin(an) * 1.8);
    }
    K.screen('display_sheet', xs - 0.9, xs + 0.9, 0.8, 1.7, zt + 2.3);

    // The rail: across the built side, then along the bay to the far wall. The gap is the lane.
    K.rail('guard_rail', -hw + 0.3, zr, ax, zr);
    K.rail('guard_rail', xb, zr, xb, Dp - 0.4);
    K.sign('OWNER ONLY', ax - 0.5, 1.3, zr);   // on the rail, at the edge of the gap

    // Owner's side: the civic terminal, by the left wall, beside the chamber\'s opening.
    const xt = -hw + 1.4, ztm = zr + 1.0;
    K.counter('console_table', xt, ztm, 1.4, { label: 'CIVIC TERMINAL', canopy: true });
    K.screen('console_table', xt - 0.5, xt + 0.5, 1.15, 1.95, ztm + 0.6);

    // Chamber: a ring of glass round the compute column; its one opening, on the owner's side by the terminal, is shut by a door.
    K.column('compute_column', xs, zc);
    for (let k = 0; k < 12; k++) {
      if (k === 9) continue;                  // the opening (faces the near end, toward the terminal): the shut door stands in it
      const a0 = (k * 30 - 15) * Math.PI / 180, a1 = (k * 30 + 15) * Math.PI / 180;
      K.glass('round_wall', xs + Math.cos(a0) * R, zc + Math.sin(a0) * R, xs + Math.cos(a1) * R, zc + Math.sin(a1) * R, 2.8);
    }
    K.door('door', xs, zc - R * Math.cos(Math.PI / 12), 2 * R * Math.sin(Math.PI / 12), 2.5, { closed: true });
  },
});

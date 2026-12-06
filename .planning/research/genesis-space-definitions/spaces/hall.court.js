// Court: one straight axis from the open door at the near end to the jury. Ask the clerk, sit and watch, the bar, the well with its two
// party stands, then seven sealed jury booths across the whole far end with the stage-and-count board above them.
// Shut doors: a low one in the bar's opening, and the jurors' own in the right wall, into their passage behind the booths.
SPACE('hall.court', {
  name: 'Court',
  purpose: 'A jury of Nous, drawn at random for each charge (five; seven for an appeal), hears both sides and decides by sealed votes while anyone may watch. Until the verdict the court shows only the stage and the vote count, never who the jurors are or how anyone voted. A clerk answers questions and keeps open case files.',
  users: 'The jurors (Nous drawn at random, out of sight in their booths), the two sides of a case (the one who brings the charge and the Nous charged, each with counsel if it has one), the clerk, and anyone who comes to watch or to read a case file: Nous and people.',
  needs: [
    { need: 'Anyone can ask about a case', object: 'service_desk', why: 'One clerk\'s desk at the near end: a visitor asks which case is on and what stage it has reached before walking further in.' },
    { need: 'A Nous sees where it comes in, and which parts are closed to watchers', object: 'door', why: 'The way in stands open in the middle of the near end. A low shut door, as high as the bar, closes its opening; a shut door in the right wall at the far end lets jurors into their closed passage unseen.' },
    { need: 'Open case files are kept here and can be read', object: 'records_archive', why: 'Record units from deck to ceiling on both walls at the near end hold the open files, and a reading desk stands in front of them, on the public side of the bar.' },
    { need: 'Anyone may sit and watch a case', object: 'seat', why: 'Three rows of plain seats across the room, in front of the bar. There are also two seats behind each party stand, one for the clerk, and one inside each jury booth.' },
    { need: 'Those who watch do not walk into the case', object: 'partition', why: 'The bar: a waist-high rail across the whole room. You see everything over it and you do not cross it.' },
    { need: 'Both sides work from the same file', object: 'meeting_table', why: 'One table just inside the bar\'s door holds the open file of the case being heard: either side may point to a page, neither takes it away.' },
    { need: 'Each side speaks to the jury from its own place', object: 'service_desk', why: 'A party stand is a chest-high stand to speak from. There are two, left for the charge and right for the answer, the same size and the same distance from the jury.' },
    { need: 'The Nous charged hears the verdict face to face with the jury', object: 'light_ring', why: 'A ring of light in the deck between the two stands, in front of the jury: it is lit when the verdict is given.' },
    { need: 'The steps of a case are opened and closed in order', object: 'control_console', why: 'The clerk\'s console in front of the jury opens the charge, the answer, the vote and the verdict, and unseals the votes only when the last one is in. It does not judge.' },
    { need: 'Jurors hear the case and nobody can tell who they are', object: 'partition', why: 'A jury booth is a closed cell with solid sides and a one-way pane: the juror sees the court, the court sees a blank pane. Seven stand in a row across the far end, entered from a closed passage behind them; five are used for a charge, all seven for an appeal.' },
    { need: 'Each juror votes alone and the vote stays sealed', object: 'control_console', why: 'A vote pad is a small pedestal with a touch pad, one inside each booth and nowhere else: no juror sees another juror\'s pad.' },
    { need: 'Everyone sees how far the case has got, and nothing more', object: 'display_sheet', why: 'Two glass monitors above the booths show the stage and how many votes are in, never which way. A monitor on each side wall shows the page of the file being argued.' },
  ],
  zones: [
    { name: 'Entry band', where: 'the first 3 m of the room: the way in in the middle, the clerk on the left, the case files on the right', holds: ['door', 'service_desk', 'records_archive'] },
    { name: 'Public gallery', where: 'three rows across the room, either side of the centre aisle', holds: ['seat'] },
    { name: 'The bar', where: 'a rail across the whole room, about 8 m in, with one low door on the centre line', holds: ['partition', 'door'] },
    { name: 'The well', where: 'between the bar and the jury: the file table, the verdict ring between the two stands, then the clerk\'s console', holds: ['meeting_table', 'light_ring', 'service_desk', 'seat', 'control_console', 'display_sheet'] },
    { name: 'Jury end', where: 'across the whole far end: seven sealed booths in a row, the board above them, the jurors\' passage behind them with its door in the right wall', holds: ['partition', 'control_console', 'seat', 'display_sheet', 'door'] },
  ],
  room: { theme: 'terracotta', depth: 'long', width: 'wide', ceiling: 'coffer', light: 'troughs', floor: 'tiles', floorTone: 'walnut', palette: 'lilac', eye: 2.6, lens: 0.47, frame: 'octa', centre: 0.62 },
  draw(K) {
    const { hw, Dp } = K;
    const zBar = 7.8;                 // the bar
    const zs = Dp - 3.2;              // the front of the jury booths
    const zb = Dp - 1.2;              // their back; behind it runs the jurors' closed passage
    const zr = zs - 4.2;              // the centre of the verdict ring

    K.door('door', 0, 0, 2.2);                                         // the way in, open

    // ---- Entry band: ask the clerk (left), read an open case file (right) ----
    K.counter('service_desk', -hw * 0.42, 1.0, 2.2, { label: 'CLERK' });
    for (const s of [-1, 1]) for (const z of [0.7, 2.0]) K.wallUnit('records_archive', s, z, 1.2, { style: 'cabinet', tall: true });   // record units, deck to ceiling
    K.desk('records_archive', hw * 0.42, 1.3, 1.8);                    // the reading desk
    K.sign('CASE FILES', hw * 0.42, 1.65, 1.28);

    // ---- Public gallery: three rows across, a 2.4 m aisle down the middle, a walkway along each wall ----
    for (const z of [4.4, 5.55, 6.7]) for (let x = 1.5; x <= hw - 1.6 + 1e-6; x += 0.85) { K.seat('seat', -x, z); K.seat('seat', x, z); }

    // ---- The bar: a rail from wall to wall, one low shut door on the centre line (as high as the rail, so nothing is hidden) ----
    for (const s of [-1, 1]) {
      K.rail('partition', s * hw, zBar, s * 1.4, zBar);
    }
    K.door('door', 0, zBar, 2.8, 1.1, { closed: true });

    // ---- The well: the file table, then the verdict ring between the two party stands, then the clerk's console ----
    K.table('meeting_table', 0, 9.0, 2.4, 1.1);
    K.floorRing('light_ring', 0, zr, 1.1);
    for (const s of [-1, 1]) {
      const xs = s * hw * 0.55;
      K.counter('service_desk', xs, zr - 0.35, 1.6, { label: s < 0 ? 'CHARGE' : 'ANSWER' });
      K.seat('seat', xs - 0.45, zr - 1.15);                           // the party
      K.seat('seat', xs + 0.45, zr - 1.15);                           // its counsel
      K.sideScreen('display_sheet', s, zr - 1.8, zr + 1.8, 1.1, 3.0); // the page being argued, the same on both walls
    }
    K.desk('control_console', 0, zs - 2.4, 2.0);
    K.seat('seat', 0, zs - 1.05);                                     // the clerk, facing the well

    // ---- Jury end: seven sealed booths in one row, wall to wall ----
    const xw = hw - 0.6, bw = 2 * xw / 7, hb = 2.4, hl = 2.65;   // the lid's top is above eye height
    K.wall('partition', -xw, xw, zb, hb);                            // the booths' solid back
    for (let i = 0; i <= 7; i++) { const x = -xw + i * bw; K.box('partition', x - 0.05, x + 0.05, 0, hb, zs, zb, { detail: false }); }   // solid sides
    for (let i = 0; i < 7; i++) {
      const xl = -xw + i * bw, xc = xl + bw / 2;
      K.seat('seat', xc, zs + 1.3);                                   // the juror
      K.box('control_console', xc - 0.2, xc + 0.2, 0, 1.35, zs + 0.3, zs + 0.55, { edge: true, detail: false });
      K.box('partition', xl + 0.05, xl + bw - 0.05, 0, 1.0, zs - 0.1, zs, { edge: true, detail: false });   // solid front, waist-high
      K.glass('partition', xl + 0.05, zs, xl + bw - 0.05, zs, hb - 1.0, 1.0);                              // the one-way pane above it
      K.sign(i === 0 || i === 6 ? 'APPEAL' : String(i), xc, hb + 0.12, zs - 0.12);                          // 1 to 5 sit on a charge; the outer two join for an appeal
    }
    K.box('partition', -xw, xw, hb, hl, zs - 0.1, zb, { detail: false });                           // the lid over all seven
    for (const s of [-1, 1]) K.wall('partition', s * xw, s * hw, zs, hl);                           // closes the passage's ends
    K.door('door', 0, Dp - 1.25, 1.0, 2.3, { side: 1, closed: true });                               // the jurors' way into their passage, shut

    // ---- The board, on the far wall above the booths: the stage and the count of votes in, nothing else ----
    for (const s of [-1, 1]) K.backScreen('display_sheet', s * hw * 0.3 - 1.2, s * hw * 0.3 + 1.2, 2.72, 3.68);
    K.sign('STAGE', -hw * 0.3, 3.88, Dp - 0.14);
    K.sign('VOTES IN', hw * 0.3, 3.88, Dp - 0.14);
  },
});

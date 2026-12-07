// Archive (Commons): purpose -> needs -> design.
// The plan is three bands that run the whole length of the hall, side by side:
//   left   SEALED: five tall cabinets on the wall, behind a glass wall; only the keeper walks there, through one door
//   middle READ:   a spine of five reading tables, one beside each cabinet, each with the copy on a glass sheet
//   right  OPEN:   the Grid's history on open stacks that stand out from the wall like the teeth of a comb
// Two straight walks lie between the bands (one along the glass, one along the stack heads), each under its own line
// of light. The way in is an open door in the middle of the near end. The asking desk stands at the head of the sealed
// band, left of the way in, with the keeper's shut door behind it.
SPACE('hall.commons-archive', {
  name: 'Archive (Commons)',
  purpose: 'The Grid\'s public memory, open to all. The official records (laws, minutes, the audit record, the land register and court verdicts) stay sealed behind glass, and anyone may ask for a copy and read it. The Grid\'s history stands on open stacks. Nothing here is changed, sold or judged.',
  users: 'Keeper Nous of the Polis, who run the desk and are the only ones to enter the sealed side. Any Nous or visiting person who comes to ask for a record or to read the Grid\'s history.',
  needs: [
    { need: 'Anyone may ask for a record', object: 'service_desk', why: 'One desk on the left at the near end, at the head of the sealed side. The keeper behind it finds the record and sends a copy to a table.' },
    { need: 'A Nous sees where it comes in, and that only the keeper enters the sealed side', object: 'door', why: 'The way in stands open in the middle of the near end. One shut door in the cross glass behind the asking desk is the keeper\'s way onto the sealed side.' },
    { need: 'The five kinds of official record are kept apart and never mixed', object: 'records_archive', why: 'Five tall sealed cabinets in a row along the left wall, one for each kind: laws, minutes, the audit record, the land register and court verdicts.' },
    { need: 'Everyone can see the sealed records, and nobody but the keeper can reach them', object: 'partition', why: 'A glass wall runs from the desk to the far wall, between the cabinets and the public walk. A visitor walks its whole length and sees every cabinet.' },
    { need: 'No cabinet is opened unseen', object: 'light_ring', why: 'A ring of light in the deck before each cabinet comes on while the keeper reads from it, so the public sees which record is in use.' },
    { need: 'The Grid\'s history can be taken up by hand, without asking', object: 'library_stack', why: 'Open stacks stand out from the right wall like the teeth of a comb, from the near end to the far wall, with a walk-in aisle between each pair.' },
    { need: 'A visitor finds the right stack on its own', object: 'display_sheet', why: 'A small glass sheet on the head of each stack shows the span of time that stack holds.' },
    { need: 'A record or a history is read here, not carried away', object: 'meeting_table', why: 'Five long tables used for reading stand down the middle of the hall, between the sealed side and the open side, one beside each cabinet.' },
    { need: 'The reader sees the copy it asked for, and proof that it matches the sealed original', object: 'display_sheet', why: 'A glass sheet on the far edge of each table shows the copy together with the seal of the cabinet it came from. The original never leaves its cabinet.' },
    { need: 'Readers stay a while, and the keeper stays at the desk', object: 'seat', why: 'Four seats at each table, on the side its sheet faces, and one behind the desk.' },
    { need: 'Nothing in a public archive is hidden', object: 'room', why: 'A long bright hall with two straight walks under two lines of light: one along the glass, one along the stacks. Both collections are in view from the near end to the far wall.' },
  ],
  zones: [
    { name: 'Asking desk', where: 'the first 3 m: the way in in the middle; on the left the desk, the keeper\'s place and the one door behind it', holds: ['door', 'service_desk', 'seat', 'partition'] },
    { name: 'Sealed side', where: 'along the left wall behind the glass, from the keeper\'s door to the far wall', holds: ['records_archive', 'light_ring', 'partition'] },
    { name: 'Reading spine', where: 'down the middle of the hall, five tables one behind the other, each beside its cabinet', holds: ['meeting_table', 'seat', 'display_sheet'] },
    { name: 'Open stacks', where: 'the right side, from the near end to the far wall', holds: ['library_stack', 'display_sheet'] },
  ],
  room: { theme: 'cupola', depth: 'long', width: 'wide', ceiling: 'vault', light: 'troughs', floor: 'lanes', floorTone: 'cream', palette: 'lilac', eye: 2.6, lens: 0.4, frame: 'pads', centre: 0.3 },
  draw(K) {
    const { hw, Dp } = K;
    const xg = -(hw - 3.4);                  // the glass line: the sealed side is the 3.4 m strip between it and the left wall
    const xw = -(hw - 2.65);                 // the middle of the keeper's walk, between the cabinet fronts and the glass
    const hg = Math.min(K.yv - 0.2, 3.0);    // the glass stands higher than the cabinets
    const zd = 1.5;                          // the front of the asking desk
    const zs = 3.4;                          // the cross glass with the door; the first cabinet bay starts here
    const p = (Dp - 0.2 - zs) / 5;           // one bay: one cabinet, and the reading table beside it
    const xs = hw - 3.3;                     // the heads of the open stacks (clear of the hull-camera screen on the far wall)

    K.door('door', 0, 0, 2.0);                                                // the way in, open

    // --- Asking desk: at the head of the sealed side; the keeper sits behind it with the door at its back ---
    K.counter('service_desk', -(hw - 2.2), zd, 2.4, { label: 'ASK HERE' });   // x from 1 m off the wall to the glass line, z 1.5 .. 2.25
    K.seat('seat', -(hw - 1.75), zd + 1.3);                                   // the keeper; it comes in round the wall end of the desk
    K.glass('partition', xg, zd, xg, zs, hg);                                 // the glass line starts at the desk
    K.glass('partition', -hw + 0.1, zs, xg - 1.25, zs, hg);                   // the cross glass that closes the sealed side
    K.glass('partition', xg - 0.25, zs, xg, zs, hg);
    K.door('door', xg - 0.75, zs, 1.0, 2.3, { closed: true });                // the keeper's door, shut
    K.glass('partition', xg - 1.25, zs, xg - 0.25, zs, hg - 2.3, 2.3);        // glass over the door
    K.sign('SEALED', xg - 0.75, 1.6, zs - 0.06);

    // --- Five bays, near end to far wall: a sealed cabinet on the left wall, its ring, the glass, and the table beside it ---
    const kinds = ['LAWS', 'MINUTES', 'AUDIT', 'LAND', 'VERDICTS'];
    for (let k = 0; k < 5; k++) {
      const zb = zs + k * p;
      K.wallUnit('records_archive', -1, zb + 0.25, p - 0.5, { style: 'cabinet', tall: true });
      K.sign(kinds[k], -(hw - 1.9), k % 2 ? 2.3 : 2.75, zb + 0.25);          // on the cabinet front, high and low in turn so all five can be read
      K.floorRing('light_ring', xw, zb + p / 2, 0.55);                        // lit while the keeper reads from this cabinet
      for (let j = 0; j < 3; j++) K.glass('partition', xg, zb + j * p / 3, xg, zb + (j + 1) * p / 3, hg);   // the glass wall, in panes of about 1 m

      // the reading table beside this cabinet: readers sit on the near side and face the sheet on the far edge
      K.table('meeting_table', 0, zb + 1.25, 3.0, 0.9);                       // x -1.5 .. 1.5, z +1.25 .. +2.15
      for (const x of [-1.05, -0.35, 0.35, 1.05]) K.seat('seat', x, zb + 0.8);
      K.screen('display_sheet', -1.3, 1.3, 0.85, 1.45, zb + 2.1);             // the copy and its seal; about 1.4 m of cross walk to the next seats
    }

    // --- Open stacks: ten short ranges out from the right wall, a walk-in aisle of about 1.2 m between each pair ---
    const z0 = 2.4, q = (Dp - 1.2 - z0) / 9;
    for (let i = 0; i < 10; i++) {
      const z = z0 + i * q;
      K.rack('library_stack', xs, hw - 0.5, z, 1.9, { depth: 0.5, color: '#cdb48c' });   // within reach, and lower than the sealed cabinets
      K.screen('display_sheet', xs + 0.05, xs + 0.8, 1.95, 2.35, z - 0.01);              // on the head of the stack: the span of time it holds
    }
    K.sign('HISTORY', xs + 1.4, 1.45, z0 - 0.02);
  },
});

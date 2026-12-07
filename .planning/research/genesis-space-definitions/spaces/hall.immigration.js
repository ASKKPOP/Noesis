// Immigration Center: door from the dock -> open side -> queue fan -> the line (booths and entry_gates) -> inside (Join desk,
// the door on into the Grid). One border: everything before the line is open to anyone, and the only way past it is the
// entry_gate beside a booth.
SPACE('hall.immigration', {
  name: 'Immigration Center',
  purpose: 'The Grid\'s border, behind the arrival dock. On the dock side anyone may read and search the Grid\'s public information. A person or Nous shows a DID at a booth, and only then its lane\'s entry_gate opens. Inside, a Join desk takes citizenship applications. Nobody enters without a verified DID, and the hall never grants citizenship: the Polis decides.',
  users: 'Border-officer Nous of the Polis in the booths and a clerk Nous at the Join desk; arriving people and Nous, readers who stay on the dock side, and visitors who come back to apply for citizenship.',
  needs: [
    { need: 'Anyone, with no DID, reads what this Grid is before choosing to enter', object: 'info_wall', why: 'Long sheets of public information on both side walls of the dock side: the Grid\'s laws, taxes and zones, open to all.' },
    { need: 'Anyone looks up a public record for itself', object: 'search_terminal', why: 'Standing terminals in two islands at the near end; each is a post with a glass monitor that searches open records only.' },
    { need: 'Arrivals are split into four lines and keep their order', object: 'guard_rail', why: 'Rails fan out from one point in the middle and narrow each line to one body wide at its booth, so nobody slips past another.' },
    { need: 'Each arrival knows where to walk and where to stop', object: 'floor_marking', why: 'Painted lanes lead from the near end into the fan, a dashed box beside each booth is the one place to stand for the check, and a painted way leads on from the entry_gates to the door into the Grid.' },
    { need: 'A DID is shown and checked, one arrival at a time', object: 'passport_booth', why: 'Four booths stand side-on to the lanes: an officer behind glass reads the DID proof on its monitor. The booth keeps no key and no copy of a private record.' },
    { need: 'An arrival passes the line only after its DID is checked', object: 'entry_gate', why: 'A barrier at the end of each of the four lanes, beside its booth: it opens for one arrival once the officer has read a verified DID, and shuts behind it.' },
    { need: 'Arrivals see the way in from the dock, and the way on into the Grid', object: 'door', why: 'An open pressure door at the near end from the arrival dock, and a second at the far wall that leads on into the Grid; both stand open while the hall is open.' },
    { need: 'Nobody crosses anywhere but at an entry_gate', object: 'partition', why: 'One line of glass on a lit base runs from wall to wall: a newcomer sees the Grid it may enter, and cannot step into it.' },
    { need: 'Arrivals see which booth is open; those inside see what a visitor may do and how to join', object: 'display_sheet', why: 'A board over the middle booths shows open booths by number only; sheets inside show the rules for a visitor, the Grid\'s directory, the steps to citizenship and the next number for the Join desk. No name is ever shown.' },
    { need: 'A visitor asks to become a citizen', object: 'service_desk', why: 'The Join desk stands inside the line, because an applicant must first hold a verified DID. The clerk takes the application and passes it to the Polis; the desk decides nothing.' },
    { need: 'An applicant sits with the clerk, and others wait for their turn', object: 'seat', why: 'Two seats in front of the Join desk and one behind it; rows of seats on the other side face the sheet that calls the next number.' },
    { need: 'Applications are kept in order until the Polis has decided', object: 'records_archive', why: 'Sealed cabinets on the wall behind the clerk, out of reach of the arrival way: an application is filed here and never lies on the desk.' },
  ],
  zones: [
    { name: 'Open side', where: 'from the near end to about a third of the depth; anyone may be here', holds: ['door', 'info_wall', 'search_terminal', 'floor_marking'] },
    { name: 'Queue fan', where: 'the middle of the room in front of the line: four lanes that narrow toward the booths', holds: ['guard_rail', 'floor_marking', 'display_sheet'] },
    { name: 'The line', where: 'across the whole room a little past the middle: glass, booths and the entry_gate of each lane', holds: ['partition', 'passport_booth', 'entry_gate'] },
    { name: 'Join corner', where: 'inside the line, on the left', holds: ['service_desk', 'seat', 'records_archive', 'display_sheet'] },
    { name: 'Arrival way', where: 'inside the line, the middle and the right, as far as the far wall and its door into the Grid', holds: ['floor_marking', 'seat', 'display_sheet', 'door'] },
  ],
  room: { theme: 'glacier', depth: 'long', width: 'wide', ceiling: 'coffer', light: 'troughs', floor: 'lanes', floorTone: 'terracotta', palette: 'ivory', eye: 2.6, lens: 0.4, frame: 'octa', centre: 0.56 },
  draw(K) {
    const { hw, Dp } = K;
    const zB = Dp * 0.56;        // the line
    const zb0 = zB - 2.3;        // the front of the booths
    const zb1 = zB - 0.4;        // the back of the booths
    const zQ = zB - 5.4;         // the mouth of the queue fan
    // Across the room at the line (both sides mirror): middle booths 0..1.1, inner lane 1.2..2.2, divider 2.3,
    // outer lane 2.4..3.4, outer booth 3.5..4.7, then glass to the wall.

    K.door('door', 0, 0, 2.2);                                    // the way in from the arrival dock, open

    // ---- 1. Open side: information on both walls, search terminals in two islands, the way in painted on the deck ----
    for (const s of [-1, 1]) {
      for (let z = 0.9; z + 3.5 < zB - 0.3; z += 3.7) K.wallUnit('info_wall', s, z, 3.5, { style: 'infowall' });
      K.sign('PUBLIC INFO', s * (hw - 0.3), 3.1, 2.6);
      const cx = s * hw * 0.5;
      for (const z of [1.9, 3.6]) for (const dx of [-1.3, 0, 1.3]) {
        K.box('search_terminal', cx + dx - 0.3, cx + dx + 0.3, 0, 1.0, z, z + 0.5, { edge: true });
        K.screen('search_terminal', cx + dx - 0.42, cx + dx + 0.42, 1.08, 1.8, z + 0.3);
      }
      K.sign('SEARCH', cx, 2.1, 1.9);
    }
    K.mark('floor_marking', [[-0.5, 0.8], [0.5, 0.8], [0.5, zQ - 0.4], [-0.5, zQ - 0.4]], { style: 'line' });

    // ---- 2. Queue fan: rails split the arrivals into four lanes, each narrowing to its booth ----
    for (const s of [-1, 1]) {
      K.rail('guard_rail', 0, zQ, s * 1.1, zb0);                 // the splitter: from one point to the middle booths
      K.rail('guard_rail', s * 2.3, zQ, s * 2.3, zB - 0.15);     // between the inner and the outer lane
      K.rail('guard_rail', s * 4.6, zQ, s * 3.5, zb0);           // the outer side, in to the outer booth
      K.mark('floor_marking', [[s * 0.2, zQ], [s * 2.15, zQ], [s * 2.15, zB - 1.8], [s * 1.25, zB - 1.8], [s * 1.25, zb0]], { style: 'line' });
      K.mark('floor_marking', [[s * 2.45, zQ], [s * 4.4, zQ], [s * 3.35, zb0], [s * 3.35, zB - 1.8], [s * 2.45, zB - 1.8]], { style: 'line' });
      K.mark('floor_marking', [[s * 1.2, zB - 1.7], [s * 2.2, zB - 1.7], [s * 2.2, zB - 0.5], [s * 1.2, zB - 0.5]], { style: 'dash' });   // stand here for the check
      K.mark('floor_marking', [[s * 2.4, zB - 1.7], [s * 3.4, zB - 1.7], [s * 3.4, zB - 0.5], [s * 2.4, zB - 0.5]], { style: 'dash' });
    }
    K.screen('display_sheet', -1.1, 1.1, 2.55, 3.1, zb0);        // which booths are open, by number
    K.sign('DID CHECK', 0, 3.3, zb0);

    // ---- 3. The line: four booths side-on to the lanes, glass from wall to wall, a gate at the end of each lane ----
    const booths = [[-4.7, -3.5, -3.5], [-1.1, 0, -1.1], [0, 1.1, 1.1], [3.5, 4.7, 3.5]];   // x0, x1, the face toward its lane
    booths.forEach(([x0, x1, face], i) => {
      K.box('passport_booth', x0, x1, 0, 1.05, zb0, zb1, { edge: true });          // the officer's base
      K.glass('passport_booth', x0, zb0, x1, zb0, 1.2, 1.05);                      // glass toward the queue
      K.glass('passport_booth', face, zb0, face, zb1, 1.2, 1.05);                  // glass toward the lane: the DID is shown here
      K.box('passport_booth', x0, x1, 2.25, 2.4, zb0, zb1);                        // the cap that carries its light
      K.screen('passport_booth', x0 + 0.25, x1 - 0.25, 1.15, 1.7, zb0 + 1.0);      // the officer's monitor
      K.sign('BOOTH ' + (i + 1), (x0 + x1) / 2, 2.0, zb0);
    });
    for (const [x0, x1] of [[-hw, -3.6], [-1.0, 1.0], [3.6, hw]]) {
      K.box('partition', x0, x1, 0, 0.3, zB - 0.08, zB + 0.08, { edge: true });     // the lit base: the line itself
      K.glass('partition', x0, zB, x1, zB, 2.1, 0.3);
    }
    for (const s of [-1, 1]) for (const [a, b] of [[1.2, 2.2], [2.4, 3.4]]) {         // one entry_gate at the end of each lane
      const x0 = s * a, x1 = s * b;
      for (const x of [x0, x1]) K.box('entry_gate', x - 0.06, x + 0.06, 0, 1.25, zB - 0.1, zB + 0.1, { edge: true });   // its two posts
      K.box('entry_gate', Math.min(x0, x1) + 0.06, Math.max(x0, x1) - 0.06, 0.85, 0.97, zB - 0.05, zB + 0.05, { edge: true });   // the lit barrier
    }

    // ---- 4. Inside, left: the Join corner (desk, two applicant seats, the clerk, the sealed cabinets, the steps) ----
    const xJ = -(hw - 2.2), zJ = zB + 3.2;
    K.counter('service_desk', xJ, zJ, 2.4, { label: 'JOIN' });
    for (const dx of [-0.6, 0.6]) K.seat('seat', xJ + dx, zJ - 0.7);       // the applicant, and whoever comes with it
    K.seat('seat', xJ, zJ + 1.3);                                         // the clerk
    const a0 = zJ + 1.0, aLen = (Dp - 0.5 - a0 - 0.2) / 3;
    for (let i = 0; i < 3; i++) K.wallUnit('records_archive', -1, a0 + i * (aLen + 0.1), aLen, { style: 'cabinet' });
    K.sideScreen('display_sheet', -1, zB + 0.8, zB + 2.9, 1.0, 2.6);      // the steps to citizenship

    // ---- 5. Inside, middle and right: the way on, the waiting rows, the rules for a visitor, the door into the Grid ----
    K.mark('floor_marking', [[-3.4, zB + 0.4], [3.4, zB + 0.4], [1.1, Dp - 1.5], [-1.1, Dp - 1.5]], { style: 'line' });
    for (const dz of [2.6, 3.7, 4.8]) for (let k = 0; k < 3; k++) K.seat('seat', hw - 1.3 - k * 0.8, zB + dz);
    K.sideScreen('display_sheet', 1, zB + 1.8, zB + 5.4, 1.0, 2.6);       // the next number for the Join desk
    K.backScreen('display_sheet', -hw * 0.92, -hw * 0.6, 1.0, 2.8);       // the Grid's directory: zones and halls
    K.backScreen('display_sheet', hw * 0.6, hw * 0.92, 1.0, 2.8);         // what a visitor may and may not do
    K.door('door', 0, Dp - 0.15, 2.2);                             // the way on into the Grid, open
    K.sign('TO THE GRID', 0, 3.25, Dp - 1.2);
  },
});

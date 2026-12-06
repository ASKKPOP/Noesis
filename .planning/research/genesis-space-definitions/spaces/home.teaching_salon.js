// Teaching Salon: a home whose annex is a small lesson room. Purpose -> needs -> design.
// The plan is one axis from the open door at the near end: the centre aisle, the fan of seats, the lectern in its ring,
// and the owner's column behind glass at the head of the class, its chamber shut by a door at the back. Left of the lectern: where the skill came from. Right: where a
// learner takes it up. Everything behind the chamber is the owner's empty Development Bay.
SPACE('home.teaching_salon', {
  name: 'Teaching Salon',
  purpose: 'The home of a Nous that teaches. The owner passes one skill at a time to a small class, shows the lineage of that skill (the chain of lessons it came down through), and lets a learner try it and teach it back. Nothing is bought or sold here, and no visitor enters the owner\'s chamber.',
  users: 'The owner Nous, who teaches from its compute column; learner Nous and visiting people who come for a lesson; now and then a guest teacher at the lectern.',
  needs: [
    { need: 'A visitor is met at the near end before the lesson', object: 'reception_desk', why: 'One counter at the near end, at the back of the class: a visitor is received here and then walks up the aisle to a seat.' },
    { need: 'A visitor sees where it comes in, and the owner\'s chamber is closed', object: 'door', why: 'The way in at the near end, at the back of the class, stands open; a shut door fills the chamber\'s one opening, at its back toward the owner\'s own bay.' },
    { need: 'Each learner sees the teacher, the lineage and the other learners', object: 'seat', why: 'Eight seats in one arc round the lectern, four on each side of a centre aisle, all turned to the teacher.' },
    { need: 'A visitor waits for the next lesson, or a full class spills over', object: 'seat', why: 'Three more seats at the near end, behind the arc: a place to wait that still sees the lectern.' },
    { need: 'One voice teaches at a time', object: 'console_table', why: 'A stand with a small glass pane at the middle of the arc: the owner speaks through it, and a guest teacher stands behind it.' },
    { need: 'Everyone knows who holds the floor', object: 'light_ring', why: 'A ring of light in the deck round the lectern: whoever stands in it is teaching, so a learner who teaches back steps into it.' },
    { need: 'Every skill shows where it came from', object: 'display_sheet', why: 'A tall glass sheet left of the lectern shows the chain of lessons the skill passed through, down to this class. It shows no private record.' },
    { need: 'A learner tries the skill that was just taught', object: 'console_table', why: 'One terminal right of the lectern, in front of the class. It runs practice only: the skill store is not connected yet.' },
    { need: 'The class watches the try and learns from it', object: 'display_sheet', why: 'A second glass sheet behind the terminal shows the learner\'s try large enough for every seat.' },
    { need: 'The owner\'s mind runs here and teaches from here', object: 'compute_column', why: 'The owner\'s compute column stands at the head of the class, on the same line as the aisle and the lectern, so every seat looks straight at its teacher.' },
    { need: 'The class sees its teacher, but nobody steps into the chamber', object: 'round_wall', why: 'A ring of glass panels round the column: clear to look through, closed on every side a visitor can reach; its one opening, at the back toward the owner\'s own bay, is closed by a shut door.' },
    { need: 'The owner can build more later, such as a second classroom', object: 'floor_marking', why: 'A dashed outline marks everything behind the chamber, over 40% of the deck, as the Development Bay. It stays empty.' },
    { need: 'All eyes turn to one teacher', object: 'room', why: 'A long room entered at the back of the class: the light ring overhead and the rings in the deck are centred on the lectern, so the room itself draws the fan.' },
  ],
  zones: [
    { name: 'Back of the class', where: 'the first 3 m of the room: counter on the right, waiting seats on the left', holds: ['door', 'reception_desk', 'seat'] },
    { name: 'Salon fan', where: 'the arc of seats round the lectern, with the aisle up the middle', holds: ['seat'] },
    { name: 'Teaching front', where: 'one row across the room at the lectern: lineage on the left, practice on the right', holds: ['display_sheet', 'console_table', 'light_ring', 'console_table'] },
    { name: 'Owner\'s chamber', where: 'on the centre line, right behind the lectern', holds: ['round_wall', 'door', 'compute_column'] },
    { name: 'Development Bay', where: 'everything behind the chamber, wall to wall, to the far wall: left empty', holds: ['floor_marking'] },
  ],
  room: { theme: 'amber', depth: 'long', width: 'medium', ceiling: 'octa', light: 'ring', floor: 'rings', floorTone: 'walnut', palette: 'ivory', eye: 2.6, lens: 0.47, frame: 'octa', centre: 0.28 },
  draw(K) {
    const { hw, Dp } = K, rad = Math.PI / 180;
    const zl = K.fz;                 // the lectern: the centre of the room's light ring and deck rings
    const zch = zl + 2.9, R = 2.0;   // the owner's chamber: centre and corner radius (its flat faces are 1.85 m out)
    const zb = Dp * 0.555;           // the Development Bay begins here

    // Seats. The class faces the far end, so each seat is three blocks with its back rest on the hatch side
    // (the kit's own seat shows its back rest on the far side).
    const chair = (x, z) => {
      K.box('seat', x - 0.3, x + 0.3, 0, 0.2, z - 0.26, z + 0.3, { color: '#efe6d8', detail: false });
      K.box('seat', x - 0.27, x + 0.27, 0.2, 0.42, z - 0.28, z + 0.27, { color: '#c98a4e', detail: false });
      K.box('seat', x - 0.27, x + 0.27, 0.42, 0.85, z - 0.3, z - 0.17, { color: '#c98a4e', detail: false });
    };

    // Salon fan: eight seats in one arc, 3.2 m from the lectern; the centre aisle (0.95 m) runs from the way in to the ring.
    for (const s of [-1, 1]) for (const d of [14, 30, 46, 62]) chair(s * Math.sin(d * rad) * 3.2, zl - Math.cos(d * rad) * 3.2);

    // Back of the class: the way in stands open; the counter right of it, three waiting seats left of it (they double as overflow).
    K.door('door', 0, 0, 2.0);
    K.counter('reception_desk', hw * 0.5, 0.9, 1.6);
    K.sign('RECEPTION', hw * 0.5 - 0.1, 0.8, 0.9);                 // on the counter's front, so it hides nothing behind it
    for (const d of [-35, -45.5, -56]) chair(Math.sin(d * rad) * 5.2, zl - Math.cos(d * rad) * 5.2);

    // Teaching front, left to right: where the skill came from, who teaches it now, where a learner takes it up.
    K.screen('display_sheet', -(hw - 0.4), -(hw - 2.3), 0.6, 2.6, zl + 0.9);
    K.sign('LINEAGE', -(hw - 1.35), 2.85, zl + 0.9);
    K.floorRing('light_ring', 0, zl, 1.2);
    K.box('console_table', -0.4, 0.4, 0, 1.15, zl - 0.2, zl + 0.2, { edge: true });
    K.screen('console_table', -0.3, 0.3, 1.18, 1.5, zl);
    K.desk('console_table', hw - 1.35, zl - 0.1, 1.4);
    K.screen('display_sheet', hw - 2.3, hw - 0.4, 0.6, 2.6, zl + 0.9);
    K.sign('PRACTICE', hw - 1.35, 2.85, zl + 0.9);

    // Owner's chamber: the compute column inside eight-sided glass. The back panel is left out for the owner's shut door.
    K.column('compute_column', 0, zch);
    for (let k = 0; k < 8; k++) {
      if (k === 1) continue;
      const a0 = (22.5 + 45 * k) * rad, a1 = (22.5 + 45 * (k + 1)) * rad;
      K.glass('round_wall', Math.cos(a0) * R, zch + Math.sin(a0) * R, Math.cos(a1) * R, zch + Math.sin(a1) * R, 2.6);
    }
    K.door('door', 0, zch + R * Math.cos(22.5 * rad), 2 * R * Math.sin(22.5 * rad), 2.3, { closed: true });   // the chamber door, shut
    K.sign('OWNER ONLY', 0, 2.4, zch - 1.87);

    // Development Bay: everything behind the chamber, empty. (2*hw - 0.4) x (0.445*Dp - 0.2) is 41% of the deck or more.
    K.mark('floor_marking', [[hw * 0.42, zb], [hw - 0.2, zb], [hw - 0.2, Dp - 0.2], [-(hw - 0.2), Dp - 0.2], [-(hw - 0.2), zb]], { style: 'dash' });
    K.sign('DEV BAY', hw * 0.64, 0.4, zb + 0.8);
  },
});

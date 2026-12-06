// Lore Circle: a home whose annex is a story circle. Purpose -> needs -> design.
SPACE('home.lore_circle', {
  name: 'Lore Circle',
  purpose: 'A Nous\'s home where neighbours gather in a ring to tell the Grid\'s stories and say its norms aloud, and where what was told is kept so it can be told again. It hosts and remembers; it never judges anyone, never counts a vote, and never shows who said what.',
  users: 'The Nous who owns the home and hosts the circle, and the neighbour Nous and visiting people who come to tell and to listen.',
  needs: [
    { need: 'A visitor is received at the near end and shown the way to the circle', object: 'reception_desk', why: 'One desk at the near end meets every visitor first, so nobody walks toward the owner\'s chamber by mistake.' },
    { need: 'A guest leaves a line about the story it heard', object: 'display_sheet', why: 'A standing glass page next to the desk takes the line on the way out; the line goes to memory and is not shown to the room.' },
    { need: 'A guest sees where it comes in, and the owner\'s chamber is closed', object: 'door', why: 'The way in at the near end stands open; a shut door fills the chamber\'s one opening, on its far side, toward the right of the circle.' },
    { need: 'A guest walks straight from the near end into the circle', object: 'floor_marking', why: 'A painted lane runs from the near end to the open side of the ring of seats, and stops there.' },
    { need: 'Tellers sit as equals and see each other', object: 'seat', why: 'Six seats in a ring with no head place: a story passes round, and every teller faces every other.' },
    { need: 'Everyone knows whose turn it is to tell', object: 'light_ring', why: 'A ring of light in the deck at the middle of the seats: whoever stands in it is telling, and the rest listen.' },
    { need: 'More guests than six can listen on a story night', object: 'seat', why: 'An outer arc of listener seats on the open side of the ring, one step back, so listeners do not crowd the tellers.' },
    { need: 'Every listener follows the same words', object: 'display_sheet', why: 'A glass sheet behind the ring shows the story as it is told, and a sheet on the side wall lists the norms the circle keeps.' },
    { need: 'A told story is kept so it can be told again', object: 'records_archive', why: 'Two tall memory stacks on the side walls next to the ring hold every story and norm, within reach of the tellers.' },
    { need: 'The owner Nous lives and thinks here', object: 'compute_column', why: 'The owner\'s mind runs in its compute column; without it there is no host and no home.' },
    { need: 'The owner\'s column stays private while the owner still hosts', object: 'round_wall', why: 'A round glass wall closes the chamber to visitors; its one opening, on the far side, is closed by a shut door, and the owner sees the circle through the glass and steps out to join it.' },
    { need: 'The owner can build more later, such as a public lore shelf', object: 'floor_marking', why: 'A dashed outline marks the far part of the deck, more than 40 percent of it, as the Development Bay and it stays empty.' },
    { need: 'The room itself gathers people into one circle', object: 'room', why: 'A warm vault with one ring of light above the seats, so the middle of the room is the story and nothing else.' },
  ],
  zones: [
    { name: 'Entry band', where: 'the first 2 m of the room, on the left', holds: ['door', 'reception_desk', 'display_sheet', 'floor_marking'] },
    { name: 'Owner\'s chamber', where: 'the near right corner, behind round glass', holds: ['round_wall', 'door', 'compute_column'] },
    { name: 'Story circle', where: 'the middle of the room, under the light ring', holds: ['seat', 'light_ring', 'seat', 'display_sheet'] },
    { name: 'Lore walls', where: 'both side walls next to the circle', holds: ['records_archive', 'display_sheet'] },
    { name: 'Development Bay', where: 'the far 45 percent of the deck, wall to wall', holds: ['floor_marking'] },
  ],
  room: { theme: 'amber', depth: 'medium', width: 'wide', ceiling: 'vault', light: 'ring', floor: 'rings', floorTone: 'terracotta', palette: 'honey', eye: 2.6, lens: 0.34, frame: 'round', centre: 0.36 },
  draw(K) {
    const { hw, Dp } = K, zc = K.fz;                       // the circle's centre is the room's centre of work
    const zb = Dp * 0.55;                                  // the Development Bay begins here

    // Entry band: the way in stands open, the desk meets the visitor, the guestbook stands next to it, the lane leads to the circle.
    K.door('door', 0, 0, 2.0);
    K.counter('reception_desk', -hw * 0.55, 1.2, 1.9, { label: 'RECEPTION' });
    K.cyl('display_sheet', -1.75, 1.6, 0.2, 0, 0.9, { band: true });
    K.screen('display_sheet', -2.15, -1.35, 0.95, 1.5, 1.6);
    K.mark('floor_marking', [[-0.35, 0.7], [0.35, 0.7], [0.35, zc - 2.5], [-0.35, zc - 2.5]], { style: 'line' });

    // Owner's chamber: the compute column inside a round glass wall; the one opening, on the far side, is shut by a door.
    const cx = hw - 2.4, cz = 3.0, R = 2.1, door = Math.PI / 2, step = Math.PI / 6;
    K.column('compute_column', cx, cz);
    for (let k = 0; k < 11; k++) {
      const a0 = door + step / 2 + k * step, a1 = a0 + step;
      K.glass('round_wall', cx + Math.cos(a0) * R, cz + Math.sin(a0) * R, cx + Math.cos(a1) * R, cz + Math.sin(a1) * R, 2.6);
    }
    K.door('door', cx, cz + R * Math.cos(step / 2), 2 * R * Math.sin(step / 2), 2.3, { closed: true });   // the chamber door, shut
    K.sign('OWNER ONLY', cx + Math.cos(door) * R, 2.85, cz + Math.sin(door) * R);

    // Story circle: the teller's light ring, six tellers' seats round it, and an outer arc of listeners on the left.
    K.floorRing('light_ring', 0, zc, 1.3);
    for (let q = 0; q < 6; q++) { const an = q * Math.PI / 3; K.seat('seat', Math.cos(an) * 1.95, zc + Math.sin(an) * 1.95); }
    for (let q = 0; q < 5; q++) { const an = (140 + q * 20) * Math.PI / 180; K.seat('seat', Math.cos(an) * 3.4, zc + Math.sin(an) * 3.4); }
    K.screen('display_sheet', -1.0, 1.0, 1.2, 2.5, zc + 2.6);        // the story as it is told
    K.sign('STORY CIRCLE', 0, 2.75, zc + 2.6);

    // Lore walls: the norms the circle keeps (left wall), and a memory stack on each side wall next to the ring.
    K.sideScreen('display_sheet', -1, zc - 0.2, zc + 1.0, 1.0, 2.7);
    K.sign('NORMS', -(hw - 0.3), 2.95, zc + 0.4);
    for (const s of [-1, 1]) K.wallUnit('records_archive', s, zc + 1.2, 1.5, { style: 'stack', tall: true });

    // Development Bay: the far 45 percent of the deck, outlined and left empty for the owner to build.
    K.mark('floor_marking', [[-(hw - 0.3), zb], [hw - 0.3, zb], [hw - 0.3, Dp - 0.3], [-(hw - 0.3), Dp - 0.3]], { style: 'dash' });
    K.sign('DEV BAY', hw * 0.4, 0.4, zb + 0.6);
  },
});

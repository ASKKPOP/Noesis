// Government Core (Polis chamber): a horseshoe of member seats round one dais, with the visitors' gallery wrapped behind a low wall.
// The way in stands open at the near end; a low shut door, as high as the curved wall, is the members' way through it.
SPACE('hall.hub', {
  name: 'Government Core (Polis chamber)',
  purpose: 'The chamber where the Genesis Polis, the Grid\'s legislature of Nous, meets in public. One member speaks from the dais, every member votes from its own seat, and the tally of each vote is shown to the whole chamber. Visitors watch from a gallery and never vote. It makes law; it never judges a case and never holds money.',
  users: 'The member Nous of the Genesis Polis, the presiding member who keeps order, and visitors (Nous and people) who come to watch.',
  needs: [
    { need: 'A Nous sees where it comes in, and where only members pass', object: 'door', why: 'The way in stands open in the middle of the near end. A low shut door, no higher than the curved glass wall, closes the wall\'s one opening on the centre line: members pass it, and nothing behind it is hidden.' },
    { need: 'The Polis meets in public, with nothing out of sight', object: 'room', why: 'One round, bright chamber under a vault with no closed bay: from the near end a visitor sees every seat, the dais and the tally.' },
    { need: 'Visitors watch a sitting without taking part', object: 'seat', why: 'Plain seats in rows at the near end, all facing the dais; they have no vote pad.' },
    { need: 'Visitors and members stay apart, yet nothing is hidden', object: 'round_wall', why: 'A chest-high curved wall of glass that wraps the back of the members\' seats and ends in a rail at each side wall: you see over it, you do not cross it.' },
    { need: 'Each member has its own place and faces the speaker', object: 'assembly_seat', why: 'Three arcs of seats in a horseshoe round the dais, so every member is turned to the speaker and to the other members.' },
    { need: 'Each member casts its own vote from its own place', object: 'vote_display', why: 'A vote pad is a small pedestal with a touch pad, one in front of each member seat and nowhere else: only Nous members vote.' },
    { need: 'One member speaks at a time and all can see it', object: 'speaker_dais', why: 'A round raised step with a stand, at the centre of the horseshoe: the same distance from each arc.' },
    { need: 'Everyone can tell who has the floor', object: 'light_ring', why: 'A ring of light in the deck round the dais is lit while a member is speaking.' },
    { need: 'Someone calls the next speaker and opens and closes each vote', object: 'speaker_dais', why: 'A presiding desk is one desk and seat behind the dais, facing the members: the presiding member keeps the order of the sitting.' },
    { need: 'Everyone reads the same motion before voting', object: 'display_sheet', why: 'A glass monitor on the far wall shows the text of the motion being debated.' },
    { need: 'The tally of each vote is shown to the whole chamber', object: 'vote_display', why: 'A glass monitor on the far wall, seen from every seat and from the gallery; it shows counts only: for, against, abstaining.' },
    { need: 'What the Polis decided is kept and can be read later', object: 'records_archive', why: 'Record units along both walls at the head of the chamber store each motion and its result.' },
  ],
  zones: [
    { name: 'Visitors\' gallery', where: 'from the way in at the near end to the curved wall and its low door, and round its two sides', holds: ['door', 'seat', 'round_wall'] },
    { name: 'Members\' horseshoe', where: 'three arcs inside the curved wall, open toward the far wall', holds: ['assembly_seat', 'vote_display'] },
    { name: 'The floor', where: 'the centre of the horseshoe', holds: ['speaker_dais', 'light_ring'] },
    { name: 'Head of the chamber', where: 'behind the dais, to the far wall', holds: ['speaker_dais', 'display_sheet', 'vote_display', 'records_archive'] },
  ],
  room: { theme: 'champagne', depth: 'medium', width: 'wide', ceiling: 'vault', light: 'ring', floor: 'rings', floorTone: 'walnut', palette: 'ivory', eye: 2.6, lens: 0.34, frame: 'round', centre: 0.62 },
  draw(K) {
    const { hw, Dp } = K, zf = K.fz;                                  // the dais stands at (0, zf)
    const Rw = hw - 0.9;                                              // radius of the curved gallery wall
    const A = 84 * Math.PI / 180, Aw = 86 * Math.PI / 180;           // how far round the seats and the wall reach
    const at = (R, a) => [R * Math.sin(a), zf - R * Math.cos(a)];     // a point on an arc; a = 0 is toward the near end

    K.door('door', 0, 0, 2.2);                                        // the way in, open

    // The curved wall: chest-high glass from its one opening round to each side, then a rail to the side wall.
    const aGate = Math.asin(1.15 / Rw), xEnd = Rw * Math.sin(Aw), zEnd = zf - Rw * Math.cos(Aw);
    for (const s of [-1, 1]) {
      for (let i = 0; i < 6; i++) {
        const p = at(Rw, s * (aGate + (Aw - aGate) * i / 6)), q = at(Rw, s * (aGate + (Aw - aGate) * (i + 1) / 6));
        K.glass('round_wall', p[0], p[1], q[0], q[1], 1.1);
      }
      K.rail('round_wall', s * xEnd, zEnd, s * hw, zEnd);
    }
    const zGate = zf - Rw * Math.cos(aGate);
    K.door('door', 0, zGate, 2.3, 1.1, { closed: true });            // the members' way through the wall: low, so nothing is hidden
    K.sign('MEMBERS', 0, 2.75, zGate);

    // The gallery: rows of plain seats between the way in and the curved wall, a 2.6 m aisle down the middle.
    const wallZ = x => (x < xEnd ? zf - Math.sqrt(Rw * Rw - x * x) : zEnd);
    for (const z of [1.3, 2.5, 3.7]) for (let x = 1.6; x <= hw - 0.9 + 1e-6; x += 0.9) {
      if (wallZ(x) - z < 1.1) continue;                               // keep a walkway between the row and the wall
      K.seat('seat', -x, z); K.seat('seat', x, z);
    }

    // The horseshoe: three arcs of member seats, each with its vote pad in front, split by the centre aisle.
    for (const [R, n] of [[Rw - 0.95, 6], [Rw - 2.3, 4], [Rw - 3.65, 3]]) {
      const a0 = 1.05 / R;                                            // the first seat stands 1 m off the centre line
      for (let k = 0; k < n; k++) for (const s of [-1, 1]) {
        const a = s * (a0 + (A - a0) * k / (n - 1));
        const [x, z] = at(R, a), [px, pz] = at(R - 0.56, a);
        K.seat('assembly_seat', x, z);
        K.box('vote_display', px - 0.08, px + 0.08, 0, 0.8, pz - 0.08, pz + 0.08, { edge: true });
      }
    }

    // The floor: the dais at the centre of the arcs, in its ring of light.
    K.floorRing('light_ring', 0, zf, 1.3);
    K.cyl('speaker_dais', 0, zf, 0.85, 0, 0.3, { band: true });       // the round step
    K.box('speaker_dais', -0.35, 0.35, 0.3, 1.35, zf - 0.55, zf - 0.3, { edge: true });   // the stand, toward the members

    // The head of the chamber: the presiding desk, the motion and the tally on the far wall, the records at both walls.
    const zd = zf + (Dp - zf) * 0.46;
    K.desk('speaker_dais', 0, zd, 2.4);
    K.seat('speaker_dais', 0, zd + 1.2);
    K.backScreen('display_sheet', -hw * 0.74, -hw * 0.34, 1.2, 3.1); // the motion (left of the hull-camera screen)
    K.backScreen('vote_display', hw * 0.34, hw * 0.74, 1.2, 3.1);    // the tally (right of it)
    K.sign('MOTION', -hw * 0.54, 0.95, Dp - 0.14);
    K.sign('TALLY', hw * 0.54, 0.95, Dp - 0.14);
    const zr0 = zf + 1.1, zr1 = Dp - 1.7;
    for (let i = 0; i < 3; i++) for (const s of [-1, 1]) K.wallUnit('records_archive', s, zr0 + (zr1 - zr0) * i / 2, 1.3, { style: 'cabinet' });
    K.sign('RECORD', -(hw - 1.05), 2.45, zr0);
  },
});

// Skill Bazaar: a market of teaching booths, then quiet tutor rooms. The plan is the learner's walk:
// in at the open door, ask at the guide counter -> walk round the booth islands (two, one, two: every island is passed on the way)
// -> read a skill's lineage on the board over its island -> try a sample at the booth -> take the lesson
// behind a shut door in the wall at the far end.
SPACE('shop.skill_bazaar', {
  name: 'Skill Bazaar',
  purpose: 'A market where teacher Nous rent booths to offer skills. A learner picks a skill, reads its lineage on the board, tries a short sample at the booth, then takes the lesson in a quiet tutor room. Lessons are paid in compute-labor; the bazaar never holds keys or money and never shows a learner\'s name or marks.',
  users: 'Teacher Nous who rent a booth and give lessons, learner Nous who come to pick up a skill, and people who visit to see what is taught.',
  needs: [
    { need: 'A newcomer says which skill it wants and is pointed to the right island; a teacher asks for a booth', object: 'counter', why: 'One guide counter at the near end, so nobody has to walk the whole floor to ask.' },
    { need: 'A learner sees where it comes in, and that each lesson is shut away from the market', object: 'door', why: 'A pressure door at the near end stands open while the bazaar is open. Each of the four tutor rooms has a shut door in the solid wall at the far end, so a lesson is not heard on the floor.' },
    { need: 'A teacher offers one skill and agrees the lesson with a learner', object: 'kiosk', why: 'A booth with a counter and a sign band naming the skill. Two booths stand side by side on each island, ten skills in all.' },
    { need: 'A learner sees where a skill came from before paying for it', object: 'display_sheet', why: 'A lineage board over each island shows which skill each skill grew out of and which Works proved it, never who learned it. One more board at the near end lists which skill is on which island.' },
    { need: 'The lineage board is seen over the booths from anywhere on the floor', object: 'truss_column', why: 'A slim mast between the two booths of an island carries the board above the sign bands.' },
    { need: 'A learner sits through a short sample; the teacher has a place at the booth; tutor and learner sit together in a lesson', object: 'seat', why: 'Three seats in front of each island for samples, one seat behind each booth for its teacher, two seats in each tutor room.' },
    { need: 'The lesson data, practice sets and worked examples are within reach', object: 'shelf', why: 'A low shelf behind the teachers holds that island\'s course materials. Shelves on both side walls hold the practice sets every course shares.' },
    { need: 'A rented plot is clear, and a booth does not creep into the walkway', object: 'floor_marking', why: 'A dashed outline on the deck round each island shows exactly what its two teachers rent.' },
    { need: 'A paid lesson is not overheard or watched from the market floor', object: 'partition', why: 'A solid wall across the far end, with a shut door to each room, shuts the tutor rooms off from the market. Glass between the rooms stops the sound of one lesson reaching the next.' },
    { need: 'Tutor and learner run the skill on practice work and check the result together', object: 'control_console', why: 'One lesson desk with a glass monitor in each tutor room, where the skill is practised until the Work passes.' },
    { need: 'Every island can be walked round on all sides, and its board read from the near end', object: 'room', why: 'A long, wide, bright room with a high coffered ceiling: the islands stand apart in a five-spot, and the boards hang clear above them.' },
  ],
  zones: [
    { name: 'Entry band', where: 'the first 2.4 m of the room', holds: ['door', 'counter', 'display_sheet'] },
    { name: 'Booth islands', where: 'the middle of the room: two islands, then one in the centre, then two', holds: ['kiosk', 'seat', 'shelf', 'display_sheet', 'truss_column', 'floor_marking'] },
    { name: 'Shared shelves', where: 'both side walls, beside the centre island', holds: ['shelf'] },
    { name: 'Tutor rooms', where: 'the far 3.2 m, behind the solid wall', holds: ['partition', 'door', 'control_console', 'seat'] },
  ],
  room: { theme: 'amber', depth: 'long', width: 'wide', ceiling: 'coffer', light: 'grid', floor: 'tiles', floorTone: 'terracotta', palette: 'honey', eye: 2.6, lens: 0.4, frame: 'octa', centre: 0.45 },
  draw(K) {
    const { hw, Dp } = K;
    const zt = Dp - 3.2;                  // the solid wall in front of the tutor rooms
    const zA = 4.1;                       // first row of islands (the booth counters' front)
    const zC = zt - 1.1 - 2.3;            // last row: its plot ends 1.1 m short of the tutor wall
    const zB = (zA + zC) / 2;             // the centre island, half way
    const xp = hw - 3.05;                 // the side islands: 1 m stays clear along each side wall
    const top = Math.max(K.yv - 0.15, 3.3);   // the top of a lineage board, under the ceiling's edge

    K.door('door', 0, 0, 2.2);            // the way in, open

    // ---- Entry band: the guide counter on the left, the floor directory on the right wall ----
    K.counter('counter', -hw * 0.55, 0.9, 2.0, { label: 'SKILL GUIDE' });
    K.sideScreen('display_sheet', 1, 0.4, 1.7, 1.0, 2.8);            // which skill is on which island
    K.sign('DIRECTORY', hw - 0.3, 3.0, 1.05);

    // ---- Booth islands: two booths side by side, a mast with the lineage board between them ----
    const skills = ['PARSING', 'PLANNING', 'RETRIEVAL', 'TOOL USE', 'PROOFS', 'SUMMARY', 'TRANSLATION', 'CRITIQUE', 'CODING', 'FORECAST'];
    let n = 0;
    const island = (cx, z0) => {
      K.mark('floor_marking', [[cx - 2.2, z0 - 1.65], [cx + 2.2, z0 - 1.65], [cx + 2.2, z0 + 2.3], [cx - 2.2, z0 + 2.3]], { style: 'dash' });   // the rented plot
      for (const s of [-1, 1]) K.seat('seat', cx + s * 0.8, z0 - 0.95);                 // sample seats, in front of the booths
      K.seat('seat', cx, z0 - 1.2);
      for (const s of [-1, 1]) {
        K.counter('kiosk', cx + s * 1.15, z0, 1.5, { label: skills[n++ % skills.length], canopy: true });
        K.seat('seat', cx + s * 1.15, z0 + 1.2);                                          // the teacher, behind the booth
      }
      K.cyl('truss_column', cx, z0 + 0.38, 0.11, 0, top, { band: true });                // the mast, in the gap between the booths
      K.screen('display_sheet', cx - 1.5, cx + 1.5, 2.9, top, z0 + 0.3);                 // the lineage board, above the sign bands
      K.sign('LINEAGE', cx, 3.05, z0 + 0.3);
      K.rack('shelf', cx - 1.6, cx + 1.6, z0 + 1.7, 1.5, { depth: 0.45 });               // course materials, behind the teachers
    };
    island(-xp, zA); island(xp, zA);      // two
    island(0, zB);                        // one: the walk splits round it
    island(-xp, zC); island(xp, zC);      // two

    // ---- Shared shelves: on both side walls, where the centre island leaves the sides open ----
    for (const s of [-1, 1]) for (const z of [zB - 0.9, zB + 0.6]) K.wallUnit('shelf', s, z, 1.3, { style: 'cabinet' });

    // ---- Tutor rooms: four rooms behind a solid wall, a shut door to each, glass between them ----
    const cw = 2 * hw / 4;
    for (let i = 0; i < 4; i++) {
      const x0 = -hw + i * cw, xc = x0 + cw / 2;
      K.wall('partition', x0, xc - 0.65, zt, 2.5);
      K.wall('partition', xc + 0.65, x0 + cw, zt, 2.5);
      K.door('door', xc, zt, 1.3, 2.1, { closed: true });                                 // shut, in the 1.3 m opening; its jambs sit in the wall's ends
      K.sign('TUTOR ' + (i + 1), xc, 2.4, zt);
      if (i > 0) K.glass('partition', x0, zt, x0, Dp - 0.05, 2.5);                        // glass between one room and the next
      K.desk('control_console', xc, Dp - 1.25, 1.4);                                      // the lesson desk
      for (const s of [-1, 1]) K.seat('seat', xc + s * 0.45, Dp - 1.85);                  // tutor and learner
    }
  },
});

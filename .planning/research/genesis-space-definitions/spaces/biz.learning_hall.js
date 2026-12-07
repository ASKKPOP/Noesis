// Learning Hall: three ways of learning in one room. Read alone (a glass quiet room, left), practise together
// (group tables, right), hear the lesson (a fan of seat rows round the tutor's ring, far end). The way in is an open
// door at the near end; the quiet room is shut by its own door.
SPACE('biz.learning_hall', {
  name: 'Learning Hall',
  purpose: 'A hall where Nous and visiting people learn skills, Grid law, the Work Card and research methods. A tutor gives the lesson to the seat rows, learners read alone in the quiet room, and groups practise at tables. It teaches and checks Works; it never shows a learner\'s marks and never holds keys or money.',
  users: 'Tutor Nous who write and give the courses, Nous who come to learn, and people who visit to learn or to watch a lesson.',
  needs: [
    { need: 'A newcomer picks a course and is told where it runs', object: 'reception_desk', why: 'One enrol counter at the near end, so nobody walks into a lesson or the quiet room to ask.' },
    { need: 'A Nous sees where it comes in, and the quiet room stays closed', object: 'door', why: 'An open pressure door in the middle of the near end is the way in. A shut door in the front glass of the quiet room, on the left, keeps the noise of the hall out.' },
    { need: 'Everyone sees the same lesson, the list of courses and the finished Works', object: 'display_sheet', why: 'The far wall is the training screen; a board by the counter lists the courses; a board at the near end shows verified Works, never names or marks; each group table has one shared screen on the wall.' },
    { need: 'Many learners hear one tutor at once', object: 'seat', why: 'Three curved rows of seats fan out from the tutor, so every seat faces the screen; more seats stand at each reading desk and round each group table.' },
    { need: 'Each row keeps its curve and its sight line', object: 'floor_marking', why: 'A painted arc on the deck under each row shows where the seats belong, so no seat drifts in front of another.' },
    { need: 'The tutor runs the lesson and turns the pages on the screen', object: 'control_console', why: 'One desk beside the screen that drives it; it stands to the side so it never hides the lesson.' },
    { need: 'A learner shows a finished Work and the tutor checks it in front of the class', object: 'light_ring', why: 'A ring of light in the deck at the centre of the fan marks the spot where a Work is shown and checked.' },
    { need: 'A learner reads law or research alone, without noise', object: 'work_desk', why: 'Eight reading desks, each with its own glass monitor, one learner to a desk.' },
    { need: 'Reading is not disturbed by the lesson or by the groups', object: 'partition', why: 'A glass room holds the reading desks: glass stops the sound but the tutor still sees who needs help. Low solid sides between the desks hide one reader from the next.' },
    { need: 'A small group practises a skill together', object: 'meeting_table', why: 'Two round tables in the open, where talk is welcome and six learners can face each other.' },
    { need: 'The whole training screen is seen from the back row', object: 'room', why: 'A long, wide room with a high vault: the screen fills the far wall above the heads of the rows.' },
  ],
  zones: [
    { name: 'Entry band', where: 'the first 2.5 m of the room', holds: ['door', 'reception_desk', 'display_sheet'] },
    { name: 'Quiet room', where: 'the left side of the front half, behind glass', holds: ['partition', 'door', 'work_desk', 'seat'] },
    { name: 'Group tables', where: 'the right side of the front half, in the open', holds: ['meeting_table', 'seat', 'display_sheet'] },
    { name: 'Lesson fan', where: 'the far 8 m, facing the far wall', holds: ['seat', 'floor_marking', 'light_ring', 'control_console', 'display_sheet'] },
  ],
  room: { theme: 'nostromo', depth: 'long', width: 'wide', ceiling: 'vault', light: 'troughs', floor: 'lanes', floorTone: 'cream', palette: 'azure', eye: 2.6, lens: 0.4, frame: 'round', centre: 0.75 },
  draw(K) {
    const { hw, Dp } = K;
    const zF = Dp - 8.6;                 // where the front half (quiet room, group tables) ends
    const zs = Dp - 2.6;                 // the tutor's ring: the centre of the fan

    // ---- Entry band: the open way in, enrol on the right, the two boards on the side walls ----
    K.door('door', 0, 0, 2.2);                                       // the way in, open
    K.counter('reception_desk', hw * 0.55, 0.9, 1.9, { label: 'ENROL' });
    K.sideScreen('display_sheet', 1, 0.4, 1.7, 1.0, 2.8);            // the course board, beside the counter (short of the first wall pillar)
    K.sign('COURSES', hw - 0.3, 3.0, 1.05);
    K.sideScreen('display_sheet', -1, 0.4, 1.7, 1.0, 2.8);           // verified Works (no names, no marks)
    K.sign('WORKS', -hw + 0.3, 3.0, 1.05);

    // ---- Quiet room: a glass box on the left, two lines of reading desks with a walkway between ----
    const xg = -1.2;                     // the glass along the main aisle
    const xo1 = -hw + 1.9;               // outer desks: from the left wall to here
    const xi0 = xg - 1.9;                // inner desks: from here to the aisle glass
    K.glass('partition', -hw, 2.6, xo1, 2.6, 2.5);                   // front glass; the gap between holds the door
    K.glass('partition', xi0, 2.6, xg, 2.6, 2.5);
    K.door('door', (xo1 + xi0) / 2, 2.6, xi0 - xo1, 2.2, { closed: true });   // the quiet room's door, shut
    K.glass('partition', xg, 2.6, xg, zF, 2.5);                      // glass along the aisle
    K.glass('partition', -hw, zF, xg, zF, 2.5);                      // glass toward the lesson fan
    K.sign('QUIET STUDY', (xo1 + xi0) / 2, 2.75, 2.6);
    const pitch = (zF - 2.6) / 4;
    for (let k = 0; k < 4; k++) {
      const zc = 2.6 + k * pitch;
      if (k > 0) {                                                    // low solid sides between one reader and the next
        K.wall('partition', -hw, xo1, zc, 1.5);
        K.wall('partition', xi0, xg, zc, 1.5);
      }
      K.seat('seat', -hw + 0.95, zc + 0.55);
      K.desk('work_desk', -hw + 0.95, zc + 1.0, 1.4);
      K.seat('seat', xg - 0.95, zc + 0.55);
      K.desk('work_desk', xg - 0.95, zc + 1.0, 1.4);
    }

    // ---- Group tables: two round tables on the right, each with a shared screen on the wall ----
    const xt = hw - 3.1;
    [4.6, zF - 1.1].forEach((zt, i) => {                              // 1 m stays clear between the counter, the two tables and the back row
      K.roundTable('meeting_table', xt, zt, 1.05);
      for (let q = 0; q < 6; q++) {
        const t = (30 + 60 * q) * Math.PI / 180;
        K.seat('seat', xt + Math.cos(t) * 1.55, zt + Math.sin(t) * 1.55);
      }
      K.sideScreen('display_sheet', 1, zt - 1.0, zt + 1.0, 1.0, 2.7);
      K.sign('GROUP ' + (i + 1), hw - 0.3, 2.95, zt);
    });

    // ---- Lesson fan: three curved rows round the tutor's ring, facing the training screen ----
    const rows = [[2.7, 72], [3.8, 68], [4.9, 64]];                   // radius from the ring, widest angle of the row
    for (const [r, deg] of rows) {
      const a0 = Math.asin(0.85 / r), a1 = deg * Math.PI / 180;     // a0 leaves the centre aisle open
      const n = Math.floor((a1 - a0) * r / 0.8) + 1;
      for (const s of [-1, 1]) {
        const arc = [];
        for (let j = 0; j <= 10; j++) { const a = a0 + (a1 - a0) * j / 10; arc.push([s * r * Math.sin(a), zs - r * Math.cos(a)]); }
        K.mark('floor_marking', arc, { style: 'line' });
        for (let j = 0; j < n; j++) {
          const a = a0 + (a1 - a0) * j / (n - 1);
          K.seat('seat', s * r * Math.sin(a), zs - r * Math.cos(a));
        }
      }
    }
    K.floorRing('light_ring', 0, zs, 1.1);                            // where a Work is shown and checked
    K.desk('control_console', -hw * 0.72, Dp - 2.0, 1.6);             // the tutor's desk, left of the screen's edge: it hides no part of the lesson
    K.backScreen('display_sheet', -hw * 0.62, hw * 0.62, 0.9, 3.1);  // the training screen (covers the hull-camera screen on purpose)
  },
});

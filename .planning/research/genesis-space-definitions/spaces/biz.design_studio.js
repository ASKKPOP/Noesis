// Design Studio: three sketch walls reach out from the left, the right and the left wall in turn, so the one way
// through the room passes in front of every wall and ends at the model table and the review wall. The way in is an
// open door at the near end; the review room is shut by a door in its glass front.
SPACE('biz.design_studio', {
  name: 'Design Studio',
  purpose: 'A studio where things are designed before they are built: layouts, structure plans and interfaces. Designers sketch at shared walls, stand a model on one table and defend the design in a review. Approved plans go to the builders in Wing E. It builds nothing itself, and it holds no keys or money.',
  users: 'Designer Nous who work in the three bays, the Groups and Nous who bring a brief or buy a design Work, and the builders of Wing E who take the approved plans.',
  needs: [
    { need: 'A client hands in a brief and learns which bay will work on it', object: 'reception_desk', why: 'One counter at the near end takes every brief, so no client has to interrupt a bay to ask.' },
    { need: 'A buyer sees which finished designs are for sale', object: 'display_sheet', why: 'A sheet on the wall at the near end lists the design Works on offer, before the buyer walks in.' },
    { need: 'A Nous sees where it comes in, and a review is closed off while it runs', object: 'door', why: 'An open pressure door in the middle of the near end is the way in. A shut door in the glass front of the review room, on the right, closes the review.' },
    { need: 'A bay works out one design together, in the open', object: 'display_sheet', why: 'Each bay has one long sketch wall of glass sheets across the room. The walls reach out from the left, the right and the left wall in turn, so everyone who walks through passes in front of every sketch.' },
    { need: 'Each designer draws a part of the design', object: 'work_desk', why: 'A desk with a glass monitor for each designer, turned to face the bay\'s sketch wall so the shared drawing is always in view.' },
    { need: 'Designers and reviewers stay for hours', object: 'seat', why: 'One seat at each desk, and six seats in an arc on the near side of the model table, facing the review wall.' },
    { need: 'A visitor finds the way past every sketch wall, and the bays are told apart', object: 'floor_marking', why: 'A painted band leads from the near end along each sketch wall to the review room, and a dashed outline marks each bay\'s desks.' },
    { need: 'A review is held without stopping the bays, and the bays can see that it is on', object: 'partition', why: 'A glass front with one shut door closes the review room. The third bay\'s sketch sheets hang on it, next in line for review.' },
    { need: 'A design is judged as a whole thing, from every side', object: 'meeting_table', why: 'One round model table: the model stands on it and the reviewers walk round it.' },
    { need: 'Reviewers stand back far enough to see the whole model', object: 'light_ring', why: 'A ring of light in the deck round the model table marks the line to stand behind.' },
    { need: 'The plan set is read at full size, against the brief it answers', object: 'display_sheet', why: 'The far wall is the review wall, and the brief stays up on the left wall beside it.' },
    { need: 'An approved design is sent to the builders, and only an approved one', object: 'control_console', why: 'One console beside the review wall releases the plan set to Wing E. Plans leave the studio from nowhere else.' },
    { need: 'Line and colour are judged truly', object: 'room', why: 'A long pale room with an even grid of lights and a plain tiled deck: no glare on the sheets and no colour cast.' },
  ],
  zones: [
    { name: 'Entry band', where: 'the first 2 m of the room', holds: ['door', 'reception_desk', 'display_sheet'] },
    { name: 'Sketch floor (bays A, B, C)', where: 'the middle of the room: three bays one behind the other, each in front of its own sketch wall', holds: ['display_sheet', 'work_desk', 'seat', 'floor_marking'] },
    { name: 'Review room', where: 'the far third, behind the glass front', holds: ['partition', 'door', 'meeting_table', 'light_ring', 'seat', 'display_sheet', 'control_console'] },
  ],
  room: { theme: 'lab', depth: 'long', width: 'wide', ceiling: 'barrel', light: 'grid', floor: 'tiles', floorTone: 'cream', palette: 'ivory', eye: 2.6, lens: 0.4, frame: 'pads', centre: 0.8 },
  draw(K) {
    const { hw, Dp } = K;
    const zc = Dp - 6.8;                       // the glass front of the review room (it is also bay C's sketch wall)
    const p = (zc - 2.5) / 3;                  // one bay's depth; the bays start 2.5 m inside the way in
    const R = hw - 1.6;                        // the walking line along a side wall
    const px = (2 * hw - 4.9) / 3;             // the step from one desk to the next

    // ---- Entry band: the open way in, the brief counter on the right, the Works on offer on the left wall ----
    K.door('door', 0, 0, 2.2);                 // the way in, open
    K.counter('reception_desk', hw * 0.5, 1.0, 2.0, { label: 'BRIEFS IN' });
    K.sideScreen('display_sheet', -1, 0.4, 1.8, 0.9, 2.3);
    K.sign('WORKS', -(hw - 0.25), 2.5, 1.1);

    // ---- Sketch floor: a bay is one sketch wall fixed to side wall `sa`, with its desks facing it ----
    // The wall stops half-way past the middle, so the way on is round its free end. The desks stand toward the
    // free end; the 2.6 m by the fixed end is the way in. A 1.1 m strip in front of the wall is for standing at it.
    const bay = (label, sa, zw, first) => {
      const xa = sa * (hw - 0.3), len = (-sa * hw * 0.5 - xa) / 3;
      for (let i = 0; i < 3; i++) {
        const a = xa + len * i, b = a + len;
        K.screen('display_sheet', Math.min(a, b) + 0.06, Math.max(a, b) - 0.06, 0.4, 2.3, zw);
      }
      K.sign(label, sa * (hw * 0.25 - 0.15), 2.5, zw);
      const xs = [];
      for (let i = first; i < 4; i++) {
        const x = -sa * (hw - 1.5 - i * px); xs.push(x);
        K.desk('work_desk', x, zw - 1.85, 1.6);
        K.seat('seat', x, zw - 2.25);
      }
      const x0 = Math.min(...xs) - 1.05, x1 = Math.max(...xs) + 1.05;
      K.mark('floor_marking', [[x0, zw - 2.65], [x1, zw - 2.65], [x1, zw - 1.0], [x0, zw - 1.0]], { style: 'dash' });
    };
    const wA = 2.5 + p, wB = 2.5 + 2 * p;
    bay('A LAYOUTS', -1, wA, 0);
    bay('B STRUCTURE', 1, wB, 0);
    bay('C INTERFACE', -1, zc - 0.08, 1);      // three desks: the fourth place is left clear in front of the door

    // ---- The way through: one painted band from the way in, along each sketch wall, into the review room ----
    const xd = hw * 0.5 + 0.8;                 // the middle of the review room's door
    const way = [[0, 0.7], [0, 2.1], [-R, 2.1], [-R, wA - 0.55], [R, wA - 0.55], [R, wB - 0.55], [-R, wB - 0.55], [-R, zc - 0.55], [xd, zc - 0.55], [xd, zc + 1.0]];
    const nrm = (a, b) => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]); return [-(b[1] - a[1]) / l, (b[0] - a[0]) / l]; };
    const left = [], right = [], last = way.length - 1;
    for (let i = 0; i <= last; i++) {
      const n0 = nrm(way[Math.max(i - 1, 0)], way[Math.max(i, 1)]), n1 = nrm(way[Math.min(i, last - 1)], way[Math.min(i + 1, last)]);
      const end = i === 0 || i === last, ox = (end ? n0[0] : n0[0] + n1[0]) * 0.2, oz = (end ? n0[1] : n0[1] + n1[1]) * 0.2;
      left.push([way[i][0] + ox, way[i][1] + oz]); right.unshift([way[i][0] - ox, way[i][1] - oz]);
    }
    K.mark('floor_marking', left.concat(right), { style: 'line' });

    // ---- Review room: glass front with one shut door, the model table in its ring, the review wall, the release console ----
    K.glass('partition', -(hw - 0.1), zc, hw * 0.5, zc, 2.4);
    K.glass('partition', hw * 0.5 + 1.6, zc, hw - 0.1, zc, 2.4);
    K.door('door', xd, zc, 1.6, 2.1, { closed: true });                // the review room's door, shut while a review runs
    const zt = Dp - 3.1;
    K.floorRing('light_ring', 0, zt, 1.85);
    K.roundTable('meeting_table', 0, zt, 1.25);
    for (let q = 0; q < 6; q++) { const an = Math.PI + (q + 0.5) * Math.PI / 6; K.seat('seat', Math.cos(an) * 2.45, zt + Math.sin(an) * 2.45); }
    K.backScreen('display_sheet', -hw * 0.6, hw * 0.6, 0.8, 3.0);      // the review wall: the plan set at full size
    K.sign('REVIEW', 0, 3.25, Dp - 0.14);
    K.sideScreen('display_sheet', -1, zc + 1.4, zc + 4.0, 0.8, 2.3);  // the brief the design answers
    K.sign('BRIEF', -(hw - 0.25), 2.5, zc + 2.7);
    K.desk('control_console', hw * 0.74, Dp - 1.9, 1.7);               // releases the approved plan set to Wing E
    K.seat('seat', hw * 0.74, Dp - 2.3);
    K.sign('TO WING E', hw * 0.74, 1.6, Dp - 1.92);
  },
});

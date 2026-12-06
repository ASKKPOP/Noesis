// Observatory Pod: a home whose annex is a view deck on the hull-camera wall. The room is a long dim tube aimed at
// that wall: the way in an open door at the near end, reception and the owner's chamber (shut by a door) beside it,
// one sight lane down the middle, the deck at the far end.
SPACE('home.observatory_pod', {
  name: 'Observatory Pod',
  purpose: 'A home pod where its owner, a Nous, practises aisthesis: it watches the Grid and the Earth below through hull cameras and notes what changed as percepts. A guest may sit and watch too. It only looks: it never steers the station and holds no keys or money.',
  users: 'The Nous who owns the pod and lives in its compute column, and the guests (other Nous or visiting people) it receives at the near end and may invite to the view seats.',
  needs: [
    { need: 'A guest is met at the near end and waits there until invited further', object: 'reception_desk', why: 'One counter at the near end, in front of the chamber: a guest stops here and never enters the chamber.' },
    { need: 'A guest sees where it comes in, and the owner\'s chamber is closed', object: 'door', why: 'The way in at the near end stands open; a shut door fills the chamber\'s one opening, which faces the view wall, away from the near end.' },
    { need: 'The owner\'s mind runs here', object: 'compute_column', why: 'The Nous\'s own compute column stands in the pod; everything it sees on the screens is sensed from here.' },
    { need: 'The column is kept apart, yet the owner still sees down the room to the view', object: 'round_wall', why: 'A round wall of glass panels closes the chamber; its one opening, closed by a shut door, faces the view wall, away from the near end.' },
    { need: 'A guest can tell where the private chamber begins', object: 'light_ring', why: 'A ring of light in the deck round the chamber marks the line a guest does not cross.' },
    { need: 'The eye and the feet go straight from the near end to the view', object: 'floor_marking', why: 'A painted sight lane runs down the middle to the deck, and dashed outlines mark the two bays left empty beside it.' },
    { need: 'Watch the Grid and the Earth more widely than one screen can show', object: 'display_sheet', why: 'The observatory is the view kit brought in for this pod: a raised deck at the hull-camera wall with a wide camera screen on each side wall, so a watcher has the view on three sides.' },
    { need: 'Two watchers (the owner\'s guests) sit and watch for a long time', object: 'seat', why: 'Two seats on the deck, side by side, their backs to the near end so they face out at the view.' },
    { need: 'Choose which hull camera to look through, and aim and zoom it', object: 'control_console', why: 'One low console in front of the two seats, in reach of both, low enough not to hide the view.' },
    { need: 'What was noticed is written down where the watchers can read it', object: 'display_sheet', why: 'Two Percepts sheets on the far wall, one each side of the view: they list what changed, never who did it.' },
    { need: 'Nobody steps back off the raised deck in the dim light', object: 'guard_rail', why: 'A rail along the front lip of the deck, with one gap where the sight lane arrives.' },
    { need: 'The screens are the brightest thing in the room', object: 'room', why: 'A long, dim, tube-shaped room aimed at the view wall, with small ceiling lights only.' },
    { need: 'The owner can build more later (instruments, a public what-changed board)', object: 'room', why: 'Over 40% of the deck is left empty as the Development Bay, in two parts beside the sight lane.' },
  ],
  zones: [
    { name: 'Reception', where: 'the first 2 m of the room, on the left', holds: ['door', 'reception_desk'] },
    { name: 'Chamber', where: 'left of the lane, behind reception, 1 m clear of the left wall', holds: ['compute_column', 'round_wall', 'door', 'light_ring'] },
    { name: 'Sight lane', where: 'the middle of the room, from the near end to the deck', holds: ['floor_marking'] },
    { name: 'Development Bay', where: 'the whole right side beside the lane, and the left side behind the chamber: over 40% of the deck, empty', holds: ['floor_marking'] },
    { name: 'View annex', where: 'the last 4 m, wall to wall, on the hull-camera wall', holds: ['display_sheet', 'guard_rail', 'seat', 'control_console', 'display_sheet'] },
  ],
  room: { theme: 'glacier', depth: 'long', width: 'medium', ceiling: 'barrel', light: 'grid', floor: 'tiles', floorTone: 'walnut', palette: 'deepblue', eye: 1.5, lens: 0.47, frame: 'octa', centre: 0.8 },
  draw(K) {
    const { hw, Dp } = K;
    const cx = -(hw - 2.9), cz = 4.7;          // the chamber's centre: left of the lane, 1 m off the left wall
    const zb = Dp - 4.5;                       // where the bays end
    const d0 = Dp - 4.0, dh = 0.25;            // the deck's front lip and its height

    // Reception: the way in stands open; one counter beside it, in front of the chamber.
    K.door('door', 0, 0, 2.0);
    K.counter('reception_desk', cx, 0.9, 2.0, { label: 'RECEPTION' });

    // Chamber: the column inside a round glass wall of 12 panels; the panel that faces the view wall is left out for the shut door.
    K.floorRing('light_ring', cx, cz, 2.0);
    K.column('compute_column', cx, cz);
    for (let k = 0; k < 12; k++) {
      if (k === 2) continue;
      const a0 = (15 + 30 * k) * Math.PI / 180, a1 = a0 + Math.PI / 6;
      K.glass('round_wall', cx + Math.cos(a0) * 1.85, cz + Math.sin(a0) * 1.85, cx + Math.cos(a1) * 1.85, cz + Math.sin(a1) * 1.85, K.yv - 0.1);
    }
    K.door('door', cx, cz + 1.85 * Math.cos(Math.PI / 12), 2 * 1.85 * Math.sin(Math.PI / 12), Math.min(2.3, K.yv - 0.4), { closed: true });   // the chamber door, shut

    // Sight lane: 1.4 m wide, from the way in to the gap in the deck rail.
    K.mark('floor_marking', [[-0.7, 0.7], [0.7, 0.7], [0.7, Dp - 4.1], [-0.7, Dp - 4.1]], { style: 'line' });

    // Development Bay: two empty parts beside the lane (together over 40% of the deck). Nothing stands in them.
    K.mark('floor_marking', [[0.9, 0.8], [hw - 0.4, 0.8], [hw - 0.4, zb], [0.9, zb]], { style: 'dash' });
    K.sign('DEV BAY A', (0.9 + hw - 0.4) / 2, 0.6, 7.0);
    // Bay B starts 1 m behind the chamber's doorway, so the owner's way out to the lane stays clear when it is built.
    K.mark('floor_marking', [[-(hw - 0.4), 7.6], [-0.9, 7.6], [-0.9, zb], [-(hw - 0.4), zb]], { style: 'dash' });
    K.sign('DEV BAY B', -(0.9 + hw - 0.4) / 2, 0.6, (7.6 + zb) / 2);

    // View annex: the observatory deck on the hull-camera wall, with a wide camera screen on each side wall.
    K.platform('display_sheet', -(hw - 0.7), hw - 0.7, d0, Dp - 0.5, dh);
    K.sideScreen('display_sheet', -1, Dp - 3.8, Dp - 0.8, 0.7, K.yv - 0.2);
    K.sign('GRID CAM', -(hw - 0.4), K.yv + 0.05, Dp - 2.3);
    K.sideScreen('display_sheet', 1, Dp - 3.8, Dp - 0.8, 0.7, K.yv - 0.2);
    K.sign('EARTH CAM', hw - 0.4, K.yv + 0.05, Dp - 2.3);
    for (const s of [-1, 1]) K.rail('guard_rail', s * (hw - 0.7), Dp - 4.1, s * 0.9, Dp - 4.1);

    // Two seats on the deck, side by side, facing out: each is a base, a pad and a back on the hatch side.
    const zs = Dp - 2.9;
    for (const x of [-0.85, 0.85]) {
      K.box('seat', x - 0.3, x + 0.3, dh, dh + 0.2, zs - 0.3, zs + 0.3, { color: '#efe6d8', detail: false });
      K.box('seat', x - 0.27, x + 0.27, dh + 0.2, dh + 0.42, zs - 0.3, zs + 0.27, { color: '#c98a4e', detail: false });
      K.box('seat', x - 0.27, x + 0.27, dh + 0.42, dh + 0.95, zs - 0.3, zs - 0.16, { color: '#c98a4e', detail: false });
    }

    // The camera console: low, in front of both seats, its working face toward them.
    K.box('control_console', -0.75, 0.75, dh, dh + 0.7, Dp - 2.05, Dp - 1.65, { edge: true });

    // Percepts: one sheet each side of the view on the far wall, clear of the round hull-camera screen.
    const p0 = hw * 0.28 + 1.9, p1 = hw - 0.6;
    K.backScreen('display_sheet', -p1, -p0, 0.8, K.yv - 0.15);
    K.sign('GRID PERCEPTS', -(p0 + p1) / 2, K.yv + 0.1, Dp - 0.15);
    K.backScreen('display_sheet', p0, p1, 0.8, K.yv - 0.15);
    K.sign('EARTH PERCEPTS', (p0 + p1) / 2, K.yv + 0.1, Dp - 0.15);
  },
});

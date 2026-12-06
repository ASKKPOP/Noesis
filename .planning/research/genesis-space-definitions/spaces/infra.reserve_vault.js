// Reserve Vault: the plan is the station in small. The battery block that belongs to every wing stands in the middle,
// as the hub stands in the middle of the station; the air reserve of each wing stands round it in an arc, in the order
// of the wings. Open door -> desk -> the vault line (one shut door) -> the release console -> the block -> the ring of bays.
// It is a round plan under one ring of light, not a lane between two rows.
SPACE('infra.reserve_vault', {
  name: 'Reserve Vault',
  purpose: 'The station\'s stored supply for an emergency: sealed tanks of spare air, one bay for each wing, and strings of batteries that carry the whole Grid when the Power Hall stops. Keepers watch the levels and release air or power when a wing asks. It makes neither air nor power, and it sells nothing.',
  users: 'Reserve keeper Nous, who hold a civic operator role under Polis law, and the Nous a wing or the Polis sends to check the levels or to ask for a release.',
  needs: [
    { need: 'A caller says why it came, and a keeper checks the request before anyone goes further', object: 'reception_desk', why: 'One desk at the near end: every inspection and every release starts with a keeper, not among the tanks.' },
    { need: 'A caller sees where it comes in, and that the vault is closed beyond the front room', object: 'door', why: 'An open pressure door in the middle of the near end is the way in; a wide shut door fills the one opening in the vault line, and only keepers go through it.' },
    { need: 'The levels are measured all the time, also when nobody is in the vault', object: 'server_rack', why: 'A low rack of compute behind the desk reads the pressure of every tank and the charge of every string, and feeds the board.' },
    { need: 'Everyone sees how full the reserve is', object: 'display_sheet', why: 'A board on the wall of the front room shows the air of each wing and the charge of each string as numbers, never who asked.' },
    { need: 'Nobody strays behind a tank or brushes against a live string', object: 'guard_rail', why: 'Rails close the vault line from its shut door to both walls, join regulator to regulator round the ring, run from the two ends of the ring to the vault line, and stand round the battery block.' },
    { need: 'The way from the near end to the console, and the deck before every regulator, stay empty', object: 'floor_marking', why: 'A keep-clear lane with hazard stripes is painted from the near end to the console, and a dashed pad lies before each regulator; a dashed pad by the board shows callers where to wait.' },
    { need: 'The whole Grid keeps running when the Power Hall stops', object: 'battery_bank', why: 'Six strings of amber battery cabinets stand as one block in the middle of the room. This reserve belongs to every wing, so it stands the same few steps from each.' },
    { need: 'Spare air for each wing is kept sealed until that wing needs it', object: 'life_support_unit', why: 'An air tank is a sealed pressure tank of station air. Two stand in each bay, and the six bays stand in an arc round the block in the order of the wings, so one wing never drains another.' },
    { need: 'Reserve air reaches a wing at a pressure its lines can take', object: 'life_support_unit', why: 'One regulator cabinet stands before each bay, facing the middle; it lets the air of its two tanks down to line pressure.' },
    { need: 'Air and power leave the vault for the wings', object: 'pipe_run', why: 'A header pipe over the tanks joins the bays and leaves through the far wall; a bus tray rises from the battery block and leaves the same way.' },
    { need: 'A keeper opens the air line of one wing, or switches a string onto the bus', object: 'control_console', why: 'One console at the front of the block, facing the vault door: the keeper sees who comes in, and every regulator is a few steps away.' },
    { need: 'A keeper knows where to turn without reading a sign', object: 'room', why: 'A round plan under one ring of light, in a dark and quiet room: the shared power in the middle, the air of each wing round it, as the wings lie round the hub.' },
  ],
  zones: [
    { name: 'Front room', where: 'the first 5 m of the room: the open door in the middle of the near end, the desk and its rack on the left, the levels board and the waiting pad on the right', holds: ['door', 'reception_desk', 'server_rack', 'display_sheet', 'floor_marking'] },
    { name: 'Vault line', where: 'across the room 5.4 m in: rails from wall to wall with a shut door in the middle', holds: ['guard_rail', 'door'] },
    { name: 'Keep-clear lane', where: 'down the middle: from the near end, through the vault door, to the release console', holds: ['floor_marking'] },
    { name: 'Battery block', where: 'the middle of the room, under the ring of light, with the release console at its front', holds: ['control_console', 'battery_bank', 'guard_rail', 'pipe_run'] },
    { name: 'Ring floor', where: 'round the block, inside the ring of regulators', holds: ['floor_marking', 'guard_rail'] },
    { name: 'Wing air bays', where: 'an arc round the block: wings A, B, C from the left wall to the far wall, wings D, E, F from the far wall to the right wall', holds: ['life_support_unit', 'life_support_unit', 'pipe_run'] },
  ],
  room: { theme: 'deco', depth: 'medium', width: 'wide', ceiling: 'octa', light: 'ring', floor: 'rings', floorTone: 'walnut', palette: 'walnut', eye: 2.6, lens: 0.47, frame: 'round', centre: 0.6 },
  draw(K) {
    const { hw, Dp } = K, zc = K.fz;                   // zc: the middle of the round plan
    const AMBER = '#e2a04a';
    const rect = (x0, x1, z0, z1) => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
    const zP = 5.4;                                    // the vault line
    const R = Math.min(5.0, (Dp - zc - 1.1) / 0.93, (hw - 1.0) / 0.951);   // the circle the tanks stand on
    const Rr = R - 1.3;                                // the circle the regulators stand on
    const top = Math.min(2.9, K.yv - 0.3), yp = top + 0.1;   // the top of a tank; the height of the overhead runs

    // ---- 1. Front room: the way in, open; the caller meets a keeper first; the monitoring rack stands behind the keeper ----
    K.door('door', 0, 0, 2.0);
    const xd = -hw * 0.5;
    K.counter('reception_desk', xd, 2.4, 2.2, { label: 'KEEPER' });
    K.rack('server_rack', xd - 1.1, xd + 0.7, 4.0, 1.3, { depth: 0.8 });
    K.sideScreen('display_sheet', 1, 3.2, 5.2, 1.0, 2.8);                          // the levels board, on the right wall
    K.sign('LEVELS', hw - 0.2, 3.0, 4.7);
    K.mark('floor_marking', rect(hw - 2.8, hw - 1.0, 3.0, 4.8), { style: 'dash' });   // callers wait here, off the lane, by the board

    // ---- 2. Vault line: rails from wall to wall and one shut door ----
    K.sign('RESERVE VAULT', 0, K.yv - 0.15, zP - 0.14);
    K.rail('guard_rail', -(hw - 0.3), zP, -1.95, zP);
    K.rail('guard_rail', 1.95, zP, hw - 0.3, zP);
    K.door('door', 0, zP, 3.9, 2.2, { closed: true });                             // the vault door: keepers only

    // ---- 3. Keep-clear lane: from the way in, through the vault door, to the release console ----
    const zL = zc - 2.4;
    K.mark('floor_marking', rect(-1.5, 1.5, 0.8, zL), { style: 'line' });
    for (let z = 1.0; z + 0.8 < zL; z += 1.0) for (const s of [-1, 1])
      K.mark('floor_marking', [[s * 1.0, z], [s * 1.5, z + 0.5], [s * 1.5, z + 0.8], [s * 1.0, z + 0.3]], { style: 'fill' });

    // ---- 4. The middle: the release console, then the battery block of six strings, railed on three sides ----
    K.desk('control_console', 0, zc - 2.2, 1.8);
    for (const [z0, z1] of [[zc - 0.5, zc + 0.5], [zc + 0.8, zc + 1.8]])
      for (const [x0, x1] of [[-1.65, -0.75], [-0.45, 0.45], [0.75, 1.65]])
        K.box('battery_bank', x0, x1, 0, 1.5, z0, z1, { color: AMBER, edge: true });
    K.sign('POWER', 0, 1.78, zc - 0.5);
    K.rail('guard_rail', -2.05, zc - 0.6, -2.05, zc + 2.1);
    K.rail('guard_rail', 2.05, zc - 0.6, 2.05, zc + 2.1);
    K.rail('guard_rail', -2.05, zc + 2.1, 2.05, zc + 2.1);
    K.pipe('pipe_run', [0, 1.5, zc + 0.65], [0, yp, zc + 0.65], 4);                  // the bus rises from the block
    K.pipe('pipe_run', [0, yp, zc + 0.65], [0, yp, Dp - 0.05], 6);                  // and leaves through the far wall

    // ---- 5. Wing air bays: six bays on an arc round the block, A at the left wall round to F at the right wall ----
    const bays = [];
    for (let i = 0; i < 6; i++) {
      const th = (198 - 43.2 * i) * Math.PI / 180, ux = Math.cos(th), uz = Math.sin(th);   // u points out from the middle; (-uz, ux) runs along the arc
      const bx = R * ux, bz = zc + R * uz, gx = Rr * ux, gz = zc + Rr * uz;
      const ta = [bx + 0.66 * uz, bz - 0.66 * ux], tb = [bx - 0.66 * uz, bz + 0.66 * ux];   // the bay's two tanks, A-side then F-side
      bays.push({ g: [gx, gz], ta, tb });
      K.tank('life_support_unit', ta[0], ta[1], 0.6, top);
      K.tank('life_support_unit', tb[0], tb[1], 0.6, top);
      K.pipe('pipe_run', [ta[0], yp, ta[1]], [tb[0], yp, tb[1]], 5);               // the header joins the bay's two tanks
      K.pipe('pipe_run', [bx, yp, bz], [gx, yp, gz], 4);                           // a feed runs in to the regulator
      K.pipe('pipe_run', [gx, yp, gz], [gx, 1.35, gz], 3);                         // and drops into it
      K.box('life_support_unit', gx - 0.35, gx + 0.35, 0, 1.35, gz - 0.35, gz + 0.35, { edge: true });
      K.sign('WING ' + 'ABCDEF'[i], gx, 1.62, gz - 0.35);
      const px = (Rr - 0.9) * ux, pz = zc + (Rr - 0.9) * uz;                       // keep clear before the regulator
      K.mark('floor_marking', [[px - 0.4 * ux + 0.5 * uz, pz - 0.4 * uz - 0.5 * ux], [px + 0.4 * ux + 0.5 * uz, pz + 0.4 * uz - 0.5 * ux], [px + 0.4 * ux - 0.5 * uz, pz + 0.4 * uz + 0.5 * ux], [px - 0.4 * ux - 0.5 * uz, pz - 0.4 * uz + 0.5 * ux]], { style: 'dash' });
    }
    for (let i = 0; i < 5; i++) {
      const a = bays[i], b = bays[i + 1];
      if (i !== 2) K.pipe('pipe_run', [a.tb[0], yp, a.tb[1]], [b.ta[0], yp, b.ta[1]], 5);   // the header runs on from bay to bay, in two halves
      const dx = b.g[0] - a.g[0], dz = b.g[1] - a.g[1], L = Math.hypot(dx, dz), e = 0.5 / L;
      K.rail('guard_rail', a.g[0] + dx * e, a.g[1] + dz * e, b.g[0] - dx * e, b.g[1] - dz * e);   // a rail from regulator to regulator
    }
    for (const t of [bays[2].tb, bays[3].ta]) K.pipe('pipe_run', [t[0], yp, t[1]], [t[0], yp, Dp - 0.05], 5);   // each half of the header leaves through the far wall
    for (const b of [bays[0], bays[5]]) K.rail('guard_rail', b.g[0], b.g[1] - 0.5, b.g[0], zP);                  // the ring's two ends join the vault line
  },
});

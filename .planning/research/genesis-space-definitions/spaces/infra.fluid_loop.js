// Fluid Loop Station: two pump lines (coolant on the left, the water main on the right) on either side of one fenced lane.
// The way in is an open door at the near end; nothing is closed off (the rails are guards, not walls), so no door is shut.
SPACE('infra.fluid_loop', {
  name: 'Fluid Loop Station',
  purpose: 'The pump station for the two fluid loops of Genesis: coolant that carries heat from the compute halls out to the radiators, and the water main that feeds every wing. Keepers run one pump of each pair and hold the other ready. It moves fluid; it never decides who is connected, and it holds no keys or money.',
  users: 'Loop keeper Nous who watch and switch the pumps, fitters who swap a worn pump, and wing operators who come to the front to report a leak or ask about a connection.',
  needs: [
    { need: 'A wing operator reports a leak or asks about a connection', object: 'reception_desk', why: 'One counter at the near end takes the report, so a visitor never has to walk in among the pumps.' },
    { need: 'A Nous sees where it comes in, and that nothing in the station is closed off', object: 'door', why: 'One pressure door in the middle of the near end stands open; the rails only guard the pumps, so no door is shut.' },
    { need: 'Each fluid is pushed round its loop, and the flow never stops when one pump fails', object: 'life_support_unit', why: 'A pump is a round sealed casing with its motor on top. They stand in pairs, three pairs to a loop: one runs while the other waits ready.' },
    { need: 'Anyone can see at a glance which pump of a pair is running', object: 'light_ring', why: 'A ring of light in the deck round the running pump; the waiting pump stands dark.' },
    { need: 'Fluid comes in from the wings and goes back out to them', object: 'pipe_run', why: 'Two pipes run the whole length of each long wall, one in and one out, and a branch crosses overhead to every pump.' },
    { need: 'The fluid is cleaned and its pressure held steady before it goes back out', object: 'life_support_unit', why: 'A wall unit between the pump pairs filters the fluid and takes the gas out of it; on the right wall it is the station water treatment.' },
    { need: 'Nobody steps into a turning pump', object: 'guard_rail', why: 'Rails fence the middle lane from the near end to the far end; the gaps between pairs are the keepers\' way through.' },
    { need: 'The pumps keep turning through a dip in power', object: 'battery_bank', why: 'Battery units at the far end carry both loops until the power is back.' },
    { need: 'Pump speed and valves are set, and a pair changes over by itself', object: 'server_rack', why: 'The pump controllers live in racks at the far end, close to the keeper who tends them.' },
    { need: 'A keeper watches both loops and switches a pump', object: 'control_console', why: 'Two consoles at the far end, one for each loop, face back down the lane so the keeper sees every pump.' },
    { need: 'Everyone on the floor reads the pressure, flow and heat of each loop', object: 'display_sheet', why: 'Two large displays on the far wall, one for each loop, can be read from anywhere in the lane.' },
    { need: 'A worn pump is replaced in minutes', object: 'cargo_crate', why: 'A spare pump waits in its crate at the near end, with a smaller crate of seals and valves.' },
    { need: 'The lane and the place for spares stay clear', object: 'floor_marking', why: 'Lines on the deck show the edges of the lane, and a dashed outline shows where the spare crates stand.' },
  ],
  zones: [
    { name: 'Front band', where: 'the first 2.6 m of the room: the counter on the left, the spares on the right', holds: ['door', 'reception_desk', 'cargo_crate', 'floor_marking', 'guard_rail'] },
    { name: 'Fenced lane', where: 'the middle of the room, from the near end to the consoles', holds: ['guard_rail', 'floor_marking'] },
    { name: 'Coolant pump line', where: 'left of the lane, three pairs in a row', holds: ['life_support_unit', 'light_ring', 'pipe_run'] },
    { name: 'Water main pump line', where: 'right of the lane, three pairs in a row', holds: ['life_support_unit', 'light_ring', 'pipe_run'] },
    { name: 'Pipe galleries', where: 'high on both long walls, with the cleaning units below them between the pairs', holds: ['pipe_run', 'life_support_unit'] },
    { name: 'Control end', where: 'the last 4 m before the far wall', holds: ['control_console', 'display_sheet', 'battery_bank', 'server_rack'] },
  ],
  room: { theme: 'cupola', depth: 'long', width: 'medium', ceiling: 'vault', light: 'troughs', floor: 'lanes', floorTone: 'cream', palette: 'azure', eye: 2.6, lens: 0.4, frame: 'round', centre: 0.5 },
  draw(K) {
    const { hw, Dp } = K;
    const xp = hw * 0.46;                 // the centre line of each pump line
    const xr = xp - 1.2;                  // the rails that fence the middle lane
    const xw = hw - 0.3;                  // the pipe galleries on the long walls
    const yIn = K.yv - 0.7, yOut = K.yv - 0.25;   // the "in" pipe and the "out" pipe (both above head height)
    const bay = 3.2, z0 = 2.8, zEnd = Dp - 4.2, pitch = (zEnd - bay - z0) / 2;   // three pairs a side

    // Front band: the way in, open; the counter (left) and the spares (right).
    K.door('door', 0, 0, 2.0);
    K.counter('reception_desk', -hw * 0.6, 0.9, 1.9, { label: 'LOOP DESK' });
    K.rail('guard_rail', -hw + 0.4, z0 - 0.15, -xr, z0 - 0.15);                 // behind the counter: visitors stop here
    K.rail('guard_rail', xr, 0.7, xr, z0 - 0.15);                               // between the lane and the spares
    K.mark('floor_marking', [[xr + 0.4, 0.7], [hw - 0.8, 0.7], [hw - 0.8, 2.4], [xr + 0.4, 2.4]], { style: 'dash' });
    K.box('cargo_crate', xr + 0.7, xr + 1.9, 0, 1.2, 0.95, 2.15, { edge: true });   // the spare pump
    K.box('cargo_crate', hw - 2.0, hw - 1.1, 0, 0.75, 1.0, 1.9);                  // seals and valves
    K.sign('SPARE PUMP', xr + 1.3, 1.45, 0.95);

    // The lane's edges, painted from the front band to the consoles.
    for (const s of [-1, 1]) K.mark('floor_marking', [[s * (xr - 0.2), 0.7], [s * (xr - 0.2), zEnd + 0.9]], { style: 'line' });

    // Pipe galleries: one pipe in and one pipe out along each long wall, through the whole room.
    for (const s of [-1, 1]) {
      K.pipe('pipe_run', [s * xw, yIn, 0.7], [s * xw, yIn, Dp - 0.4], 9);
      K.pipe('pipe_run', [s * xw, yOut, 0.7], [s * xw, yOut, Dp - 0.4], 9);
    }

    // The two pump lines: coolant on the left (larger pumps), the water main on the right.
    for (const s of [-1, 1]) {
      const r = s < 0 ? 0.6 : 0.5;
      for (let i = 0; i < 3; i++) {
        const zb = z0 + i * pitch, za = zb + 0.75, zc = zb + 2.45, zm = zb + 1.6;
        K.rail('guard_rail', s * xr, zb - 0.15, s * xr, zb + bay + 0.15);
        K.sign((s < 0 ? 'COOLANT ' : 'WATER ') + (i + 1), s * xr, 1.3, zm);
        const duty = K.rnd('duty' + s + i) > 0.5 ? za : zc;
        K.floorRing('light_ring', s * xp, duty, r + 0.35);
        for (const zq of [za, zc]) {
          K.cyl('life_support_unit', s * xp, zq, r, 0, 0.9, { band: true });            // the casing
          K.cyl('life_support_unit', s * xp, zq, r * 0.6, 0.9, 1.65);                    // the motor
          const xd = s * (xp + r + 0.2);                                         // the "in" branch comes down on the wall side
          K.pipe('pipe_run', [s * xw, yIn, zq], [xd, yIn, zq]);
          K.pipe('pipe_run', [xd, yIn, zq], [xd, 0.45, zq]);
          K.pipe('pipe_run', [xd, 0.45, zq], [s * xp, 0.45, zq]);
        }
        K.pipe('pipe_run', [s * xp, 0.45, za], [s * xp, 0.45, zc], 6);           // the pair's shared "out" pipe
        K.pipe('pipe_run', [s * xp, 0.45, zm], [s * xp, yOut, zm], 6);           // rises between the two pumps
        K.pipe('pipe_run', [s * xp, yOut, zm], [s * xw, yOut, zm], 6);           // and crosses to the gallery
        if (i < 2) {                                                             // a cleaning unit in the gap after this pair
          const zu = zb + bay + (pitch - bay - 1.1) / 2;
          K.wallUnit('life_support_unit', s, zu, 1.1, { style: 'lsu' });
          K.pipe('pipe_run', [s * xw, yIn, zu + 0.55], [s * (hw - 1.0), yIn, zu + 0.55]);
          K.pipe('pipe_run', [s * (hw - 1.0), yIn, zu + 0.55], [s * (hw - 1.0), 2.2, zu + 0.55]);
        }
      }
    }

    // Control end: two consoles facing back down the lane, power and controllers on the walls, the loop displays behind.
    const zk = Dp - 3.0;
    K.desk('control_console', -1.0, zk, 1.7);
    K.desk('control_console', 1.0, zk, 1.7);
    for (const z of [Dp - 3.7, Dp - 2.3]) {
      K.wallUnit('battery_bank', -1, z, 1.2, { style: 'battery' });
      K.wallUnit('server_rack', 1, z, 1.2, { style: 'rack' });
    }
    K.backScreen('display_sheet', -(hw - 1.8), -hw * 0.36, 1.0, 3.0);            // the coolant loop
    K.backScreen('display_sheet', hw * 0.36, hw - 1.8, 1.0, 3.0);                // the water main
  },
});

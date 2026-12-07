// Power Hall: the plan is the path of the energy, read from the far wall back to the open door at the near end.
// four cores (heat) -> four trains of two turbine generators (electric power) -> one cross bus overhead ->
// feeders on the left wall (out to the Grid) and battery banks on the right wall (the reserve).
// The keeper sits where all of it is in view: feeders at the left hand, reserve at the right, the four trains ahead.
// The core bay is closed by its rail and a low shut door in the rail's one opening.
SPACE('hall.power-plant', {
  name: 'Power Hall',
  purpose: 'Makes the electricity of the Grid. Four power cores make heat, eight turbine generators turn the heat into electric power, switchgear feeders carry it to each area and can cut it off, and battery banks hold the reserve for when the cores stop. It belongs to the Polis: it sells nothing and is never for sale.',
  users: 'Keeper Nous of the Polis who run the hall, and Polis inspectors who come to read its state. Nobody else has work here.',
  needs: [
    { need: 'A Nous sees where it comes in, and that the core bay is closed', object: 'door', why: 'The way in stands open in the middle of the near end. A low shut door, as high as the rail, closes the rail\'s one opening into the core bay; only the keeper passes it, and the cores stay in view.' },
    { need: 'Heat is made, steadily, all the time', object: 'power_core', why: 'Four cores stand in a row at the far wall, as far from the near end as the hall allows; each one heads its own train.' },
    { need: 'Heat is turned into electric power', object: 'turbine_generator', why: 'Two turbine generators stand in line in front of each core. Eight turbines at 4 MW make 32 MW. The cores give 120 MW of heat, enough for 42 MW of electric power, so the turbines set what the hall can make.' },
    { need: 'Heat reaches every turbine, and power reaches the feeders and the reserve', object: 'pipe_run', why: 'Overhead, clear of the walkways: a heat pipe from each core drops behind its two turbines, and a cable tray from each generator joins one cross bus that runs to both side walls.' },
    { need: 'Power is sent to each area of the Grid, and any one area can be cut off', object: 'switchgear', why: 'One feeder cubicle for each area, in one line on the left wall, so a feeder is found and opened without a search.' },
    { need: 'The Grid carries on when the cores or the turbines stop', object: 'battery_bank', why: 'Tall battery banks in one line on the right wall, tied to the same cross bus as the feeders, so the reserve takes over with no gap.' },
    { need: 'One keeper watches the whole hall and can stop a core or open a feeder from one place', object: 'control_console', why: 'One console in the middle of the front floor that faces the far wall: feeders to the left, reserve to the right, all four trains straight ahead.' },
    { need: 'The keeper stays at the post through a long watch, and an inspector can sit alongside', object: 'seat', why: 'Two seats on the near side of the console, so both look the same way as the console does.' },
    { need: 'The state of the hall is read at a glance: what each train makes and how full the reserve is', object: 'display_sheet', why: 'A glass monitor at the head of each train shows that train\'s output; one board over the core bay door shows the total, the load and the reserve.' },
    { need: 'Nobody walks up to a hot core by mistake', object: 'guard_rail', why: 'A rail across the whole hall, with one shut door in it, closes the core bay off from the turbine floor.' },
    { need: 'Everyone sees how close to a core is too close', object: 'light_ring', why: 'A ring of light in the deck round each core marks the distance to keep while it runs.' },
    { need: 'Walkers know the way, and where not to stand', object: 'floor_marking', why: 'Paint on the deck shows the entry lane, the keeper\'s post, the three aisles between the trains, and a stand-off strip in front of the live feeders and the battery banks.' },
  ],
  zones: [
    { name: 'Keeper\'s post', where: 'the middle of the front floor, from the way in at the near end to 6 m in', holds: ['door', 'control_console', 'seat', 'floor_marking'] },
    { name: 'Feeder wall', where: 'the left wall of the front third', holds: ['switchgear', 'pipe_run', 'floor_marking'] },
    { name: 'Reserve wall', where: 'the right wall of the front third', holds: ['battery_bank', 'pipe_run', 'floor_marking'] },
    { name: 'Turbine floor', where: 'the middle of the hall: four trains side by side, two turbines in each, three aisles between them', holds: ['turbine_generator', 'pipe_run', 'display_sheet', 'floor_marking'] },
    { name: 'Core bay', where: 'the last 4.5 m before the far wall, behind the rail and its shut door', holds: ['power_core', 'light_ring', 'guard_rail', 'door', 'display_sheet'] },
  ],
  room: { theme: 'pewter', depth: 'long', width: 'wide', ceiling: 'coffer', light: 'troughs', floor: 'lanes', floorTone: 'walnut', palette: 'deepblue', eye: 2.6, lens: 0.4, frame: 'octa', centre: 0.5 },
  draw(K) {
    const { hw, Dp, yv } = K;
    const lanes = [-0.75, -0.25, 0.25, 0.75].map(f => f * hw);   // the four trains, left to right
    const zL0 = 1.0, zL1 = 6.5;        // the two wall line-ups (feeders, reserve) run from zL0 to zL1
    const zX = 6.95;                   // the cross bus overhead
    const zE = 7.4;                    // the head of every train
    const zR = Dp - 4.5;               // the rail that closes the core bay
    const zc = Dp - 2.3;               // the row of cores
    const L = 2.4, g = (zR - zE - 2 * L) / 2;   // a turbine set is 2.4 m long; g is the cross walk behind each (1.15 to 1.65 m)
    const yC = yv - 0.4, yH = yv - 0.75, yB = yv - 0.2;   // core top, heat pipe level, cable tray level (all overhead)
    const xw = hw - 1.25;              // the centre line of a wall line-up

    K.door('door', 0, 0, 2.2);         // the way in, open

    // 1. Entry lane and the keeper's post: the console faces the far wall, the seats are on its near side.
    K.mark('floor_marking', [[-0.6, 0.7], [0.6, 0.7], [0.6, 3.3], [-0.6, 3.3]], { style: 'line' });
    K.mark('floor_marking', [[-1.9, 3.3], [1.9, 3.3], [1.9, 5.8], [-1.9, 5.8]], { style: 'fill' });
    K.seat('seat', -0.65, 3.95);
    K.seat('seat', 0.65, 3.95);
    K.desk('control_console', 0, 4.6, 2.8);

    // 2. Feeder wall (left): one cubicle for each area. Reserve wall (right): the battery banks.
    for (let z = zL0; z + 0.7 <= zL1 + 0.01; z += 0.8) K.wallUnit('switchgear', -1, z, 0.7, { style: 'switch', tall: true });
    for (let z = zL0; z + 1.25 <= zL1 + 0.01; z += 1.4) K.wallUnit('battery_bank', 1, z, 1.25, { style: 'battery', tall: true });
    for (const s of [-1, 1]) {
      K.mark('floor_marking', [[s * (hw - 3.0), zL0 - 0.1], [s * (hw - 1.9), zL0 - 0.1], [s * (hw - 1.9), zL1 + 0.1], [s * (hw - 3.0), zL1 + 0.1]], { style: 'dash' });   // stand-off strip
      K.pipe('pipe_run', [s * xw, yB, zL0], [s * xw, yB, zX], 5);                                                    // the tray along the top of the line-up
    }
    K.sign('FEEDERS', -xw, 2.6, zL0 - 0.02);
    K.sign('RESERVE', xw, 2.6, zL0 - 0.02);
    K.pipe('pipe_run', [-xw, yB, zX], [xw, yB, zX], 6);                                                              // the cross bus: every train feeds it, both walls hang from it

    // 3. Painted aisles between the trains: the centre aisle leads from the keeper's post to the core bay door.
    K.mark('floor_marking', [[-0.6, 5.8], [0.6, 5.8], [0.6, zR], [-0.6, zR]], { style: 'line' });
    for (const s of [-1, 1]) K.mark('floor_marking', [[s * (hw * 0.5 - 0.45), zE - 0.3], [s * (hw * 0.5 + 0.45), zE - 0.3], [s * (hw * 0.5 + 0.45), zR - 0.4], [s * (hw * 0.5 - 0.45), zR - 0.4]], { style: 'line' });

    // 4. Four trains. Each: a core at the far wall, its heat pipe overhead, two turbine sets in line, a cable tray back to the cross bus.
    lanes.forEach((xl, i) => {
      const sg = xl < 0 ? -1 : 1, xh = xl + sg * 0.4, xb = xl - sg * 0.4;   // heat pipe on the wall side of the train, cable tray on the aisle side
      K.floorRing('light_ring', xl, zc, 1.3);
      K.cyl('power_core', xl, zc, 0.85, 0, yC, { color: '#b8683a', band: 'rgba(255,170,96,.95)' });
      K.pipe('pipe_run', [xh, yH, zc - 0.75], [xh, yH, zE + L + 0.06], 7);                                           // heat: out of the core, over both turbines
      for (let k = 0; k < 2; k++) {
        const z0 = zE + k * (L + g);
        K.platform('turbine_generator', xl - 0.9, xl + 0.9, z0, z0 + L, 0.15);                                       // the set's skid
        K.box('turbine_generator', xl - 0.75, xl + 0.75, 0.15, 1.55, z0 + 1.25, z0 + 2.3, { color: '#b9c0c8', edge: true });   // the turbine casing, at the core end
        K.cyl('turbine_generator', xl, z0 + 0.65, 0.55, 0.15, 1.8, { color: '#d6dbe2', band: true });               // the generator, at the near end
        K.pipe('pipe_run', [xh, yH, z0 + L + 0.06], [xh, 1.0, z0 + L + 0.06], 5);                                    // heat drops into the back of the casing
        K.pipe('pipe_run', [xb, 1.8, z0 + 0.64], [xb, yB, z0 + 0.64], 3);                                            // power rises from the generator
      }
      K.pipe('pipe_run', [xb, yB, zE + L + g + 0.64], [xb, yB, zX], 4);                                              // the train's cable tray, back to the cross bus
      K.screen('display_sheet', xl - 0.55, xl + 0.55, 0.95, 1.7, zE - 0.06);                                         // what this train makes now
      K.sign('TRAIN ' + (i + 1), xl, 1.95, zE - 0.08);
    });

    // 5. Core bay: a rail across the hall, one low shut door in the middle (as high as the rail, so the cores stay in
    //    view from the console), the hall's board above the door.
    for (const s of [-1, 1]) K.rail('guard_rail', s * 1.05, zR, s * (hw - 0.3), zR);
    K.door('door', 0, zR, 2.1, 1.1, { closed: true });
    K.screen('display_sheet', -1.5, 1.5, 2.7, 3.2, zR);
    K.sign('CORE BAY', 0, 2.45, zR - 0.14);
  },
});

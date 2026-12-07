// Air Works (id infra.air_plant): the plan is the air's own path.
// Stale air comes in through the far wall on the left -> the left fan pushes it along the left header -> every unit
// cleans a share of it -> cross ducts carry it over the hall -> the right header gathers the fresh air -> oxygen is
// added from the tanks in the middle -> the right fan sends it out through the far wall to the wings.
// The way in is an open pressure door at the near end; the keeper sits there and looks down the whole loop to the
// wing board on the far wall. Nothing in the hall is closed off, so it has no shut door.
SPACE('infra.air_plant', {
  name: 'Air Works',
  purpose: 'The works that make the air for every wing of the station. Stale air is pulled back from the wings, cleaned in the units, given fresh oxygen and sent out again. One keeper watches every wing\'s air and more units are added as homes fill. It serves all wings alike and never cuts one wing\'s air off.',
  users: 'One keeper Nous who runs the works, the operator\'s fitters who bring in a new unit when homes fill, and visitors (a wing\'s steward, a Polis inspector, a person on a tour) who are met at the desk at the near end.',
  needs: [
    { need: 'A visitor says what it came for at the near end and goes no further alone', object: 'reception_desk', why: 'One desk at the near end: the machines behind it are not a place to wander in.' },
    { need: 'A Nous sees where it comes in, and that the whole hall is one open space', object: 'door', why: 'One pressure door at the near end, in the middle of the end wall, stands open; nothing inside is closed off, so there is no shut door.' },
    { need: 'The keeper sets how much air each wing gets and starts or stops a unit', object: 'control_console', why: 'One console at the near end that faces down the hall, so both unit rows and the wing board are in the keeper\'s view.' },
    { need: 'The keeper stays at the desk and at the console through a long watch', object: 'seat', why: 'One seat behind the desk and one at the console.' },
    { need: 'Anyone sees at once whether every wing has good air', object: 'display_sheet', why: 'A wide board on the far wall shows the air of each wing, never who lives there; a small glass monitor at the tanks shows how full they are.' },
    { need: 'Stale air is cleaned: what was breathed out is taken away, and the air is dried and cooled', object: 'life_support_unit', why: 'Seven units stand in two rows on the long walls. Each one does the whole job for a share of the air, so one unit can stop and the others carry on.' },
    { need: 'Air is moved: pulled back from the wings and pushed out to them again', object: 'fan_housing', why: 'Two big fan drums at the far wall, where the ducts to the wings pass through: the left one draws stale air in, the right one sends fresh air out.' },
    { need: 'Air gets from the fans to every unit and back', object: 'pipe_run', why: 'A stale header runs above the left row and a fresh header above the right row; a cross duct joins each unit to the header on the other side, and a thin line brings oxygen up from the tanks.' },
    { need: 'Oxygen is held ready to be added to the cleaned air', object: 'life_support_unit', why: 'A new part: a squat pressure tank that holds oxygen. Four of them stand together in the middle of the hall, the same short pipe run from either row.' },
    { need: 'The fans keep turning when the station\'s power drops', object: 'battery_bank', why: 'A battery bank on the left wall holds enough charge to keep the air moving until power comes back.' },
    { need: 'Valves and fans are run the same way every hour, and the air record is kept', object: 'server_rack', why: 'A rack of controllers on the right wall, two steps from the console that commands them.' },
    { need: 'Nobody walks into a turning fan or knocks a tank valve', object: 'guard_rail', why: 'A rail fences each fan drum and the oxygen tanks; each fence has one gap as its opening.' },
    { need: 'A new unit can be wheeled in and set down as homes fill', object: 'floor_marking', why: 'Paint on the deck keeps a lane clear down the middle and draws the outline of each free bay, under a duct stub that is already waiting.' },
  ],
  zones: [
    { name: 'Air desk', where: 'the first 2.5 m of the room: the desk on the left, the keeper\'s console on the right', holds: ['door', 'reception_desk', 'control_console', 'seat'] },
    { name: 'Power and control', where: 'the first place on each long wall, before the units', holds: ['battery_bank', 'server_rack'] },
    { name: 'Unit rows', where: 'both long walls, five bays a side: seven bays hold a unit and three are free', holds: ['life_support_unit', 'floor_marking'] },
    { name: 'Duct headers', where: 'overhead: one header above each row and the cross ducts between them', holds: ['pipe_run'] },
    { name: 'Oxygen tanks', where: 'the middle of the hall, a little past half way, inside a fence', holds: ['life_support_unit', 'guard_rail', 'display_sheet', 'pipe_run'] },
    { name: 'Fan end', where: 'the last 4 m: a fenced fan drum in each far corner and the wing board between them', holds: ['fan_housing', 'guard_rail', 'pipe_run', 'display_sheet'] },
    { name: 'Service lane', where: 'down the middle from the near end to the far wall, round the tanks', holds: ['floor_marking'] },
  ],
  room: { theme: 'pewter', depth: 'long', width: 'medium', ceiling: 'barrel', light: 'troughs', floor: 'lanes', floorTone: 'cream', palette: 'azure', eye: 1.5, lens: 0.47, frame: 'round', centre: 0.6 },
  draw(K) {
    const { hw, Dp } = K;
    const xh = hw - 0.85;            // a header runs here, above the back of its unit row
    const xr = hw - 1.3;             // a cross duct leaves a unit's top here, clear of the header
    const yt = 2.6, yh = 3.0, yc = 3.3; // a unit's top, the headers, the cross ducts (which pass over the headers)

    // 1. Air desk: the open way in; visitors are met on the left; the keeper's console on the right looks down the hall.
    K.door('door', 0, 0, 2.0);
    K.counter('reception_desk', -(hw - 3.0), 1.0, 1.8, { label: 'AIR DESK' });
    K.seat('seat', -(hw - 3.0), 2.2);
    K.desk('control_console', hw - 3.0, 1.6, 1.8);
    K.seat('seat', hw - 3.0, 1.05);

    // 2. Power and control: the first place on each wall.
    K.wallUnit('battery_bank', -1, 3.0, 1.8, { style: 'battery' });
    K.wallUnit('server_rack', 1, 3.0, 1.8, { style: 'rack' });

    // 3. Unit rows and their ducts. Left bays 1-4 and right bays 1-3 hold a unit; the other three are free.
    const zA = 5.3, zB = Dp - 4.6, p = (zB - zA) / 5, len = p - 0.45;
    const zFan = Dp - 2.3;
    for (const s of [-1, 1]) K.pipe('pipe_run', [s * xh, yh, zA - 0.2], [s * xh, yh, zFan], 8);   // stale header (left), fresh header (right)
    let n = 0;
    for (const s of [-1, 1]) for (let i = 0; i < 5; i++) {
      const z0 = zA + i * p, zc = z0 + len / 2;
      if (i < (s < 0 ? 4 : 3)) {
        n++;
        const zo = zc + s * 0.3, zx = zc - s * 0.3;
        K.wallUnit('life_support_unit', s, z0, len, { style: 'lsu' });
        K.sign('UNIT ' + n, s * (hw - 1.55), 2.35, zc);
        K.pipe('pipe_run', [s * xh, yt, zo], [s * xh, yh, zo], 6);           // up to the header above its own row
        K.pipe('pipe_run', [s * xr, yt, zx], [s * xr, yc, zx], 5);           // up to its cross duct
        K.pipe('pipe_run', [s * xr, yc, zx], [-s * xh, yc, zx], 5);          // over the hall
        K.pipe('pipe_run', [-s * xh, yc, zx], [-s * xh, yh, zx], 5);         // down into the header on the other side
      } else {
        K.mark('floor_marking', [[s * (hw - 1.5), z0], [s * (hw - 0.6), z0], [s * (hw - 0.6), z0 + len], [s * (hw - 1.5), z0 + len]], { style: 'dash' });
        K.sign('FREE BAY', s * (hw - 1.05), 1.3, zc);
        K.pipe('pipe_run', [s * xh, yh, zc], [s * xh, yh - 0.3, zc], 6);     // a capped stub, waiting for the next unit
      }
    }

    // 4. Oxygen tanks: four squat tanks inside a fence in the middle; a thin line lifts oxygen into the fresh header.
    const zo = K.fz, f = 1.7;
    for (const [tx, tz] of [[-0.7, 0.7], [0.7, 0.7], [-0.7, -0.7], [0.7, -0.7]]) {
      K.tank('life_support_unit', tx, zo + tz, 0.6, 1.6);
      K.pipe('pipe_run', [tx, 1.6, zo + tz], [0, 1.6, zo], 3);
    }
    K.pipe('pipe_run', [0, 0, zo], [0, yc, zo], 3);                           // the riser stands on the deck between the four tanks
    K.pipe('pipe_run', [0, yc, zo], [xh, yc, zo], 3);
    K.pipe('pipe_run', [xh, yc, zo], [xh, yh, zo], 3);
    K.rail('guard_rail', -f, zo - f, f, zo - f);
    K.rail('guard_rail', -f, zo + f, f, zo + f);
    K.rail('guard_rail', -f, zo - f, -f, zo + f);
    K.rail('guard_rail', f, zo - f + 1.1, f, zo + f);                         // the first 1.1 m on the right is the gate
    K.screen('display_sheet', -0.55, 0.55, 1.15, 1.8, zo - f);                // how full the tanks are
    K.sign('OXYGEN', 0, 2.0, zo - f);

    // 5. Fan end: a fenced drum in each far corner; each has a duct to its header and a trunk through the far wall.
    for (const s of [-1, 1]) {
      const xf = s * (hw - 1.6);
      K.cyl('fan_housing', xf, zFan, 0.95, 0, 2.2, { band: true });
      K.pipe('pipe_run', [s * xh, yh, zFan], [s * xh, 2.2, zFan], 8);          // header to drum
      K.pipe('pipe_run', [s * (hw - 2.1), 2.2, zFan], [s * (hw - 2.1), yh, zFan], 10);
      K.pipe('pipe_run', [s * (hw - 2.1), yh, zFan], [s * (hw - 2.1), yh, Dp - 0.05], 10); // trunk to the wings
      K.rail('guard_rail', s * (hw - 3.0), Dp - 3.75, s * (hw - 0.3), Dp - 3.75);
      K.rail('guard_rail', s * (hw - 3.0), Dp - 2.55, s * (hw - 3.0), Dp - 0.4);          // the 1.2 m before it is the gate
      K.sign(s < 0 ? 'STALE IN' : 'FRESH OUT', xf, 1.35, Dp - 3.75);
    }
    K.backScreen('display_sheet', -hw * 0.52, hw * 0.52, 0.9, 3.2);           // the wing board: the air of each wing
    K.sign('WING AIR', 0, 3.45, Dp - 0.14);

    // 6. Service lane: clear deck from the door to the tanks, and on from the tanks to the far wall.
    K.mark('floor_marking', [[-1.5, 0.7], [1.5, 0.7], [1.5, zo - f - 0.5], [-1.5, zo - f - 0.5]], { style: 'line' });
    K.mark('floor_marking', [[-1.5, zo + f + 0.5], [1.5, zo + f + 0.5], [1.5, Dp - 1.0], [-1.5, Dp - 1.0]], { style: 'line' });
  },
});

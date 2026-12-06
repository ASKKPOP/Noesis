// Quality and Finish: the room is one loop. A part is handed in on the right, rides the test belt away from the open door
// (measure, load, vacuum), hangs on a track through the coating booth across the far wall, and rides the finish belt back
// on the left (coat check, certificate mark) to the release counter. The certifier's desk and the held cage stand in the
// middle of the loop, between the two lines, where both can be reached and everyone can see the decision. Shut doors close
// the booth and the held cage.
SPACE('mfg.quality_finish', {
  name: 'Quality and Finish',
  purpose: 'The station\'s test and finish shop for made parts. A maker hands in a part; it is measured, load-tested and vacuum-tested, coated in a closed booth, checked again and given a certificate number, or held with the reason. It tests, coats and certifies only: it never makes or sells parts and never holds a maker\'s keys or money.',
  users: 'A clerk Nous at each counter and a certifier Nous at the middle desk who reads every result; the Nous and Groups (and their human owners) who bring parts made in the station\'s shops. Visitors stay in the front hall and the two aisles; nobody walks into the booth while it sprays.',
  needs: [
    { need: 'A maker hands in a part, and later takes it back with its certificate number', object: 'reception_desk', why: 'Two counters at the near end: intake on the right where the test line starts, release on the left where the finish line ends. Neither holds money; the maker pays from its own wallet.' },
    { need: 'A Nous sees where it comes in, and that the coating booth and the held cage are closed', object: 'door', why: 'A pressure door at the near end, between the two counters, stands open. A shut door in the middle of the booth\'s glass front keeps everyone out while it sprays, and a shut door in the front of the held cage, facing the certifier, keeps held parts in.' },
    { need: 'Parts wait in order: brought-in parts before testing, passed parts before release, held parts until their owner hears why', object: 'storage_rack', why: 'An in rack beside intake, two passed racks beside release, and two racks inside the held cage.' },
    { need: 'A part moves one way round the room and is never carried across a walkway', object: 'conveyor', why: 'One belt runs away from the near end on the right (tests) and a second belt runs back on the left (finish), so the room is one loop.' },
    { need: 'A part is checked for size, for strength, for holding in vacuum, and its coat is checked', object: 'test_rig', why: 'On the test belt: a measuring arch, a load frame that presses the part, and a vacuum chamber that proves it holds in space. On the finish belt: a lit arch where the coat is looked over.' },
    { need: 'A part is lifted on and off the belts and turned under the tools', object: 'robot_arm', why: 'Arms load the test belt, move a part into the vacuum chamber, spray in the booth, turn a part under the coat-check lamp and sort passed parts onto the racks.' },
    { need: 'Every face of a part takes the same even coat', object: 'hanger_line', why: 'An overhead track (a new kind) with a hook for each part: the part hangs free and is carried across the booth past the spray arms, then set down on the finish belt.' },
    { need: 'The coat is made and sprayed, and a passed part is marked with its certificate number', object: 'fabricator', why: 'Two coating units in the back corners of the booth feed the spray arms by hoses laid on the deck; a marking head over the finish belt writes the number onto the part.' },
    { need: 'Coating mist is drawn out before it settles anywhere', object: 'fan_housing', why: 'A fan unit in each side wall of the booth and a hood over the hanger track pull the mist out through ducts.' },
    { need: 'The mist stays in the booth, and a held part cannot be taken out of its cage', object: 'partition', why: 'Glass walls close the booth front (with one gap for each line and a shut door in the middle) and all four sides of the held cage (with a shut door in its front), so both stay in plain view.' },
    { need: 'A failed part is lifted out of either line into the held cage without crossing a walkway', object: 'gantry_crane', why: 'Rails high on both side walls carry a bridge with a hoist across the room, over both belts and the open top of the cage.' },
    { need: 'One certifier reads all the results of a part and decides: passed or held', object: 'control_console', why: 'One desk in the middle of the loop, between the two lines and facing the visitors, so the decision is made in the open.' },
    { need: 'Everyone reads each result and the certificate, but never whose part it is', object: 'display_sheet', why: 'A monitor at each test, a camera monitor at the coat check, and a large monitor behind the certifier that shows the part number, its results and the decision.' },
  ],
  zones: [
    { name: 'Front hall', where: 'the first 3.5 m of the room: intake counter and in rack on the right, release counter and passed racks on the left', holds: ['door', 'reception_desk', 'storage_rack', 'robot_arm'] },
    { name: 'Test line', where: 'the right side, from the near end to the booth: measuring arch, load frame, vacuum chamber', holds: ['conveyor', 'test_rig', 'robot_arm', 'display_sheet'] },
    { name: 'Coating booth', where: 'the last 4 m, across the whole far wall, behind glass', holds: ['partition', 'door', 'hanger_line', 'robot_arm', 'fabricator', 'fan_housing'] },
    { name: 'Finish line', where: 'the left side, from the booth back to the near end: coat-check arch, marking head, sorting arm', holds: ['conveyor', 'test_rig', 'fabricator', 'robot_arm', 'display_sheet'] },
    { name: 'Decision island', where: 'the middle of the loop: the certifier\'s desk and monitor in front, the held cage under the crane behind', holds: ['control_console', 'display_sheet', 'partition', 'door', 'storage_rack', 'gantry_crane'] },
  ],
  room: { theme: 'lab', depth: 'long', width: 'wide', ceiling: 'coffer', light: 'troughs', floor: 'lanes', floorTone: 'cream', palette: 'azure', eye: 2.6, lens: 0.4, frame: 'round', centre: 0.3 },
  draw(K) {
    const { hw, Dp, fz } = K, RAW = '#b9c0c8', COAT = '#6f86a3';
    const xr = hw * 0.55, bw = 0.5;            // each belt's centre line and half width; the island is |x| < 1.6
    const zB = Dp - 4.2, zE = zB - 0.4;        // the booth's glass front; both belts end just before it
    const zH0 = fz + 3.0, zH1 = Dp - 5.4;      // the held cage, behind the certifier's desk

    // ---- 1. Front hall: the way in (open), intake (right) where the test line starts, release (left) where the finish line ends ----
    K.door('door', 0, 0, 2.0);
    K.counter('reception_desk', hw * 0.42, 0.9, 2.0, { label: 'INTAKE' });
    K.counter('reception_desk', -hw * 0.42, 0.9, 2.0, { label: 'RELEASE' });
    K.wallUnit('storage_rack', 1, 0.7, 2.2, { style: 'crate' });                    // parts handed in, waiting for the line
    K.sign('IN', hw - 1.05, 1.4, 0.7);
    K.wallUnit('storage_rack', -1, 0.7, 2.2, { style: 'stack', tall: true });      // passed parts, waiting for their maker
    K.wallUnit('storage_rack', -1, 4.2, 2.0, { style: 'stack', tall: true });
    K.sign('PASSED', -(hw - 1.05), 2.95, 0.7);
    K.arm('robot_arm', xr + 1.4, 3.55, 1);                                          // lifts a handed-in part onto the test belt
    K.arm('robot_arm', -(xr + 1.4), 3.55, -1);                                      // takes a marked part off the finish belt onto a passed rack

    // ---- 2. Test line (right): the belt runs away from the door through three tests ----
    K.conveyor('conveyor', xr - bw, xr + bw, 3.0, zE);
    const z1 = 5.0;                                                                 // measuring arch: a light frame with a scan head
    for (const s of [-1, 1]) K.box('test_rig', xr + s * 0.62 - 0.06, xr + s * 0.62 + 0.06, 0, 2.0, z1, z1 + 0.25, { detail: false });
    K.box('test_rig', xr - 0.68, xr + 0.68, 2.0, 2.2, z1, z1 + 0.25, { edge: true, detail: false });
    K.box('test_rig', xr - 0.2, xr + 0.2, 1.6, 2.0, z1 + 0.05, z1 + 0.2, { detail: false });
    K.screen('display_sheet', xr - 0.6, xr + 0.6, 2.3, 2.85, z1);                   // its size reading, by part number
    K.sign('MEASURE', xr, 3.1, z1);
    const z2 = (z1 + zE) / 2 - 1.0;                                                 // load frame: heavy posts, a crosshead and a ram over the belt
    for (const s of [-1, 1]) K.box('test_rig', xr + s * 0.7 - 0.1, xr + s * 0.7 + 0.1, 0, 2.4, z2, z2 + 0.5, { detail: false });
    K.box('test_rig', xr - 0.8, xr + 0.8, 2.4, 2.75, z2, z2 + 0.5, { edge: true, detail: false });
    K.cyl('test_rig', xr, z2 + 0.25, 0.16, 1.35, 2.4, { band: true });
    K.box('test_rig', xr - 0.35, xr + 0.35, 1.2, 1.35, z2 + 0.05, z2 + 0.45, { detail: false });
    K.sideScreen('display_sheet', 1, z2 - 0.6, z2 + 1.1, 1.0, 2.5);                  // the load curve of the part under the ram
    K.sign('LOAD TEST', xr, 3.0, z2);
    const zV = zE - 1.6;                                                            // vacuum chamber beside the belt, fed by an arm
    K.arm('robot_arm', hw - 1.6, zV - 1.6, 1);
    K.tank('test_rig', hw - 1.5, zV, 0.75, 2.2);
    K.screen('display_sheet', hw - 2.2, hw - 0.8, 2.3, 2.85, zV - 0.76);            // pressure held, or leak found
    K.sign('VACUUM', hw - 1.5, 3.1, zV - 0.8);

    // ---- 3. Coating booth (far end): glass front, parts hang on a track past two spray arms; mist pulled out ----
    K.glass('partition', -(hw - 0.15), zB, -(xr + 0.75), zB, 2.6);                  // a gap at each belt line for the track
    K.glass('partition', -(xr - 0.75), zB, -0.9, zB, 2.6);
    K.door('door', 0, zB, 1.8, 2.6, { closed: true });                              // the booth's way in, shut while it sprays
    K.glass('partition', 0.9, zB, xr - 0.75, zB, 2.6);
    K.glass('partition', xr + 0.75, zB, hw - 0.15, zB, 2.6);
    K.sign('COATING', 0, 2.85, zB);
    const zc = zB + 1.9, yt = 3.2;                                                  // the track's cross run, high in the booth
    K.pipe('hanger_line', [xr, yt, zE - 0.6], [xr, yt, zc], 5);
    K.pipe('hanger_line', [xr, yt, zc], [-xr, yt, zc], 5);
    K.pipe('hanger_line', [-xr, yt, zc], [-xr, yt, zE - 0.6], 5);
    for (const s of [-1, 1]) for (const z of [zE - 0.6, zc]) K.pipe('hanger_line', [s * xr, 4.45, z], [s * xr, yt, z], 3);
    for (let x = -xr + 0.7, i = 0; x < xr - 0.6; x += 0.75, i++) {                  // a hook for each part; left of the arms the coat is on
      K.pipe('hanger_line', [x, yt, zc], [x, 2.5, zc], 2);
      K.box('hanger_line', x - 0.22, x + 0.22, 1.75, 2.5, zc - 0.18, zc + 0.18, { color: x < 0 ? COAT : RAW, detail: false });
    }
    K.arm('robot_arm', -2.0, zB + 1.0, -1);                                         // two spray arms in front of the hanging parts
    K.arm('robot_arm', 2.0, zB + 1.0, 1);
    for (const s of [-1, 1]) {
      K.box('fabricator', s > 0 ? hw - 2.4 : -(hw - 0.6), s > 0 ? hw - 0.6 : -(hw - 2.4), 0, 2.2, Dp - 1.3, Dp - 0.4, { edge: true });   // coating unit
      K.pipe('fabricator', [s * (hw - 1.5), 0.05, Dp - 1.3], [s * 2.0, 0.05, zB + 1.0], 3);                                          // its hose, on the deck
      K.wallUnit('fan_housing', s, zB + 0.4, 2.2, { style: 'turbine' });                                                              // side-wall extraction
      K.pipe('fan_housing', [s * 1.2, 3.8, zc], [s * 1.2, 4.45, zc], 8);                                                              // duct from the hood
    }
    K.box('fan_housing', -(xr - 0.4), xr - 0.4, 3.55, 3.8, zc - 0.6, zc + 0.6, { edge: true, detail: false });                       // hood over the track

    // ---- 4. Finish line (left): the belt runs back to the door through the coat check and the marking head ----
    K.conveyor('conveyor', -xr - bw, -xr + bw, 3.0, zE);
    const zC = zE - 3.4;                                                            // coat-check arch: four posts and an even lamp
    for (const s of [-1, 1]) for (const z of [zC, zC + 0.75]) K.box('test_rig', -xr + s * 0.62 - 0.06, -xr + s * 0.62 + 0.06, 0, 2.3, z, z + 0.15, { detail: false });
    K.box('test_rig', -xr - 0.68, -xr + 0.68, 2.3, 2.5, zC, zC + 0.9, { edge: true, detail: false });
    K.box('test_rig', -xr - 0.5, -xr + 0.5, 2.15, 2.3, zC + 0.1, zC + 0.8, { edge: true, detail: false });
    K.arm('robot_arm', -(xr + 1.4), zC + 0.45, -1);                                 // turns the part under the lamp
    K.sideScreen('display_sheet', -1, zC - 0.4, zC + 1.3, 1.0, 2.6);                // the camera's close view of the coat
    K.sign('COAT CHECK', -xr, 2.75, zC);
    const zM = fz + 1.0;                                                            // marking head: writes the certificate number on a passed part
    for (const s of [-1, 1]) K.box('fabricator', -xr + s * 0.56 - 0.05, -xr + s * 0.56 + 0.05, 0, 1.6, zM, zM + 0.2, { detail: false });
    K.box('fabricator', -xr - 0.61, -xr + 0.61, 1.6, 1.75, zM, zM + 0.2, { edge: true, detail: false });
    K.box('fabricator', -xr - 0.15, -xr + 0.15, 1.2, 1.6, zM, zM + 0.2, { detail: false });
    K.sign('MARK', -xr, 2.0, zM);

    // ---- 5. Decision island: the certifier in front, the held cage behind, under the crane ----
    K.desk('control_console', 0, fz, 2.4);
    K.screen('display_sheet', -1.4, 1.4, 1.3, 2.7, fz + 1.6);                       // part number, its results, passed or held
    K.sign('CERTIFY', 0, 2.95, fz + 1.6);
    K.glass('partition', -1.6, zH0, -0.9, zH0, 2.4);
    K.door('door', 0, zH0, 1.8, 2.6, { closed: true });                             // the cage's front, shut: a held part stays in
    K.glass('partition', 0.9, zH0, 1.6, zH0, 2.4);
    K.glass('partition', -1.6, zH1, 1.6, zH1, 2.4);
    for (const s of [-1, 1]) K.glass('partition', s * 1.6, zH0, s * 1.6, zH1, 2.4);
    K.rack('storage_rack', -1.3, 1.3, zH0 + 0.7, 1.6, { depth: 0.7 });
    K.rack('storage_rack', -1.3, 1.3, zH1 - 1.4, 1.6, { depth: 0.7 });
    K.sign('HELD', 0, 2.65, zH0);
    const zb = (zH0 + 0.7 + 0.7 + zH1 - 1.4) / 2;                                   // the bridge, parked over the gap between the cage racks
    for (const s of [-1, 1]) K.pipe('gantry_crane', [s * (hw - 0.3), 3.4, zH0 - 0.6], [s * (hw - 0.3), 3.4, zE], 6);
    K.pipe('gantry_crane', [-(hw - 0.3), 3.4, zb], [hw - 0.3, 3.4, zb], 9);
    K.box('gantry_crane', -0.3, 0.3, 3.05, 3.35, zb - 0.25, zb + 0.25, { edge: true, detail: false });
    K.pipe('gantry_crane', [0, 3.05, zb], [0, 2.7, zb], 2);
    K.box('gantry_crane', -0.15, 0.15, 2.55, 2.7, zb - 0.15, zb + 0.15, { detail: false });
  },
});

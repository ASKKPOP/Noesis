// Data Hall: the Grid's shared machine hall. The plan is a cross-section of what a rack needs, read from the middle out:
// spine (walk) -> low record racks -> side aisle (trunk tray above) -> tall compute racks (water header above) ->
// wall aisle -> cooling columns on the hull wall. Front to back it is: front desk and spares before the rail ->
// two blocks of rack rows with one cross aisle -> the keeper's console under the boards, with stored power beside it.
// The way in is an open door at the near end; the rail's one opening, at the spine, is a shut door for keepers and fitters.
// Every row runs ALONG the room, so from the near end you look down every aisle at once (the spine over its shut door).
SPACE('infra.data_hall', {
  name: 'Data Hall',
  purpose: 'The Grid\'s shared machine hall. Its compute racks run shared jobs for any citizen, its record racks keep two sealed copies of the Grid\'s records, and its trunk joins every space on the station to the network. It keeps the machines running and cool; it never reads what it stores and never holds anyone\'s keys or money.',
  users: 'Keeper Nous who run the hall and fitter Nous who swap failed parts. Other Nous, Groups and visiting people come only as far as the front desk.',
  needs: [
    { need: 'A visitor asks for shared compute, reports a fault, or asks how the hall is doing', object: 'reception_desk', why: 'One desk at the near end answers every question, so no visitor has to walk among the machines.' },
    { need: 'A visitor sees where it comes in, and where the machine floor is closed to it', object: 'door', why: 'An open pressure door in the middle of the near end is the way in; a shut door in the rail at the head of the spine lets only keepers and fitters through.' },
    { need: 'Only keepers and fitters walk among the machines', object: 'guard_rail', why: 'A rail across the whole room behind the desk, whose one opening at the spine is the shut door: a visitor sees the hall but does not enter it.' },
    { need: 'A failed part is swapped for a spare without delay', object: 'cargo_crate', why: 'Spare modules come in sealed crates and wait on the right at the near end, before the rail, where a fitter picks one up on the way in.' },
    { need: 'Shared jobs run for any citizen, day and night', object: 'server_rack', why: 'Two long rows of tall compute racks, one on each side, fronts toward the middle. They stand nearest the cooling columns because they make the most heat.' },
    { need: 'The Grid\'s records stay whole even if one row fails', object: 'server_rack', why: 'Two rows of low, sealed record racks along the spine, copy A on the left and copy B on the right: a fault on one side leaves the other copy whole.' },
    { need: 'Heat is taken out of the hall all the time', object: 'life_support_unit', why: 'Eight cooling columns stand along the two side walls. Each one chills water and passes the heat to the hull.' },
    { need: 'Chilled water reaches every rack', object: 'pipe_run', why: 'A header pipe runs above each compute row, fed by a short pipe from each cooling column. A thin branch drops to each block of record racks. One cross pipe joins the two sides, so either side can feed the other.' },
    { need: 'The racks keep running when the power supply stops for a moment', object: 'battery_bank', why: 'Four tall battery banks at the far end, two on each side wall, store enough power to carry the hall through a gap.' },
    { need: 'Every space on the station is joined to the network', object: 'cable_tray', why: 'A new part kind: an open overhead tray that carries the trunk cables. One runs above each side aisle, from the near end wall (out to the Grid) to the patch board on the far wall.' },
    { need: 'A keeper joins, moves or cuts a link, and watches every row from one place', object: 'control_console', why: 'One wide console at the far end of the spine. The keeper stands at it facing the boards, and turns round to see down the whole spine.' },
    { need: 'Everyone sees the state of the hall at a glance', object: 'display_sheet', why: 'A load board on the rail shows visitors how busy each row is. Three boards on the far wall show cooling, links (the patch board) and stored power. No board shows whose job or whose record is on a rack.' },
    { need: 'The machines stay cold, and the light strip on each rack is easy to read', object: 'room', why: 'A long, dark, cold hall with a high flat ceiling: only the rack lights and the boards are bright, and there is space overhead for pipes and trays.' },
  ],
  zones: [
    { name: 'Front desk and spares', where: 'the first 2.7 m of the room, before the rail: the open door in the middle, the desk on the left, the spare crates on the right, and the shut door in the rail', holds: ['door', 'reception_desk', 'display_sheet', 'cargo_crate', 'guard_rail'] },
    { name: 'Spine and record rows', where: 'the middle of the room: a 2.2 m walkway from the shut door to the console, with a row of low record racks on each side', holds: ['server_rack', 'pipe_run'] },
    { name: 'Compute rows on chilled water', where: 'outside the record rows on both sides: a side aisle under the trunk tray, a row of tall compute racks under the water header, a wall aisle, then the cooling columns on the side wall', holds: ['server_rack', 'life_support_unit', 'pipe_run', 'cable_tray'] },
    { name: 'Keeper\'s end: patch board and stored power', where: 'the last 4 m before the far wall', holds: ['control_console', 'display_sheet', 'battery_bank', 'cable_tray'] },
  ],
  room: { theme: 'glacier', depth: 'long', width: 'wide', ceiling: 'coffer', light: 'troughs', floor: 'lanes', floorTone: 'walnut', palette: 'deepblue', eye: 2.6, lens: 0.47, frame: 'pads', centre: 0.5 },
  draw(K) {
    const { hw, Dp } = K, crate = '#c9a77c', sealed = '#c8d6e0';
    const zR = 2.7;                                  // the rail: visitors stay on the near side of it
    const zA = 3.8, zE = Dp - 4.0;                   // the rack rows run from zA to zE
    const gap = 1.3, Lb = (zE - zA - gap) / 2;       // two blocks of racks with one cross aisle between them
    const pitch = Lb / 6, dz = pitch - 0.07;         // six racks in a block
    const zm = zA + Lb + gap / 2;                    // the middle of the cross aisle
    const xr0 = 1.1, xr1 = 2.0;                      // record rows: either side of the 2.2 m spine
    const xc0 = hw - 3.5, xc1 = hw - 2.6;            // compute rows: a side aisle in front, a 1 m wall aisle behind
    const xw = hw - 1.1;                             // cooling columns against the side walls
    const xh = hw - 2.7, yh = 3.0;                   // the chilled-water header, above the back of each compute row
    const xb = xr1 - 0.05, yb = 1.55;                // the thin branch, above the back of each record row
    const xt = (xr1 + xc0) / 2, yt = 3.5;            // the trunk tray, above the middle of each side aisle
    const xd = -hw * 0.5;                            // the front desk

    // ---- 1. Front desk and spares: everything a visitor needs is before the rail ----
    K.door('door', 0, 0, 2.0);                                                   // the way in, open
    K.counter('reception_desk', xd, 1.0, 2.2, { label: 'FRONT DESK' });
    K.screen('display_sheet', xd - 1.0, xd + 1.0, 1.3, 2.4, zR - 0.02);          // the load board, on the rail behind the keeper
    K.sign('ROW LOAD', xd, 2.6, zR - 0.02);
    K.rail('guard_rail', -(hw - 0.6), zR, -0.8, zR);                             // the 1.6 m gap at the spine holds the keepers' door
    K.door('door', 0, zR, 1.6, 2.2, { closed: true });                           // shut: keepers and fitters only
    K.rail('guard_rail', 0.8, zR, hw - 0.6, zR);
    K.sign('KEEPERS', 1.75, 1.3, zR);
    K.box('cargo_crate', 2.3, 3.3, 0, 0.9, 1.1, 2.0, { color: crate });
    K.box('cargo_crate', 3.5, 4.5, 0, 0.9, 1.1, 2.0, { color: crate });
    K.box('cargo_crate', 3.6, 4.4, 0.9, 1.6, 1.2, 1.9, { color: crate });
    K.box('cargo_crate', 4.7, 5.4, 0, 0.7, 1.3, 2.0, { color: crate });
    K.sign('SPARES', 3.9, 1.95, 1.1);

    // ---- 2 and 3. The rack floor: on each side a compute row (tall, by the cooling) and a record row (low, by the spine) ----
    for (const s of [-1, 1]) {                       // s = -1: left (record copy A); s = +1: right (record copy B)
      const cuts = [zA];                             // where the header is fed by a cooling column
      for (let b = 0; b < 2; b++) {
        const z0 = zA + b * (Lb + gap), z1 = z0 + Lb - 0.07, zt = z0 + Lb / 2;
        for (let i = 0; i < 6; i++) {
          const z = z0 + i * pitch;
          K.rack('server_rack', s * xc0, s * xc1, z, 2.2, { depth: dz });                    // compute
          K.rack('server_rack', s * xr0, s * xr1, z, 1.4, { depth: dz, color: sealed });     // sealed records
        }
        // two cooling columns beside each block, each with a short pipe over the wall aisle to the header
        for (const q of [0.25, 0.75]) {
          const zc = z0 + Lb * q; cuts.push(zc);
          K.tank('life_support_unit', s * xw, zc, 0.5, 3.3);
          K.pipe('pipe_run', [s * (xw - 0.5), yh, zc], [s * xh, yh, zc], 4);
        }
        // the record block's branch: across from the header, down, then along the back of the block both ways
        K.pipe('pipe_run', [s * xh, yh, zt], [s * xb, yh, zt], 3);
        K.pipe('pipe_run', [s * xb, yh, zt], [s * xb, yb, zt], 3);
        K.pipe('pipe_run', [s * xb, yb, z0], [s * xb, yb, zt], 3);
        K.pipe('pipe_run', [s * xb, yb, zt], [s * xb, yb, z1], 3);
      }
      cuts.push(zE);
      for (let i = 0; i + 1 < cuts.length; i++) K.pipe('pipe_run', [s * xh, yh, cuts[i]], [s * xh, yh, cuts[i + 1]], 6);   // the header
      K.pipe('cable_tray', [s * xt, yt, 0.4], [s * xt, yt, Dp - 0.15], 9);                   // the trunk: near end wall to patch board
      K.sign('COMPUTE', s * (xc0 + 0.45), 2.45, zA);
      K.sign(s < 0 ? 'COPY A' : 'COPY B', s * (xr0 + 0.45), 1.65, zA);

      // ---- 4. Keeper's end: stored power on the side walls ----
      K.wallUnit('battery_bank', s, zE + 0.6, 1.3, { style: 'battery', tall: true });
      K.wallUnit('battery_bank', s, zE + 2.1, 1.3, { style: 'battery', tall: true });
    }
    K.pipe('pipe_run', [-xh, yh, zm], [xh, yh, zm], 5);                          // the cross pipe over the cross aisle joins the two headers

    // the console at the end of the spine, and the boards (the patch board covers the hull-camera screen on purpose:
    // this hall looks at its links, not at the view)
    K.desk('control_console', 0, Dp - 2.7, 2.6);
    K.backScreen('display_sheet', -hw * 0.7, -hw * 0.48, 1.0, 3.3);
    K.backScreen('display_sheet', -hw * 0.44, hw * 0.44, 1.0, 3.3);
    K.backScreen('display_sheet', hw * 0.48, hw * 0.7, 1.0, 3.3);
    K.sign('COOLING', -hw * 0.59, 3.55, Dp - 0.16);
    K.sign('LINKS', 0, 3.55, Dp - 0.16);
    K.sign('POWER', hw * 0.59, 3.55, Dp - 0.16);
  },
});

// Wing Substation: two feeders come in at the far wall, one down each side of the room; a tie joins them over the
// centre aisle; the load board fills the far wall. The plan is the wiring diagram of the wing, laid on the deck.
// The way in is an open door at the near end; the front rail's one opening is a shut door that only keepers pass.
SPACE('infra.substation', {
  name: 'Wing Substation',
  purpose: 'The power room of wing F. Both feeders of the wing come in here, are split to its circuits and are backed by battery banks. A board shows each feeder\'s real load against 12 MW and the load-shed order. It forecasts nothing, sells no power and holds no keys or money.',
  users: 'Keeper Nous who watch and switch the feeders, and any Nous, Group or person of the wing who comes to read the load or to ask about a circuit.',
  needs: [
    { need: 'A visitor asks about a circuit without walking among live gear', object: 'reception_desk', why: 'One counter at the near end: the keeper on duty answers there, so a visitor never has to go further in.' },
    { need: 'A visitor sees where it comes in, and that the live floor beyond the counter is closed to it', object: 'door', why: 'An open pressure door in the middle of the near end is the way in; a shut door in the front rail, at the head of the centre aisle, is the keepers\' way onto the live floor.' },
    { need: 'Nobody touches live gear by mistake', object: 'guard_rail', why: 'A rail across the front and along both sides of the centre aisle fences each feeder group; the only ways in are the shut door in the front rail and the cross aisle.' },
    { need: 'Each feeder is carried from the far wall to its own gear', object: 'pipe_run', why: 'A cable tray above head height runs down each side wall, feeder A on the left and feeder B on the right, with a branch down to every rack and bank; one tie tray crosses between them.' },
    { need: 'Each feeder is split to the circuits of the wing, and any circuit can be cut off', object: 'server_rack', why: 'Racks of switches and meters, one per group of circuits, stand in rows on the far half of each side, next to where the feeder comes in.' },
    { need: 'The wing stays powered for the moments a feeder drops or is switched over', object: 'battery_bank', why: 'Rows of battery banks on the near half of each side hold the circuits up until the other feeder takes the load.' },
    { need: 'The heat of the banks and switches is carried away', object: 'life_support_unit', why: 'One cooling and air unit per group of gear, standing on the wall at the cross aisle where both halves of a side can reach it.' },
    { need: 'One feeder can carry both sides when the other is lost', object: 'truss_column', why: 'A lit frame over the centre aisle carries the tie cable from side A to side B, so the keeper walks under it and a visitor can see where the two feeders meet.' },
    { need: 'The keeper switches a feeder, a circuit or the tie while reading the board', object: 'control_console', why: 'Three consoles in a line at the end of the aisle, facing the load board: feeder A, the tie, feeder B, in the same order as the room.' },
    { need: 'The keeper stays at a post through a watch', object: 'seat', why: 'One seat at each console and one behind the front counter, and nowhere else: this is a room to work in, not to wait in.' },
    { need: 'Everyone sees the load of each feeder against 12 MW, and the load-shed order', object: 'display_sheet', why: 'Three sheets fill the far wall (feeder A, the total and shed order, feeder B); a sheet at the front repeats the shed order close enough to read, and each side wall carries its own feeder\'s meter. Real figures only.' },
    { need: 'The keeper knows where walking is safe and where live gear starts', object: 'floor_marking', why: 'A painted lane down the centre aisle, a dashed outline round each group of live gear and a dashed line under the shut door.' },
    { need: 'The load board can be read from the near end', object: 'room', why: 'A long, straight, dim room with nothing standing in the centre aisle: the lit board at the far end is in view from the first step inside.' },
  ],
  zones: [
    { name: 'Front desk', where: 'the first 3 m of the room: the open door in the middle of the near end, and the rail with its shut door', holds: ['door', 'reception_desk', 'seat', 'display_sheet', 'guard_rail', 'floor_marking'] },
    { name: 'Feeder A group', where: 'the whole left side behind the rail: battery rows near, switch rows far, wall units and the cable tray along the wall', holds: ['battery_bank', 'server_rack', 'life_support_unit', 'pipe_run', 'guard_rail', 'display_sheet', 'floor_marking'] },
    { name: 'Feeder B group', where: 'the whole right side behind the rail, the mirror of side A', holds: ['battery_bank', 'server_rack', 'life_support_unit', 'pipe_run', 'guard_rail', 'display_sheet', 'floor_marking'] },
    { name: 'Centre aisle and tie', where: 'the middle of the room from the shut door to the consoles, with the cross aisle and the tie frame half way', holds: ['truss_column', 'pipe_run', 'floor_marking'] },
    { name: 'Load board wall', where: 'the last 3 m: the consoles, and the far wall behind them', holds: ['control_console', 'seat', 'display_sheet'] },
  ],
  room: { theme: 'lab', depth: 'long', width: 'wide', ceiling: 'vault', light: 'troughs', floor: 'lanes', floorTone: 'walnut', palette: 'indigo', eye: 2.6, lens: 0.47, frame: 'pads', centre: 0.5 },
  draw(K) {
    const { hw, Dp } = K, zc = K.fz;
    const xr = 1.6;                    // the rails along the centre aisle (the aisle is 3.2 m wide)
    const xa = xr + 0.3, xb = hw - 2.7; // a row of gear runs from xa to xb; from xb to the wall units is a 1.2 m walkway
    const xm = (xa + xb) / 2;          // the middle of a row, where its cable comes down
    const xt = hw - 1.05, yt = 2.95;   // the feeder tray: over the wall units, above head height
    const zf = 2.8;                    // the front rail
    const zb = Dp - 3.3;               // the rail in front of the consoles
    const ca = 1.25;                   // half the width of the cross aisle
    const near = [zf + 0.7, zc - ca - 0.2], far = [zc + ca + 0.2, zb - 0.2];   // the two blocks of gear on each side

    // ---- Front desk: the way in, open; the counter by it, the shed order close enough to read, the rail and its shut door ----
    K.door('door', 0, 0, 2.0);
    K.counter('reception_desk', -hw * 0.5, 0.9, 2.2, { label: 'SUBSTATION' });
    K.seat('seat', -hw * 0.5, 2.15);                                        // the keeper on duty
    K.screen('display_sheet', 2.3, hw - 1.9, 0.9, 2.2, 2.45);               // the shed order, repeated at the front
    K.sign('SHED ORDER', (2.3 + hw - 1.9) / 2, 2.45, 2.45);
    K.rail('guard_rail', -hw + 0.3, zf, -0.7, zf);
    K.rail('guard_rail', 0.7, zf, hw - 0.3, zf);
    K.door('door', 0, zf, 1.4, 2.2, { closed: true });                      // keepers only
    K.mark('floor_marking', [[-0.7, zf - 0.15], [0.7, zf - 0.15], [0.7, zf + 0.15], [-0.7, zf + 0.15]], { style: 'dash' });   // the line at the door

    // ---- Centre aisle: the keeper's lane from the door to the consoles ----
    K.mark('floor_marking', [[-0.55, zf + 0.3], [0.55, zf + 0.3], [0.55, zb - 0.2], [-0.55, zb - 0.2]], { style: 'line' });

    // ---- The two feeder groups: A on the left (-1), B on the right (+1) ----
    for (const s of [-1, 1]) {
      // rails along the aisle (open at the cross aisle) and across the far end of the group
      K.rail('guard_rail', s * xr, zf, s * xr, zc - ca);
      K.rail('guard_rail', s * xr, zc + ca, s * xr, zb);
      K.rail('guard_rail', s * xr, zb, s * (hw - 0.3), zb);

      // the feeder: one tray from the far wall down the side wall, over the wall units
      K.pipe('pipe_run', [s * xt, yt, Dp - 0.1], [s * xt, yt, near[0]], 7);
      K.sign(s < 0 ? 'FEEDER A' : 'FEEDER B', s * xt, 2.55, Dp - 0.5);

      for (const [blk, kind] of [[near, 'battery_bank'], [far, 'server_rack']]) {
        const bank = kind === 'battery_bank', h = bank ? 1.7 : 2.2;
        K.mark('floor_marking', [[s * (xr + 0.15), blk[0] - 0.15], [s * (hw - 0.4), blk[0] - 0.15], [s * (hw - 0.4), blk[1] + 0.15], [s * (xr + 0.15), blk[1] + 0.15]], { style: 'dash' });   // live gear starts here

        // three rows across the group, fronts toward the near end, each with its branch of the feeder
        const step = (blk[1] - blk[0] - 0.9) / 2;
        for (let i = 0; i < 3; i++) {
          const z = blk[0] + i * step;
          K.rack(kind, s * xa, s * xb, z, h, bank ? { color: '#d6c2a2' } : {});
          K.pipe('pipe_run', [s * xt, yt, z + 0.45], [s * xm, yt, z + 0.45], 3);
          K.pipe('pipe_run', [s * xm, yt, z + 0.45], [s * xm, h, z + 0.45], 3);
        }

        // three units along the wall: two of the group's own gear, and the cooling unit at the cross-aisle end
        const len = (blk[1] - blk[0] - 0.5) / 3;
        for (let j = 0; j < 3; j++) {
          const z = blk[0] + j * (len + 0.25), cool = bank ? j === 2 : j === 0;
          if (cool) K.wallUnit('life_support_unit', s, z, len, { style: 'lsu' });
          else {
            K.wallUnit(kind, s, z, len, { style: bank ? 'battery' : 'switch' });
            K.pipe('pipe_run', [s * xt, yt, z + len / 2], [s * xt, 2.2, z + len / 2], 3);
          }
        }
      }

      // this feeder's own meter, on the wall at the end of the cross aisle
      K.sideScreen('display_sheet', s, zc - 0.85, zc + 0.85, 1.0, 2.5);
    }

    // ---- The tie: one cable from side A to side B, carried over the centre aisle by a lit frame ----
    K.arch('truss_column', zc, xr + 0.15, 2.75);
    K.pipe('pipe_run', [-xt, yt, zc], [xt, yt, zc], 7);
    K.sign('TIE', 0, 2.5, zc);

    // ---- Load board wall: three consoles in the order of the room, facing three sheets ----
    const cz = Dp - 2.2;
    for (const x of [-2.0, 0, 2.0]) {
      K.desk('control_console', x, cz, 1.7);
      K.seat('seat', x, cz - 0.55);
    }
    K.backScreen('display_sheet', -hw * 0.74, -hw * 0.27, 0.9, 2.9);       // feeder A: load against 12 MW
    K.backScreen('display_sheet', -hw * 0.23, hw * 0.23, 0.9, 2.9);        // both feeders together, and the shed order
    K.backScreen('display_sheet', hw * 0.27, hw * 0.74, 0.9, 2.9);         // feeder B: load against 12 MW
    K.sign('LOAD / 12 MW', 0, 3.1, Dp - 0.16);
  },
});

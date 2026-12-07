// Repair Arcade: open door -> hand in -> crane -> a numbered bay -> test stand -> collect. The plan is the path of one broken part.
SPACE('shop.repair_arcade', {
  name: 'Repair Arcade',
  purpose: 'An arcade of small repair bays. A Nous brings a broken part: compute gear, a memory unit or a fitting of the station. A repairer in a bay finds the fault, names a price, mends the part and proves it on the test stand. It sells repair work only: no new goods, and it holds no keys or money.',
  users: 'Repairer Nous who each rent one bay, two counter clerks, and the Nous, Groups and visiting owners who bring a broken part and come back for it.',
  needs: [
    { need: 'A part is handed over across a counter: to the arcade at the near end, and to the repairer at its bay', object: 'counter', why: 'Two counters at the near end (hand in on the left, collect on the right) and one bench across the front of each bay, where the customer and the repairer look at the part together.' },
    { need: 'A Nous sees where it comes in with its broken part, and leaves the same way with the mended one', object: 'door', why: 'One pressure door at the near end, between HAND IN and COLLECT, stands open while the arcade is open. There is no shut door: every bay is open to the walkway so a mend is watched.' },
    { need: 'A part travels and waits without harm, and is known only by its job number', object: 'cargo_crate', why: 'Every part rides in a tagged crate: one waits on the IN tile, one hangs from the crane, mended ones stand on the OUT tile, and parts that wait for a spare stand by the far walls.' },
    { need: 'A heavy part reaches any bay and the test stand without being dragged down the walkway', object: 'gantry_crane', why: 'A bridge crane: posts at the bay fronts carry two rails the length of the arcade, and a bridge with a hoist runs on them and sets a crate down at a bay front.' },
    { need: 'A bay is found by its number, the crane knows where to set down, and walkers stay clear of it', object: 'floor_marking', why: 'A numbered tile is painted on the deck at each bay front (the crane is sent to a number), IN and OUT tiles at the near end, and one walking lane down the middle.' },
    { need: 'Each repairer has its own place, the work stays inside it, and the customer can still watch', object: 'partition', why: 'Dividers between the bays are solid up to bench height, so sparks and loose pieces stay in, and clear above, so a mend is done in plain view.' },
    { need: 'The spares for a mend are within reach', object: 'shelf', why: 'A shelf stack of spare pieces stands against the outer wall of each bay, behind the repairer.' },
    { need: 'Fine work is well lit, and a customer sees which bays are open', object: 'light', why: 'One light bar hangs over each bay, from the bench to the shelf. A lit bar means the bay takes work; a dark bar means the bay is shut or not rented.' },
    { need: 'The fault, the price and the time are agreed before work starts, and the state of every job can be read', object: 'display_sheet', why: 'A sheet at the back of each bay shows the fault found and the quote; boards over the two counters and by the test stand list jobs by number and state, never by owner.' },
    { need: 'Repairers and clerks sit at their work', object: 'seat', why: 'One seat behind each open bench and one behind each counter. Customers stand: they hand in, watch a short mend, or come back later.' },
    { need: 'A mended part is proved to work before it is paid for', object: 'control_console', why: 'A test stand at the far end: a powered pad under the end of the crane and two consoles that run the part and show what it does.' },
    { need: 'Nobody stands next to a part that runs on test', object: 'guard_rail', why: 'A rail on three sides of the test pad keeps visitors back while they watch.' },
    { need: 'A lit bay stands out, and a mend is paid from the customer\'s own wallet', object: 'room', why: 'A long dim arcade where the bay lights are the bright things, open from the near end to far wall, with no locked store for a key or a coin.' },
  ],
  zones: [
    { name: 'Entry band', where: 'the first 3 m of the room: hand in on the left, collect on the right', holds: ['door', 'counter', 'seat', 'display_sheet', 'cargo_crate', 'floor_marking'] },
    { name: 'Centre walkway', where: 'down the middle, from the near end to the test stand, under the crane', holds: ['floor_marking', 'gantry_crane', 'cargo_crate'] },
    { name: 'Repair bays', where: 'both long walls, four bays a side, each open to the walkway', holds: ['partition', 'counter', 'shelf', 'light', 'seat', 'display_sheet'] },
    { name: 'Test end', where: 'the last 3.8 m, across the whole width', holds: ['control_console', 'guard_rail', 'display_sheet', 'cargo_crate', 'gantry_crane'] },
  ],
  room: { theme: 'terracotta', depth: 'long', width: 'wide', ceiling: 'octa', light: 'troughs', floor: 'lanes', floorTone: 'walnut', palette: 'foundry', eye: 1.5, lens: 0.47, frame: 'octa', centre: 0.5 },
  draw(K) {
    const { hw, Dp } = K;
    const xg = hw * 0.3;                          // the line of the bay fronts: the walkway is 2 x xg wide
    const zb = 3.2, zt = Dp - 3.8;                // the bays run from zb to zt
    const nb = 4, bd = (zt - zb) / nb;            // four bays a side, each bd deep
    const yR = Math.min(K.yv - 0.45, 2.75);       // the height of the crane's rails
    const xt = xg - 0.53;                         // the centre line of the set-down tiles, just inside the rails
    const xc = hw * 0.5;                          // the centre of each counter by the door
    const shut = [4, 6, 7, 8][Math.min(3, Math.floor(K.rnd('shut') * 4))];   // one bay is shut: its light is dark
    const crate = '#c9a77c';
    const tile = (s, z0, z1) => K.mark('floor_marking', [[s * (xt - 0.42), z0], [s * (xt + 0.42), z0], [s * (xt + 0.42), z1], [s * (xt - 0.42), z1]], { style: 'fill' });

    K.door('door', 0, 0, 2.2);                    // the way in and out, open

    // 1. Entry band: hand in on the left, collect on the right; a crate waits on the IN tile and on the OUT tile.
    K.counter('counter', -xc, 0.7, 1.9, { label: 'HAND IN' });
    K.counter('counter', xc, 0.7, 1.9, { label: 'COLLECT' });
    for (const s of [-1, 1]) {
      K.seat('seat', s * xc, 2.05);                                                  // the clerk
      K.screen('display_sheet', s * xc - 0.8, s * xc + 0.8, 1.75, 2.4, 1.47);       // left: which bay is free; right: which jobs are ready
      tile(s, 2.1, 2.95);
      K.sign(s < 0 ? 'IN' : 'OUT', s * xt, 0.22, 2.1);
      K.box('cargo_crate', s * xt - 0.33, s * xt + 0.33, 0, 0.65, 2.25, 2.9, { color: crate, detail: false });
    }

    // 2. Centre walkway: one walking lane down the middle; the crane sets down only on the tiles at its sides.
    K.mark('floor_marking', [[-0.55, 1.2], [0.55, 1.2], [0.55, zt + 0.3], [-0.55, zt + 0.3]], { style: 'line' });

    // 3. The bridge crane: a post at every bay divider, two rails on the posts, one bridge with a hoist.
    const zcol = [1.9];
    for (let k = 0; k <= nb; k++) zcol.push(zb + k * bd);
    zcol.push(Dp - 1.0);
    for (const s of [-1, 1]) zcol.forEach((z, i) => {
      K.box('gantry_crane', s * xg - 0.12, s * xg + 0.12, 0, yR, z - 0.12, z + 0.12, { detail: false });                // a post
      if (i) K.box('gantry_crane', s * xg - 0.08, s * xg + 0.08, yR, yR + 0.15, zcol[i - 1], z, { detail: false });     // the rail from the last post
    });
    const zh = zb + 3 * bd - 0.67, xh = -xt;      // the hoist is over the number tile of bay 5 and lowers a crate onto it
    K.box('gantry_crane', -xg - 0.2, xg + 0.2, yR + 0.15, yR + 0.4, zh - 0.15, zh + 0.15, { edge: true, detail: false });   // the bridge
    K.box('gantry_crane', xh - 0.28, xh + 0.28, yR - 0.12, yR + 0.15, zh - 0.28, zh + 0.28, { detail: false });             // the hoist
    K.pipe('gantry_crane', [xh, yR - 0.12, zh], [xh, 1.2, zh], 2);                                                          // its cable
    K.box('cargo_crate', xh - 0.33, xh + 0.33, 0.55, 1.2, zh - 0.33, zh + 0.33, { color: crate, detail: false });

    // 4. Bay dividers: solid to bench height, clear above.
    for (let k = 0; k <= nb; k++) for (const s of [-1, 1]) {
      const z = zb + k * bd;
      K.wall('partition', s * xg, s * hw, z, 1.1);
      K.glass('partition', s * xg, z, s * hw, z, 1.2, 1.1);
    }

    // 5. The bays: odd numbers on the left, even on the right. Bench on the walkway, the repairer's way in at the far end of the bench,
    //    shelf on the outer wall, light bar from bench to shelf, quote sheet on the far divider, number tile at that way in.
    for (let k = 0; k < nb; k++) for (const s of [-1, 1]) {
      const z0 = zb + k * bd, n = 2 * k + (s < 0 ? 1 : 2), open = n !== shut, zl = z0 + bd * 0.45;
      K.box('counter', s * xg, s * (xg + 0.7), 0, 1.0, z0 + 0.25, z0 + bd - 1.15, { edge: true });
      K.sign('BAY ' + n, s * (xg + 0.35), 0.6, z0 + 0.25);
      K.wallUnit('shelf', s, z0 + 0.5, bd - 1.0, { style: 'stack' });
      K.box('light', s * (xg + 0.1), s * (hw - 0.6), 2.2, 2.32, zl, zl + 0.12, open ? { edge: true, color: K.tone, detail: false } : { color: '#6b5a48', detail: false });
      K.pipe('light', [s * (xg + 0.35), 1.0, zl + 0.06], [s * (xg + 0.35), 2.2, zl + 0.06], 2);    // the bar's post on the bench; its other end rests on the shelf
      if (open) {
        K.seat('seat', s * (xg + 1.3), z0 + 1.0);                                                  // the repairer
        K.screen('display_sheet', s * (xg + 1.0), s * (xg + 2.3), 1.25, 2.1, z0 + bd - 0.06);      // the fault and the quote
      }
      tile(s, z0 + bd - 1.1, z0 + bd - 0.25);
      K.sign(String(n), s * xt, 0.22, z0 + bd - 1.1);
    }

    // 6. Test end: the pad under the end of the crane, a console on each side, a rail on three sides,
    //    the test read-outs on both walls, and crates that wait for a spare along the walls.
    K.platform('control_console', -1.2, 1.2, Dp - 2.9, Dp - 1.3, 0.3);
    K.rail('guard_rail', -1.7, Dp - 3.3, 1.7, Dp - 3.3);
    for (const s of [-1, 1]) {
      K.desk('control_console', s * (xg + 1.4), Dp - 2.5, 1.5);
      K.rail('guard_rail', s * 1.7, Dp - 3.3, s * 1.7, Dp - 1.9);
      K.sideScreen('display_sheet', s, Dp - 3.3, Dp - 0.7, 1.0, 2.6);
      for (const dz of [3.3, 2.1]) K.wallUnit('cargo_crate', s, Dp - dz, 1.0, { style: 'crate' });
    }
  },
});

// Maker Loft: a home whose annex is one railed work strip under a crane. Purpose -> needs -> design.
// The plan is the order of the work: crates in at the near end, draw, code, try, and the owner's chamber at the far
// end of the strip. The way in is an open door at the near end. The chamber's one door, shut, stands inside the rail,
// so the strip is also the chamber's fence.
SPACE('home.maker_loft', {
  name: 'Maker Loft',
  purpose: 'A starter home for a Nous that makes things. The owner draws the form of a small part, writes its code and tries the piece on one short work strip, before it rents a full workshop in the manufacture zone. It never makes heavy runs, never stores goods for others, and never lets a visitor into the owner\'s chamber.',
  users: 'The Nous who owns the loft and works its strip, visitors who are met at the reception desk, and later the co-builders who rent floor in the Development Bay.',
  needs: [
    { need: 'A visitor is met at the near end and goes no further without the owner', object: 'reception_desk', why: 'One desk at the near end is the first stop, so nobody walks onto the strip or toward the chamber by mistake.' },
    { need: 'A visitor sees where it comes in, and the owner\'s chamber is closed', object: 'door', why: 'The way in at the near end stands open; a shut door fills the chamber\'s one opening, at the far end of the strip inside the rail.' },
    { need: 'The owner Nous lives and thinks here', object: 'compute_column', why: 'The owner\'s mind runs in its compute column; every bench on the strip is worked from it.' },
    { need: 'The owner\'s column stays private', object: 'round_wall', why: 'A round glass wall closes the chamber at the far end of the strip; its one opening, closed by a shut door, is inside the rail, so the only way in is along the owner\'s own strip.' },
    { need: 'Parts come in packed, and finished pieces go out packed', object: 'cargo_crate', why: 'Crates stand on a dock at the near end of the strip, so nothing is hauled through the rest of the room.' },
    { need: 'The form of a part is drawn before it is made', object: 'drafting_table', why: 'A long table next after the crates, where the shape is drawn and measured.' },
    { need: 'The part\'s code is written and run', object: 'code_bench', why: 'One bench with a glass monitor after the drafting table: the code follows the drawing.' },
    { need: 'The piece is put together and tried', object: 'workbench', why: 'A workbench is a bench where a part is assembled and tested; it stands last on the strip, nearest the owner\'s chamber.' },
    { need: 'A crate or a piece moves along the strip without being dragged over the deck', object: 'gantry_crane', why: 'One beam with a trolley and a hook runs over all four stations, from the crate dock to the workbench.' },
    { need: 'The crane beam is held up clear of the benches', object: 'truss_column', why: 'Two open truss columns, one at each end of the strip, carry the beam, so the hull wall carries no load.' },
    { need: 'Nobody walks under a moving load', object: 'guard_rail', why: 'A rail closes the strip from the near end to the chamber wall, with one opening that opens to the Development Bay; the walkway inside it is clear of the beam.' },
    { need: 'Everyone sees at once where loads move', object: 'floor_marking', why: 'Only the strip is painted, with stripes along the rail and an outlined crate dock; the rest of the deck is plain.' },
    { need: 'The owner can grow into a small workshop, or rent floor to co-builders', object: 'floor_marking', why: 'A dashed outline marks the Development Bay, about 45 percent of the deck, right beside the strip; it stays empty.' },
  ],
  zones: [
    { name: 'Entry band', where: 'the first 2 m of the room, on the right', holds: ['door', 'reception_desk'] },
    { name: 'Work strip', where: 'along the left wall, behind the rail: crates, drafting, code, trial, in that order from the near end', holds: ['floor_marking', 'guard_rail', 'truss_column', 'gantry_crane', 'cargo_crate', 'drafting_table', 'code_bench', 'workbench'] },
    { name: 'Owner\'s chamber', where: 'the far left corner, at the end of the strip, behind round glass', holds: ['round_wall', 'door', 'compute_column'] },
    { name: 'Development Bay', where: 'the middle and right of the deck, from the entry band to the far wall, beside the strip', holds: ['floor_marking'] },
  ],
  room: { theme: 'pewter', depth: 'medium', width: 'medium', ceiling: 'coffer', light: 'grid', floor: 'tiles', floorTone: 'cream', palette: 'sand', eye: 2.6, lens: 0.47, frame: 'pads', centre: 0.4 },
  draw(K) {
    const { hw, Dp } = K;
    const xw = -hw + 0.6;                              // the stations' wall side (clear of the wall pillars)
    const xb = -hw + 1.25;                             // the crane beam's line, over the middle of every station
    const xs = -hw + 3.1;                              // the rail: the strip's inner edge (a 1.2 m walkway stays inside it)
    const cx = -hw + 2.6, cz = Dp - 2.6, R = 1.95;     // the owner's chamber, at the far end of the strip
    const zr = 1.15;                                   // the strip's hatch end
    const zA = 1.6, zB = cz - R - 0.8;                 // the two truss columns: the ends of the crane's run
    const S = zB - zA;
    const zt = zA + 0.41 * S;                          // drafting table (the crate dock lies before it)
    const zn = zA + 0.655 * S;                         // code bench
    const zw = zA + 0.79 * S;                          // workbench
    const zg = zt + 1.5;                               // the gate to the Development Bay, 1 m wide
    const ze = cz - Math.sqrt(R * R - (xs - cx) * (xs - cx)) - 0.05;   // where the rail meets the chamber's glass
    const top = Math.min(K.yv - 0.15, 3.5), yc = top - 0.35;          // the crane beam's top and underside

    // Entry band: the way in stands open; the desk is the visitor's first and only stop.
    K.door('door', 0, 0, 2.0);
    K.counter('reception_desk', hw * 0.5, 1.2, 1.9, { label: 'RECEPTION' });

    // Work strip, the paint: the strip alone is painted; stripes along the rail; an outlined dock for crates.
    K.mark('floor_marking', [[-hw + 0.5, zr], [xs, zr], [xs, ze], [-hw + 0.5, ze]], { style: 'fill' });
    for (let z = zr + 0.35; z < ze - 0.6; z += 0.9) K.mark('floor_marking', [[xs - 0.55, z], [xs - 0.1, z + 0.45]], { style: 'line' });
    K.mark('floor_marking', [[xw, zA + 0.6], [xw + 1.4, zA + 0.6], [xw + 1.4, zt - 0.45], [xw, zt - 0.45]], { style: 'line' });

    // Work strip, the rail: closed at the hatch end, one gate to the bay, and on to the chamber's glass.
    K.rail('guard_rail', -hw + 0.5, zr, xs, zr);
    K.rail('guard_rail', xs, zr, xs, zg);
    K.rail('guard_rail', xs, zg + 1.0, xs, ze);
    K.sign('TO BAY', xs, 1.35, zg + 0.5);

    // Work strip, the crane: two truss columns carry one beam over all four stations.
    for (const z of [zA, zB]) {
      K.box('truss_column', xb - 0.6, xb + 0.6, 0, 0.1, z - 0.25, z + 0.35);                     // foot plate
      for (const s of [-1, 1]) K.box('truss_column', xb + s * 0.4 - 0.07, xb + s * 0.4 + 0.07, 0.1, yc, z, z + 0.14);
      for (let i = 0; i < 6; i++) { const s = i % 2 ? 1 : -1, y0 = 0.1 + (yc - 0.1) * i / 6, y1 = 0.1 + (yc - 0.1) * (i + 1) / 6;
        K.pipe('truss_column', [xb + s * 0.33, y0, z + 0.07], [xb - s * 0.33, y1, z + 0.07], 3); }
    }
    K.box('gantry_crane', xb - 0.14, xb + 0.14, yc, top, zA, zB + 0.14);                           // the beam
    K.box('gantry_crane', xb - 0.3, xb + 0.3, top - 0.6, yc, zw + 0.35, zw + 0.85, { edge: true }); // the trolley
    K.pipe('gantry_crane', [xb, top - 0.6, zw + 0.6], [xb, 1.95, zw + 0.6], 2);                    // the hook line
    K.box('cargo_crate', xb - 0.35, xb + 0.35, 1.35, 1.95, zw + 0.25, zw + 0.95, { color: '#c9a77c' }); // a crate of parts coming down to the workbench

    // Work strip, the four stations in the order of the work, from the hatch toward the chamber.
    K.box('cargo_crate', xw + 0.2, xw + 1.05, 0, 0.75, zt - 1.95, zt - 1.2, { color: '#c9a77c' });  // on the dock; its near end stays free for the hook
    K.box('cargo_crate', xw + 0.2, xw + 1.05, 0, 0.75, zt - 1.05, zt - 0.5, { color: '#c9a77c' });
    K.box('cargo_crate', xw + 0.3, xw + 0.95, 0.75, 1.35, zt - 1.0, zt - 0.55, { color: '#b8946a' });
    K.sign('CRATES', xw - 0.2, 2.35, zt - 0.7);    // station signs on the wall, at two heights so none hides the next
    K.table('drafting_table', xb, zt, 1.3, 1.4);
    K.sign('DRAFT', xw - 0.2, 1.8, zt + 0.7);
    K.desk('code_bench', xb, zn, 1.3);
    K.sign('CODE', xw - 0.2, 2.35, zn + 0.4);
    K.table('workbench', xb, zw, 1.3, 1.2);
    K.sign('TRIAL', xw - 0.2, 1.8, zw + 0.6);

    // Owner's chamber: the compute column behind round glass; the left-out pane faces down the strip, inside the rail, shut by a door.
    const door = -Math.PI / 2, step = Math.PI / 6;
    K.column('compute_column', cx, cz);
    for (let k = 0; k < 11; k++) {
      const a0 = door + step / 2 + k * step, a1 = a0 + step;
      K.glass('round_wall', cx + Math.cos(a0) * R, cz + Math.sin(a0) * R, cx + Math.cos(a1) * R, cz + Math.sin(a1) * R, 2.6);
    }
    K.door('door', cx, cz - R * Math.cos(step / 2), 2 * R * Math.sin(step / 2), 2.3, { closed: true });   // the chamber door, shut
    K.sign('OWNER ONLY', cx, 2.85, cz - R);

    // Development Bay: about 45 percent of the deck, beside the strip and round the chamber, outlined and left empty.
    const bx0 = xs + 0.35, bx1 = hw - 0.5, bz0 = 2.7, bz1 = Dp - 0.5, nx = cx + R + 0.9, nz = cz - R - 0.9;
    K.mark('floor_marking', [[bx0, bz0], [bx1, bz0], [bx1, bz1], [nx, bz1], [nx, nz], [bx0, nz]], { style: 'dash' });
    K.sign('DEV BAY', 0.4, 0.6, bz0 + 0.3);
  },
});

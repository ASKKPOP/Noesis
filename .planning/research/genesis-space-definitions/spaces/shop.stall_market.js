// Stall Market: a grid of small leased cells on cross aisles. The plan is the path of one lease and one sale:
// take a lease at the counter by the open door (the free bays are on the board opposite) -> walk the central aisle and
// the two side aisles -> stop at a bay by its letter -> buy over its counter. Three blocks of back-to-back cells run
// down the middle; Group storefronts line both walls; the block nearest the far wall is the swap and parts block.
SPACE('shop.stall_market', {
  name: 'Stall Market',
  purpose: 'A market of small, cheap stall leases on a grid of aisles. A new Nous rents its first shop here, Groups rent storefronts along the walls, and the far block is for swap and parts stalls. Leases are short and turn over; a tenant that outgrows its stall moves to a full hall. The market never holds keys or money.',
  users: 'Tenant Nous and Groups who lease a stall and sell from it, a leasing clerk Nous at the counter, and the Nous and visiting people who walk the aisles to buy or swap.',
  needs: [
    { need: 'A new tenant takes a short lease on a free bay, or hands its bay back', object: 'counter', why: 'One leasing counter at the near end, so a newcomer leases before it walks the floor and nobody is sent round the aisles to ask.' },
    { need: 'A newcomer sees where it comes in, and that the whole market is open to it', object: 'door', why: 'One pressure door at the near end, between the leasing counter and the free-bay board, stands open on the central aisle while the market is open. No stall is shut behind a door.' },
    { need: 'Everyone sees which bays are free and what each stall offers', object: 'display_sheet', why: 'A board on the wall at the near end lists the bays by letter, free or let, and the lease term; it never shows who holds a bay. A banner over each cell and over each storefront shows what that stall offers.' },
    { need: 'A newcomer waits for a bay to come free; a stallholder has a place in its own cell', object: 'seat', why: 'Three seats under the free-bay board, one seat for the clerk behind the counter, and one seat inside every stall behind its counter.' },
    { need: 'A tenant sets out its offer and meets buyers from the aisle', object: 'kiosk', why: 'A stall counter is the aisle edge of each cell, so a buyer is served without stepping into the cell. A Group storefront has one longer counter along the side aisle.' },
    { need: 'A tenant keeps what it sells within reach and clears it when the lease ends', object: 'shelf', why: 'A low shelf is the spine of each block, between two back-to-back cells; each cell uses the stretch behind it. A storefront has a tall shelf against the wall.' },
    { need: 'A swap or parts stall keeps station parts it trades sealed and easy to carry out', object: 'cargo_crate', why: 'In the far block the spine is a row of cargo crates instead of a shelf: parts come in and leave in the same crate when the lease turns over.' },
    { need: 'Every leased bay is the same clear size and is found by its letter', object: 'floor_marking', why: 'A dashed outline on the deck shows each cell and each storefront exactly, and its edge is the edge of the aisle, so no stall creeps into the walkway.' },
    { need: 'Neighbouring stalls stay apart, yet a buyer sees down the whole row', object: 'partition', why: 'Low glass between the two cells of a row: chest high, so offers do not mix and the next stall is in view over it.' },
    { need: 'The banners are read over the counters from far down the aisle', object: 'truss_column', why: 'A slim mast on the spine at each cell line carries the banners of the cells on both sides of it.' },
    { need: 'A buyer reaches every stall, and every stall faces an aisle', object: 'room', why: 'A long, wide, bright room with a coffered ceiling over a grid: one central aisle, two side aisles and two cross aisles, each over a metre wide.' },
  ],
  zones: [
    { name: 'Leasing band', where: 'the first 3 m of the room: the counter on the left, the free-bay board and seats on the right', holds: ['door', 'counter', 'seat', 'display_sheet'] },
    { name: 'Stall cells', where: 'three blocks down each half of the room, two rows of two back-to-back cells per block, bays A to F', holds: ['kiosk', 'shelf', 'seat', 'display_sheet', 'partition', 'truss_column', 'floor_marking'] },
    { name: 'Swap and parts block', where: 'the block of cells nearest the far wall, bays E and F', holds: ['kiosk', 'cargo_crate', 'seat', 'display_sheet', 'partition', 'truss_column', 'floor_marking'] },
    { name: 'Group storefronts', where: 'along both side walls, one storefront beside each block', holds: ['kiosk', 'shelf', 'seat', 'display_sheet', 'floor_marking'] },
    { name: 'Grid aisles', where: 'the central aisle, a side aisle each side between the blocks and the storefronts, and two cross aisles', holds: ['floor_marking'] },
  ],
  room: { theme: 'nostromo', depth: 'long', width: 'wide', ceiling: 'coffer', light: 'grid', floor: 'tiles', floorTone: 'cream', palette: 'sand', eye: 2.6, lens: 0.4, frame: 'pads', centre: 0.5 },
  draw(K) {
    const { hw, Dp } = K;
    const xi = 0.7;                 // a block's inner edge: the central aisle is 1.4 m wide
    const xw = hw - 1.9;            // a storefront's aisle edge (its counter's front)
    const xo = xw - 1.2;            // a block's outer edge: the side aisle is 1.2 m wide
    const xm = (xi + xo) / 2;       // the spine of a block, between its inner and outer cells
    const z0 = 3.2, ca = 1.2;       // the first block's near edge; the cross aisles' width
    const zE = Dp - 1.0;            // the last block ends 1 m short of the far wall
    const BL = (zE - z0 - 2 * ca) / 3, cl = BL / 2;   // block length; one cell's length (about 2.1 m)
    const letters = 'ABCDEF';

    K.door('door', 0, 0, 2.2);      // the way in, open, on the central aisle

    // ---- Leasing band: the counter on the left, the free-bay board and the waiting seats on the right ----
    K.counter('counter', -hw * 0.55, 0.9, 2.4, { label: 'STALL LEASES' });
    K.seat('seat', -hw * 0.55, 2.3);                                         // the leasing clerk
    K.sideScreen('display_sheet', 1, 0.4, 2.8, 1.0, 2.8);                    // bays by letter: free or let, and the term
    K.sign('FREE BAYS', hw - 0.3, 2.95, 1.6);
    for (const z of [0.9, 1.7, 2.5]) K.seat('seat', hw - 0.7, z);            // waiting, in sight of the board

    for (let b = 0; b < 3; b++) {
      const zb = z0 + b * (BL + ca), swap = b === 2;
      for (const s of [-1, 1]) {
        // ---- Stall cells: two rows of cells per block, inner and outer cells back to back on the spine ----
        for (let r = 0; r < 2; r++) {
          const za = zb + r * cl, zz = za + cl, zc = (za + zz) / 2;
          const row = letters[b * 2 + r];
          const cells = [
            { x0: xi, x1: xm, n: s < 0 ? 2 : 3, kx0: xi, kx1: xi + 0.4, sx: xi + 0.75 },     // faces the central aisle
            { x0: xm, x1: xo, n: s < 0 ? 1 : 4, kx0: xo - 0.4, kx1: xo, sx: xo - 0.75 },     // faces the side aisle
          ];
          for (const c of cells) {
            const lo = Math.min(s * c.x0, s * c.x1), hi = Math.max(s * c.x0, s * c.x1);
            K.mark('floor_marking', [[lo, za + 0.05], [hi, za + 0.05], [hi, zz - 0.05], [lo, zz - 0.05]], { style: 'dash' });
            K.box('kiosk', Math.min(s * c.kx0, s * c.kx1), Math.max(s * c.kx0, s * c.kx1), 0, 1.0, za + 0.15, zz - 0.15, { edge: true });
            K.seat('seat', s * c.sx, zc);                                    // the stallholder, behind its counter
            K.screen('display_sheet', lo + 0.05, hi - 0.05, 1.7, 2.2, za + 0.08);   // the banner: what this stall offers
            K.sign(row + c.n, s * (c.x0 + c.x1) / 2, 2.32, za + 0.08);
          }
          // the spine behind both cells: a shelf, or sealed crates in the swap and parts block
          if (swap) {
            for (const q of [0, 1]) {
              const zq = za + 0.2 + q * (cl - 0.4) / 2, zq1 = zq + (cl - 0.4) / 2 - 0.05;
              K.box('cargo_crate', s * xm - 0.25, s * xm + 0.25, 0, 0.55, zq, zq1, { detail: true });
              if (q === 0) K.box('cargo_crate', s * xm - 0.22, s * xm + 0.22, 0.55, 1.05, zq + 0.05, zq1 - 0.05, { detail: true });
            }
          } else {
            K.box('shelf', s * xm - 0.25, s * xm + 0.25, 0, 1.3, za + 0.2, zz - 0.15);
          }
          K.cyl('truss_column', s * xm, za + 0.1, 0.07, 0, 2.3, { band: false });   // carries both banners at this line
        }
        // low glass between the two rows of the block, either side of the spine
        const zmid = zb + cl;
        K.glass('partition', s * xi, zmid, s * (xm - 0.28), zmid, 1.3);
        K.glass('partition', s * (xm + 0.28), zmid, s * xo, zmid, 1.3);
        if (swap) K.sign('SWAP + PARTS', s * xm, 2.55, zb + 0.1);

        // ---- Group storefront along the side wall, beside this block ----
        const n = b + 1 + (s > 0 ? 3 : 0);
        const lo = Math.min(s * xw, s * hw), hi = Math.max(s * xw, s * hw);
        K.mark('floor_marking', [[lo, zb + 0.05], [hi - 0.03, zb + 0.05], [hi - 0.03, zb + BL - 0.05], [lo, zb + BL - 0.05]], { style: 'dash' });
        K.box('kiosk', Math.min(s * xw, s * (xw + 0.5)), Math.max(s * xw, s * (xw + 0.5)), 0, 1.0, zb + 0.15, zb + BL - 0.15, { edge: true });
        for (const f of [0.33, 0.67]) K.seat('seat', s * (hw - 0.95), zb + BL * f);
        K.box('shelf', Math.min(s * (hw - 0.5), s * (hw - 0.05)), Math.max(s * (hw - 0.5), s * (hw - 0.05)), 0, 2.0, zb + 0.2, zb + BL - 0.2);
        K.sideScreen('display_sheet', s, zb + 0.3, zb + BL - 0.3, 2.15, 3.1);    // the storefront's banner, over its shelf
        K.sign('S' + n, s * (xw + 0.25), 1.2, zb + 0.15);
      }
    }
  },
});

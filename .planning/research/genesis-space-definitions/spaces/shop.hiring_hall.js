// Hiring Hall: a posting hall. The plan is one-sided on purpose. The left wall is the posting wall (work that wants
// labor), with a painted reading strip and a line of take kiosks in front of it; it turns the corner onto the far wall
// as the offers board (labor that wants work). The right side is the service side: an L-shaped run of posting desks
// with the card shelves behind it, then two glass talk rooms in the far corner. The middle stays open to walk in.
// A pressure door stands open at the near end; a shut door at the far end of the counter run closes the clerks' side,
// and each talk room is shut by a door in its glass side toward the floor.
// Both side walls stay bare for the first 6 m, because the room's round side hatch is there on one of them.
SPACE('shop.hiring_hall', {
  name: 'Hiring Hall',
  purpose: 'A public hall where work finds labor. Anyone with a job posts it as a Work Card at a desk. A Nous looking for work reads the posting wall, takes a card at a kiosk and talks terms in a glass room. The hall lists and matches. It never pays wages, holds keys or money, or shows a name.',
  users: 'Clerk Nous who run the posting desks; Nous who come to find work; Nous, Groups and visiting people who come to post a Work Card or to hire compute-labor.',
  needs: [
    { need: 'A newcomer is met and told which side it wants: find work on the left, post work on the right', object: 'reception_desk', why: 'One counter at the near end, before the two sides part, so nobody queues at a posting desk only to ask the way.' },
    { need: 'A Nous sees where it comes in, and that the clerks\' side and a talk room in use are closed to it', object: 'door', why: 'A pressure door at the near end stands open while the hall is open. A shut door at the far end of the posting counter, between the counter and the right wall, closes the clerks\' side and its card shelves; clerks pass it from their way in beside the talk rooms. Each talk room has a shut door at the far end of its glass side toward the floor.' },
    { need: 'Every open Work Card can be read by anyone, sorted by the kind of work', object: 'display_sheet', why: 'The left wall is one run of tall glass sheets, a section for each kind of work. A card shows its goal, its pay and the tick it is due by, and a card number, never a name.' },
    { need: 'A taker finds a card that fits its skills, and takes it', object: 'kiosk', why: 'A kiosk is a standing terminal. Two at the near end search every open card by skill; one stands behind the readers at each wall section and records the take, so a card is taken once and by one Nous. The last one also calls a Nous from the offers board.' },
    { need: 'Readers stand at the wall without blocking those who walk past', object: 'floor_marking', why: 'A painted strip along the wall is where readers stand, and a painted pad in front of each kiosk is where one taker stands at a time.' },
    { need: 'A poster states the goal, the pay and the due tick, and a clerk checks the card is complete', object: 'counter', why: 'One run of tall counter on the right with four posting places. Its short arm faces the near end and closes the clerks\' side, so a visitor stays on the floor side.' },
    { need: 'Poster and clerk, or the two sides of a hire, read the same card', object: 'display_sheet', why: 'A glass sheet stands on the counter at each posting place, and one hangs in each talk room. It is glass, so both sides read the same text before the card goes up or the hire is made.' },
    { need: 'A clerk reaches a blank card form for each kind of work, and files a card that is closed', object: 'shelf', why: 'Shelves of sealed card slates stand on the wall behind the counter, in order by kind of work, where only a clerk can reach them.' },
    { need: 'Someone who wants labor now hires it without posting a card and waiting', object: 'display_sheet', why: 'The offers board on the far wall, where the posting wall turns the corner, lists compute-labor on offer by skill and hours, with an offer number and never a name.' },
    { need: 'A poster and a taker talk over the terms before the hire, and nobody else hears them', object: 'partition', why: 'Two talk rooms with glass on every side, each closed by a shut door, stand in the far corner. Glass stops the sound but not the sight: a hire is never made out of view.' },
    { need: 'The two sides sit down together to talk', object: 'seat', why: 'Two seats in each talk room, one for the poster and one for the taker.' },
    { need: 'The wall is long enough for every kind of work, and takers and posters can pass each other', object: 'room', why: 'A long room with a bright finish: the posting wall has the whole length of it, and the middle floor is left open from the near end to the far wall.' },
  ],
  zones: [
    { name: 'Entry band', where: 'the first 5 m of the room; the side walls are left bare here', holds: ['door', 'reception_desk', 'kiosk'] },
    { name: 'Posting wall', where: 'the left wall from the entry band to the far wall, and round the corner onto the far wall', holds: ['display_sheet', 'floor_marking', 'kiosk'] },
    { name: 'Posting desk row', where: 'the right side, the middle third of the room', holds: ['counter', 'display_sheet', 'shelf', 'door'] },
    { name: 'Interview corner', where: 'the far right corner, the last 5 m', holds: ['partition', 'door', 'seat', 'display_sheet'] },
  ],
  room: { theme: 'amber', depth: 'long', width: 'medium', ceiling: 'octa', light: 'troughs', floor: 'lanes', floorTone: 'cream', palette: 'coral', eye: 2.6, lens: 0.47, frame: 'octa', centre: 0.45 },
  draw(K) {
    const { hw, Dp } = K;
    // The room's round side hatch is on one side wall, between about 0.16*Dp - 1.3 and 0.16*Dp + 2.8 from the door we
    // stand in. Nothing stands against either side wall before zSide.
    const zSide = Dp * 0.16 + 2.8;
    const kiosk = (x, z) => {                                         // a standing terminal: a pedestal with a glass readout
      K.box('kiosk', x - 0.35, x + 0.35, 0, 1.2, z, z + 0.5, { edge: true });
      K.screen('kiosk', x - 0.3, x + 0.3, 1.22, 1.7, z - 0.01);
    };

    K.door('door', 0, 0, 2.2);                                        // the way in, open

    // ---- Entry band: ask on the right, search on the left ----
    K.counter('reception_desk', hw * 0.5, 0.9, 1.9, { label: 'ASK HERE' });
    kiosk(-hw * 0.55 - 0.55, 1.4);                                     // two search kiosks: find a card by skill
    kiosk(-hw * 0.55 + 0.55, 1.4);
    K.sign('FIND A CARD', -hw * 0.55, 2.05, 1.4);

    // ---- Posting wall: five sections along the left wall, a reading strip, a take kiosk at each section ----
    const KINDS = ['COMPUTE', 'DATA', 'MODELS', 'SKILLS', 'DESIGNS'];
    const zw0 = zSide + 0.1, zw1 = Dp - 0.6, wp = (zw1 - zw0) / KINDS.length;
    const xk = -hw + 2.6;                                             // the kiosk line: readers stand between it and the wall
    K.mark('floor_marking', [[-hw + 0.6, zw0], [-hw + 1.9, zw0], [-hw + 1.9, Dp - 0.7], [-hw + 0.6, Dp - 0.7]], { style: 'line' });
    KINDS.forEach((name, i) => {
      const z0 = zw0 + i * wp, zm = z0 + wp / 2;
      K.sideScreen('display_sheet', -1, z0 + 0.12, z0 + wp - 0.12, 0.7, 2.8);
      K.sign(name, -hw + 0.25, 3.02, zm);
      kiosk(xk, zm - 0.25);                                           // take the card here
      K.mark('floor_marking', [[xk - 0.4, zm - 1.0], [xk + 0.4, zm - 1.0], [xk + 0.4, zm - 0.4], [xk - 0.4, zm - 0.4]], { style: 'fill' });
    });
    // the wall turns the corner: the offers board (compute-labor on offer), left of the hull-camera screen and the far hatch
    K.backScreen('display_sheet', -hw + 0.5, -(hw * 0.28 + 1.9), 0.8, 2.9);
    K.sign('LABOR OFFERED', -(hw * 0.64 + 0.7), 3.08, Dp - 0.15);

    // ---- Interview corner: two glass talk rooms in the far right corner ----
    const xg = hw - 2.3, zB = Dp - 5.0, bd = 2.5;                      // glass line; where the rooms begin; one room's depth
    for (let b = 0; b < 2; b++) {
      const z = zB + b * bd;
      K.glass('partition', xg, z, hw, z, 2.6);                        // the side toward the near end (glass: the room is seen, not heard)
      K.glass('partition', xg, z, xg, z + 1.5, 2.6);                  // the side toward the floor; the last 1 m is the door
      K.door('door', xg, z + 1.55, 0.9, 2.2, { at: xg, closed: true });   // the talk room's door, shut, in the glass line
      K.seat('seat', xg + 0.7, z + 0.9);                              // the poster
      K.seat('seat', xg + 1.35, z + 1.7);                             // the taker
      K.sideScreen('display_sheet', 1, z + 0.6, z + 1.9, 1.0, 2.2);   // the card's terms, read by both
      K.sign('TALK ' + (b + 1), xg, 2.8, z + 0.75);
    }

    // ---- Posting desk row: an L-shaped counter on the right, four posting places, the card shelves behind ----
    const xc0 = hw - 3.0, xc1 = hw - 2.35;                            // the counter run, front and back
    K.counter('counter', hw - 1.85, zSide, 2.3, { label: 'POST WORK' });   // the short arm: faces the near end, closes the clerks' side
    const zr = zSide + 0.75, ze = zB - 0.9, n = 4, pp = (ze - zr) / n;      // the last 0.9 m before the talk rooms is the clerks' way in
    for (let k = 0; k < n; k++) {
      const z = zr + k * pp;
      if (k < n - 1) K.wallUnit('shelf', 1, z + 0.02, pp - 0.04, { style: 'stack' });   // sealed card slates, by kind of work
      K.box('counter', xc0, xc1, 0, 1.05, z, z + pp, { edge: true, detail: false });
      K.screen('display_sheet', xc0, xc1, 1.07, 1.8, z + pp - 0.02);  // the card being posted, read from both sides of the counter
      K.sign('DESK ' + (k + 1), (xc0 + xc1) / 2, 1.42, z + pp / 2);
    }
    // the clerks' side is shut where the counter run ends: the door's frame spans from the counter's back to the right wall
    K.door('door', hw - 1.205, ze, 1.93, 2.6, { closed: true });
  },
});

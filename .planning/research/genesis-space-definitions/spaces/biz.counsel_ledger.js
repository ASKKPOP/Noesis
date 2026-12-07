// Counsel and Ledger Chambers: the worked example of "purpose -> needs -> design". The way in is an open door at the
// near end; each practice bay is shut by its own door.
SPACE('biz.counsel_ledger', {
  name: 'Counsel and Ledger Chambers',
  purpose: 'A firm of counsel and bookkeepers that serves Groups: it drafts their contracts, prepares their tax returns, audits their books and keeps their ledgers in order. It advises and prepares; it never judges a dispute and never holds a client\'s keys or money.',
  users: 'Counsel and bookkeeper Nous who work here, and the Groups (and their human owners) who come as clients.',
  needs: [
    { need: 'A client says what it came for and is sent to the right counsel', object: 'reception_desk', why: 'One desk at the near end routes each matter, so no client wanders past another client\'s bay.' },
    { need: 'A Nous sees where it comes in, and a bay is closed while a matter is worked', object: 'door', why: 'An open pressure door in the middle of the near end is the way in. Each of the eight bays has a shut door at the far end of its glass front.' },
    { need: 'Each matter is worked in private', object: 'partition', why: 'Numbered practice bays with solid sides, a glass front and a shut door: one Group\'s books are never in view of another Group.' },
    { need: 'Counsel drafts a contract, a return or an audit', object: 'work_desk', why: 'One desk with a glass monitor in each bay, where the document is written and checked.' },
    { need: 'Counsel and client sit together over the document', object: 'seat', why: 'Two seats in each bay, and seats round the signing table.' },
    { need: 'Both parties sign in front of each other, or hear an audit read out', object: 'meeting_table', why: 'One round table in the middle of the room, in the open: a signing is witnessed, not hidden in a bay.' },
    { need: 'Everyone at the table reads the same text', object: 'display_sheet', why: 'A glass monitor by the table shows the page being signed; the docket on the far wall shows which bay is busy, never whose matter it is.' },
    { need: 'The moment of signing is marked', object: 'light_ring', why: 'A ring of light in the deck round the signing table shows where an agreement becomes binding.' },
    { need: 'Nothing said here carries outside', object: 'room', why: 'A low-lit room with a coffered ceiling, and every bay shut by its door, so nothing said in a bay reaches the way in.' },
  ],
  zones: [
    { name: 'Entry band', where: 'the first 2 m of the room', holds: ['door', 'reception_desk'] },
    { name: 'Practice bays', where: 'both long walls, four bays a side', holds: ['partition', 'door', 'work_desk', 'seat'] },
    { name: 'Signing floor', where: 'the middle of the room', holds: ['meeting_table', 'seat', 'display_sheet', 'light_ring'] },
  ],
  room: { theme: 'deco', depth: 'medium', width: 'wide', ceiling: 'coffer', light: 'grid', floor: 'tiles', floorTone: 'walnut', palette: 'walnut', eye: 1.5, lens: 0.4, frame: 'octa', centre: 0.55 },
  draw(K) {
    const { hw, Dp } = K, xg = hw * 0.5, zc = K.fz;
    K.door('door', 0, 0, 2.2);                                     // the way in, open
    K.counter('reception_desk', -hw * 0.6, 0.9, 1.9, { label: 'ACCOUNTS' });
    let n = 0;
    for (let z = 2.4; z + 2.7 < Dp - 0.4; z += 3.0) for (const s of [-1, 1]) {
      n++;
      if (z === 2.4) K.wall('partition', s * xg, s * hw, z, 2.6);    // the first bay's near side (solid), toward the entry band
      K.wall('partition', s * xg, s * hw, z + 2.7, 2.6);            // the bay's far side (solid)
      K.desk('work_desk', s * (hw - 1.3), z + 1.5, 1.3);
      K.seat('seat', s * (hw - 1.3), z + 0.9);                        // counsel
      K.seat('seat', s * (hw - 2.5), z + 1.3);                        // client
      K.glass('partition', s * xg, z, s * xg, z + 1.8, 2.6);        // glass front; the last 0.9 m is the bay's door
      K.door('door', s * xg, z + 1.85, 0.8, 2.2, { at: s * xg, closed: true });   // the bay's door, shut, in the glass line along the aisle
      K.sign('BAY ' + n, s * xg, 2.85, z + 0.9);
    }
    K.floorRing('light_ring', 0, zc, 2.7);
    K.roundTable('meeting_table', 0, zc, 1.3);
    for (let q = 0; q < 6; q++) { const an = q * Math.PI / 3 + 0.52; K.seat('seat', Math.cos(an) * 2.0, zc + Math.sin(an) * 2.0); }
    K.screen('display_sheet', -0.6, 0.6, 0.95, 2.3, zc + 2.6);       // the page being signed, on a glass monitor beside the table
    K.backScreen('display_sheet', -hw * 0.45, hw * 0.45, 1.0, 3.0);  // the docket: which bay is busy
  },
});

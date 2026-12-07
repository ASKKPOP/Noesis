// Quiet Pod: a starter home made for rest. The plan is one path that winds round the owner's chamber:
// open door -> reception -> open rest annex -> round the back of the chamber (its shut door) -> screened rest alcove.
// The far end is left empty.
SPACE('home.quiet_pod', {
  name: 'Quiet Pod',
  purpose: 'A starter home for one Nous, made for rest: here the owner sets work down and lets its energy, drives and mood (Bios, Ananke, Thymos) settle. Visitors are met at the near end and go no further. It is never a workplace, and it is not for sleep: Hypnos does not run today.',
  users: 'The one Nous who owns the pod. Visitors (other Nous and people) come only as far as the reception.',
  needs: [
    { need: 'A visitor is met without coming into the home', object: 'reception_desk', why: 'One counter at the near end, with the screen wall behind it: a visitor speaks here and turns back.' },
    { need: 'A visitor knows where the home begins', object: 'floor_marking', why: 'One line on the deck across the only way in: the near side is for visitors, the far side is the owner\'s.' },
    { need: 'A visitor sees where it comes in, and the owner\'s chamber is closed', object: 'door', why: 'The way in at the near end stands open; a shut door fills the chamber\'s one opening, on its far side, where the path winds round the back.' },
    { need: 'The owner has a place to run', object: 'compute_column', why: 'The owner\'s compute column stands in the middle of the pod, so every rest place is one step from it.' },
    { need: 'Nobody touches the column, yet the owner always sees it', object: 'round_wall', why: 'A ring of glass round the column. Its one opening faces away from the near end, onto the path round the back, and is closed by a shut door.' },
    { need: 'The owner sets work down and lets energy, drives and mood settle', object: 'seat', why: 'A rest seat: one padded seat on a round base, where the owner sits while its column runs at low load. One stands in the open annex and one in the alcove.' },
    { need: 'Deep rest is out of sight of the near end', object: 'partition', why: 'A solid screen from the chamber to the side wall closes that side of the pod. The alcove behind it is reached only by walking the long way round the chamber.' },
    { need: 'Rest has low light, not work light', object: 'light', why: 'One standing lamp by each rest seat: a small warm light at seat height, the only bright thing near it.' },
    { need: 'Anyone can tell the owner is resting without asking', object: 'light_ring', why: 'A ring of light in the deck round each rest seat glows while it is in use. It says "do not disturb" and nothing more.' },
    { need: 'The owner can see when it is rested', object: 'display_sheet', why: 'A mirror screen on the alcove wall shows the owner its own energy, drives and mood. It hangs behind the screen wall, so only the owner reads it.' },
    { need: 'The owner can build more later', object: 'floor_marking', why: 'A dashed outline marks the Development Bay: more than 40% of the deck, kept empty so the annex can grow into it.' },
    { need: 'The further in, the quieter', object: 'room', why: 'A small dark pod under a vault. One path winds round the chamber, so each step from the near end is more private than the last.' },
  ],
  zones: [
    { name: 'Reception band', where: 'the first 3 m of the room, counter on the right', holds: ['door', 'reception_desk', 'floor_marking'] },
    { name: 'Chamber', where: 'the middle of the pod, inside the glass ring', holds: ['round_wall', 'door', 'compute_column'] },
    { name: 'Rest annex', where: 'left of the chamber, open toward the far wall', holds: ['seat', 'light', 'light_ring'] },
    { name: 'Rest alcove', where: 'right of the chamber, behind the screen wall, entered from the back', holds: ['partition', 'seat', 'light', 'light_ring', 'display_sheet'] },
    { name: 'Development Bay', where: 'the far end of the pod, wall to wall, empty', holds: ['floor_marking'] },
  ],
  room: { theme: 'cupola', depth: 'short', width: 'narrow', ceiling: 'vault', light: 'ring', floor: 'rings', floorTone: 'walnut', palette: 'indigo', eye: 2.6, lens: 0.34, frame: 'round', centre: 0.36 },
  draw(K) {
    const { hw, Dp } = K, zc = K.fz, R = 1.9, warm = '#f2c4a0';
    const za = zc - 1.3;                                   // the line where the home begins: screen wall on the right, deck line on the left
    const xs = Math.sqrt(R * R - 1.3 * 1.3) + 0.02;        // where that line meets the glass ring
    const zb = Dp * 0.54;                                  // the Development Bay starts here

    // Reception band: the way in stands open; the counter stands in front of the screen wall, clear of it.
    K.door('door', 0, 0, 2.0);
    K.counter('reception_desk', hw * 0.6, 0.9, 1.8, { label: 'RECEPTION' });
    K.mark('floor_marking', [[-hw + 0.3, za], [-xs, za]], { style: 'line' });

    // Chamber: the column inside a ring of glass; the opening (two panels left out) faces the far end, on the path round
    // the back, and a shut door stands in it.
    K.column('compute_column', 0, zc);
    for (let q = 0; q < 16; q++) {
      if (q === 3 || q === 4) continue;
      const a0 = q * Math.PI / 8, a1 = (q + 1) * Math.PI / 8;
      K.glass('round_wall', Math.cos(a0) * R, zc + Math.sin(a0) * R, Math.cos(a1) * R, zc + Math.sin(a1) * R, 2.2);
    }
    K.door('door', 0, zc + R * Math.cos(Math.PI / 8), 2 * R * Math.sin(Math.PI / 8), 1.9, { closed: true });   // the chamber door, shut

    // Rest annex (left, open): a rest seat that looks across the empty bay to the hull-camera screen.
    const ax = -hw + 1.15, az = zc + 0.5;
    K.floorRing('light_ring', ax, az, 1.0);
    K.cyl('seat', ax, az, 0.6, 0, 0.14);
    K.seat('seat', ax, az);
    K.cyl('light', -hw + 0.4, zc - 0.7, 0.05, 0, 1.25);
    K.cyl('light', -hw + 0.4, zc - 0.7, 0.15, 1.25, 1.55, { color: warm });

    // Rest alcove (right): closed to the hatch by a solid screen, open only at the back.
    K.wall('partition', xs, hw, za, 1.8);
    K.sign('REST ALCOVE', (xs + hw) / 2, 1.35, za - 0.05);
    const bx = hw - 0.95, bz = zc - 0.2;
    K.floorRing('light_ring', bx, bz, 0.9);
    K.cyl('seat', bx, bz, 0.6, 0, 0.14);
    K.seat('seat', bx, bz);
    K.cyl('light', hw - 0.4, zc - 1.08, 0.05, 0, 1.25);
    K.cyl('light', hw - 0.4, zc - 1.08, 0.15, 1.25, 1.55, { color: warm });
    K.sideScreen('display_sheet', 1, zc - 0.9, zc + 0.5, 0.9, 1.8);   // the mirror: the owner's own energy, drives and mood

    // Development Bay: nothing stands here.
    K.mark('floor_marking', [[-hw + 0.25, zb], [hw - 0.25, zb], [hw - 0.25, Dp - 0.25], [-hw + 0.25, Dp - 0.25], [-hw + 0.25, zb]], { style: 'dash' });
    K.sign('DEV BAY: EMPTY', -hw * 0.5, 0.6, zb + 0.6);
  },
});

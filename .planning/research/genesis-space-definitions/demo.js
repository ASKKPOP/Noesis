// Demo renderer for Genesis space definitions. Draws every parcel's outer shell (isometric) and interior plan
// from its definition only: archetype, shell params and seed. Nothing here is live Grid data.
(function () {
  const D = window.SPACE_DATA, DEFS = D.defs, ARCH = D.archetypes;
  const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  function fnv(s) { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h >>> 0; }
  const rnd = (d, k) => fnv('genesis:' + d.parcel + ':demo:' + k + ':' + d.seed.salt) / 4294967295;
  const PAL = { light: '#c9cdd4', white: '#eceae4', frame: '#9aa1ab', mid: '#8a919c', dark: '#6d737c', deep: '#4a5058', mach: '#3a3f46', black: '#2a2f34', cyan: '#5fd4e6', edge: '#6fd8ff', red: '#ff5040' };
  const TONE = { '3000K': '#ffcf8a', '4000K': '#ffe2b8', '5000K': '#f1f4ff' };
  const shade = (hex, f) => { const n = parseInt(hex.slice(1), 16); let r = n >> 16, g = (n >> 8) & 255, b = n & 255; r = Math.min(255, r * f) | 0; g = Math.min(255, g * f) | 0; b = Math.min(255, b * f) | 0; return 'rgb(' + r + ',' + g + ',' + b + ')'; };

  // isometric camera: x along the wing, y across, z up (out of the hull)
  function cam(ctx, s, ox, oy) { return (x, y, z) => [ox + (x - y) * 0.866 * s, oy + (x + y) * 0.5 * s - z * s]; }
  function poly(ctx, P, pts, fill, stroke) { ctx.beginPath(); pts.forEach((p, i) => { const q = P(p[0], p[1], p[2]); i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]); }); ctx.closePath(); if (fill) { ctx.fillStyle = fill; ctx.fill(); } if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 0.6; ctx.stroke(); } }
  function line(ctx, P, a, b, col, w) { const p = P(...a), q = P(...b); ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); ctx.strokeStyle = col; ctx.lineWidth = w || 0.8; ctx.stroke(); }
  // a block with an optional chamfer on its top edges; draws top, +x face, +y face (the visible ones)
  function block(ctx, P, b, col, c, detail) {
    const { x0, x1, y0, y1, z0, z1 } = b; c = Math.min(c || 0, (x1 - x0) / 3, (y1 - y0) / 3, (z1 - z0) / 2);
    poly(ctx, P, [[x1, y0, z0], [x1, y1, z0], [x1, y1, z1 - c], [x1, y0, z1 - c]], shade(col, 0.78), 'rgba(0,0,0,.35)');
    poly(ctx, P, [[x0, y1, z0], [x1, y1, z0], [x1, y1, z1 - c], [x0, y1, z1 - c]], shade(col, 0.62), 'rgba(0,0,0,.35)');
    if (c > 0) {
      poly(ctx, P, [[x1, y0, z1 - c], [x1, y1, z1 - c], [x1 - c, y1 - c, z1], [x1 - c, y0 + c, z1]], shade(col, 0.95), 'rgba(0,0,0,.3)');
      poly(ctx, P, [[x0, y1, z1 - c], [x1, y1, z1 - c], [x1 - c, y1 - c, z1], [x0 + c, y1 - c, z1]], shade(col, 0.82), 'rgba(0,0,0,.3)');
    }
    poly(ctx, P, [[x0 + c, y0 + c, z1], [x1 - c, y0 + c, z1], [x1 - c, y1 - c, z1], [x0 + c, y1 - c, z1]], shade(col, 1.08), 'rgba(0,0,0,.3)');
    if (detail) detail(b, c);
  }

  // the shell kit, placed by the definition's seed: blocks on the deck band, plates, vents, windows, masts, hatch, plate
  function shellParts(d) {
    const v = d.shell, L = d.volume.length, W = 40, parts = [];
    const mix = v.shellMix, n = mix === 'rib-heavy' ? 3 + Math.floor(rnd(d, 'n') * 3) : 2 + Math.floor(rnd(d, 'n') * 3);
    let x = 1.5;
    for (let i = 0; i < n && x < L - 4; i++) {
      const bl = Math.min(L - 1.5 - x, (L - 3) / n * (0.6 + 0.35 * rnd(d, 'l' + i)));
      const bw = (mix === 'plate-octa' ? 12 : 9) + 14 * rnd(d, 'w' + i), by = 2 + (W - 4 - bw) * rnd(d, 'y' + i);
      const h = (d.zoneKind === 'home' ? 5 : d.wing === 'F' ? 9 : 7) + 7 * rnd(d, 'h' + i);
      parts.push({ t: 'block', x0: x, x1: x + bl, y0: by, y1: by + bw, z0: 0.6, z1: 0.6 + h, i });
      x += bl + 1.5 + 2 * rnd(d, 'g' + i);
    }
    return parts;
  }
  // The parcel as it really is: a section of its wing's curved hull, in orbit (no ground, no Earth beneath).
  // Its own face is the one turned to the viewer: deck 1 owns the outer (floor-side) face, deck 3 the inner face
  // toward the hub, deck 2 the long side wall. The hull runs on past it on both sides, curving away into space.
  const HULL_T = 17.5, RING_R = 224;
  function stars(ctx, d, Wc, Hc, big) {
    const g = ctx.createRadialGradient(Wc * 0.7, Hc * 0.2, 0, Wc * 0.7, Hc * 0.2, Wc); g.addColorStop(0, '#10141d'); g.addColorStop(1, '#03050a');
    ctx.fillStyle = g; ctx.fillRect(0, 0, Wc, Hc);
    const n = big ? 260 : 70;
    for (let i = 0; i < n; i++) { const x = rnd(d, 'sx' + i) * Wc, y = rnd(d, 'sy' + i) * Hc, b = rnd(d, 'sb' + i); ctx.fillStyle = 'rgba(220,230,255,' + (0.25 + 0.6 * b * b) + ')'; ctx.fillRect(x, y, b > 0.92 ? 2 : 1, b > 0.92 ? 2 : 1); }
  }
  function drawShell(cv, d, big) {
    const ctx = cv.getContext('2d'), Wc = cv.width, Hc = cv.height, v = d.shell, L = d.volume.length, W = 40, acc = v.accentHex;
    ctx.clearRect(0, 0, Wc, Hc); stars(ctx, d, Wc, Hc, big);
    const deck = Number(d.parcel.slice(-1)), side = deck === 2;
    // curved frame: s along the wing (0 = parcel start), y across (0..40), z out of the face (+ toward the viewer)
    const kappa = deck === 1 ? -1 : 1;               // outer face is convex (curves away), inner face concave
    const span = L * (big ? 0.75 : 0.6);
    const sc = L / 2;
    function curve(s, y, z) {
      const th = (s - sc) / RING_R;
      if (kappa > 0) { const r = RING_R - z; return [sc + r * Math.sin(th), y, RING_R - r * Math.cos(th)]; }
      const r = RING_R + z; return [sc + r * Math.sin(th), y, r * Math.cos(th) - RING_R];
    }
    const tot = L + 2 * span;
    const k = Math.min(Wc / ((tot + W) * 0.866 + 6), Hc / ((tot + W) * 0.5 + 40)) * (big ? 1.05 : 1.0);
    const ox = Wc / 2 - (sc - W / 2) * 0.866 * k, oy = Hc / 2 - (sc + W / 2) * 0.5 * k + (side ? 2 : 6) * k;
    const iso = (X, Y, Z) => [ox + (X - Y) * 0.866 * k, oy + (X + Y) * 0.5 * k - Z * k];
    const P = (x, y, z) => { const p = curve(x, y, z); return iso(p[0], p[1], p[2]); };
    // the hull: segments from far to near. Seen face: the parcel's own (outer, inner, or for deck 2 the side wall,
    // turned toward the viewer). Armour plates alternate (ref 1); deck louvre bands run along the side wall (D-V3-50: no windows).
    const FW = side ? HULL_T : W, TH = side ? W : HULL_T;   // width of the seen face, and the hull's depth behind it
    const seg = 3.5, s0 = -span, s1 = L + span;
    const bandY = dk => [2 + 4.5 * (dk - 1), 2 + 4.5 * dk];                     // deck bands across the side wall
    const bandZ = dk => { const top = deck === 1 ? [1, 2, 3] : [3, 2, 1]; const i = top.indexOf(dk); return [-2 - 4.5 * (i + 1), -2 - 4.5 * i]; };
    for (let s = s0; s < s1; s += seg) {
      const e = Math.min(s1, s + seg), mine = s >= -0.01 && e <= L + 0.01, fade = mine ? 1 : 0.55;
      const plate = Math.round(s / seg) % 2 ? '#5d636c' : '#7d848e';
      poly(ctx, P, [[s, 0, 0], [e, 0, 0], [e, FW, 0], [s, FW, 0]], shade(side ? '#5d6572' : plate, (mine ? 1.05 : 0.62) * fade), 'rgba(0,0,0,.35)');
      poly(ctx, P, [[s, FW, -TH], [e, FW, -TH], [e, FW, 0], [s, FW, 0]], shade(side ? plate : '#5d6572', 0.6 * fade), 'rgba(0,0,0,.4)');
      for (const dk of [1, 2, 3]) {
        const own = mine && dk === deck;
        if (side) { // louvre slats on the seen side wall, one band per deck (cyan when the slat is lit)
          const [ya, yb] = bandY(dk), ym = (ya + yb) / 2;
          if (own) poly(ctx, P, [[s, ya, 0.01], [e, ya, 0.01], [e, yb, 0.01], [s, yb, 0.01]], 'rgba(111,216,255,.10)');
          for (let w = s + 0.6; w < e - 0.4; w += 1.2) { const on = rnd(d, 'hw' + Math.round(w * 10) + dk) < (own ? 0.85 : 0.35); poly(ctx, P, [[w - 0.2, ym - 0.15, 0.02], [w + 0.8, ym - 0.15, 0.02], [w + 0.8, ym + 0.15, 0.02], [w - 0.2, ym + 0.15, 0.02]], on ? 'rgba(111,216,255,.7)' : '#1b2633'); }
          line(ctx, P, [s, ya, 0.03], [e, ya, 0.03], 'rgba(0,0,0,.45)', 0.6);
        } else {
          const [za, zb] = bandZ(dk), zm = (za + zb) / 2;
          for (let w = s + 0.6; w < e - 0.4; w += 1.2) { const on = rnd(d, 'hw' + Math.round(w * 10) + dk) < (own ? 0.8 : 0.35); poly(ctx, P, [[w - 0.2, FW + 0.02, zm - 0.15], [w + 0.8, FW + 0.02, zm - 0.15], [w + 0.8, FW + 0.02, zm + 0.15], [w - 0.2, FW + 0.02, zm + 0.15]], on ? 'rgba(111,216,255,.7)' : '#1b2633'); }
          line(ctx, P, [s, FW + 0.03, za], [e, FW + 0.03, za], 'rgba(0,0,0,.45)', 0.6);
        }
      }
    }
    poly(ctx, P, [[s1, 0, 0], [s1, FW, 0], [s1, FW, -TH], [s1, 0, -TH]], '#2a2f34', 'rgba(111,216,255,.25)');
    const edgeW = big ? 1.8 : 1.1;
    const edge = (a, b) => { if (v.edgeLight === 'dashed') for (let x = 0; x < L; x += 3) line(ctx, P, [x, ...a], [Math.min(L, x + 1.8), ...a], PAL.edge, edgeW); else line(ctx, P, [0, ...a], [L, ...a], PAL.edge, edgeW); if (v.edgeLight === 'double') line(ctx, P, [0, ...b], [L, ...b], PAL.edge, edgeW * 0.7); };
    if (side) {
      // deck 2 owns its band of the side wall: edge lights, hatch, masts standing out, beacon, painted code
      const [ya, yb] = bandY(2), ym = (ya + yb) / 2, hx = L * v.hatchOffsetPct / 100;
      edge([yb, 0.04], [ya, 0.04]); line(ctx, P, [0, ya, 0.04], [0, yb, 0.04], acc, edgeW); line(ctx, P, [L, ya, 0.04], [L, yb, 0.04], acc, edgeW);
      poly(ctx, P, [[hx - 1.4, ym - 1.4, 0.05], [hx + 1.4, ym - 1.4, 0.05], [hx + 1.4, ym + 1.4, 0.05], [hx - 1.4, ym + 1.4, 0.05]], PAL.mach, acc);
      for (let m = 0; m < Math.max(1, v.antennas); m++) { const ax = L * (0.15 + 0.7 * rnd(d, 'ax' + m)), h = 7 + 8 * rnd(d, 'ah' + m); line(ctx, P, [ax, ym, 0], [ax, ym, h], '#d7dadd', big ? 1.8 : 1); [0.5, 0.75].forEach(f => line(ctx, P, [ax - 1, ym, h * f], [ax + 1, ym, h * f], '#d7dadd', 0.8)); const t = P(ax, ym, h); ctx.fillStyle = PAL.red; ctx.beginPath(); ctx.arc(t[0], t[1], big ? 2.6 : 1.5, 0, 7); ctx.fill(); }
      if (v.beacon) glow(ctx, P(L - 2, ym, 0.6), acc, big);
      code(ctx, P(L * 0.05, yb - 0.6, 0.05), d, acc, big);
      return;
    }
    edge([W, 0.03], [W - 0.8, 0.03]); line(ctx, P, [0, 0, 0.03], [0, W, 0.03], acc, edgeW); line(ctx, P, [L, 0, 0.03], [L, W, 0.03], acc, edgeW);
    // cable bundles along the far band (ref 1), clamps every 3 m
    const nb = 2 + (v.ventPattern % 3);
    for (let i = 0; i < nb; i++) line(ctx, P, [0.5, 1.2 + i * 0.7, 0.35], [L - 0.5, 1.2 + i * 0.7, 0.35], PAL.white, big ? 2 : 1.1);
    for (let x = 2; x < L; x += 3) line(ctx, P, [x, 0.9, 0.5], [x, 1.2 + nb * 0.7, 0.5], PAL.mach, big ? 2.4 : 1.4);
    // truss cage (outer face only)
    if (v.shellMix === 'truss-cage') { const zc = 10; for (let x = 0; x <= L; x += 8) { line(ctx, P, [x, 1, 0], [x, 1, zc], PAL.frame, 1); line(ctx, P, [x, W - 1, 0], [x, W - 1, zc], PAL.frame, 1); line(ctx, P, [x, 1, zc], [x, W - 1, zc], PAL.frame, 0.8); if (x + 8 <= L) { line(ctx, P, [x, 1, 0], [x + 8, 1, zc], 'rgba(154,161,171,.6)', 0.6); line(ctx, P, [x, 1, zc], [x + 8, 1, zc], PAL.frame, 0.8); line(ctx, P, [x, W - 1, zc], [x + 8, W - 1, zc], PAL.frame, 0.8); } } }
    // painted parcel code on the face (ref 4), and the hatch
    code(ctx, P(L * 0.05, W - 4, 0.05), d, acc, big);
    const hx = L * v.hatchOffsetPct / 100; poly(ctx, P, [[hx - 1.6, W - 3.6, 0.05], [hx + 1.6, W - 3.6, 0.05], [hx + 1.6, W - 0.4, 0.05], [hx - 1.6, W - 0.4, 0.05]], PAL.mach, acc);
    // modules, far to near: armour (ref 1), inset boxes (ref 2), ribs; each follows the hull's curve
    shellParts(d).sort((a, b) => (a.x0 + a.y0) - (b.x0 + b.y0)).forEach(b => {
      const dark = v.shellMix === 'plate-octa' && b.i % 2 === 0;
      const tone = dark ? '#3a3f46' : v.shellMix === 'box-inset' || d.wing === 'D' ? '#c9cdd4' : '#9aa1ab';
      const chamf = v.shellMix === 'plate-octa' ? 2.4 : v.shellMix === 'box-inset' ? 1.0 : 0.4;
      block(ctx, P, b, tone, chamf, (bb, c) => { faceDetail(ctx, P, d, bb, c, big); armour(ctx, P, d, bb, c, big, dark); });
      roofPlant(ctx, P, d, b, chamf, big);
    });
    for (let m = 0; m < v.antennas; m++) { const ax = L * (0.2 + 0.6 * rnd(d, 'ax' + m)), ay = 3 + 4 * m, h = 6 + 8 * rnd(d, 'ah' + m); line(ctx, P, [ax, ay, 0], [ax, ay, h], '#d7dadd', big ? 1.6 : 1); [0.55, 0.8].forEach(f => line(ctx, P, [ax - 1, ay, h * f], [ax + 1, ay, h * f], '#d7dadd', 0.8)); const t = P(ax, ay, h); ctx.fillStyle = PAL.red; ctx.beginPath(); ctx.arc(t[0], t[1], big ? 2.6 : 1.6, 0, 7); ctx.fill(); }
    if (v.beacon) glow(ctx, P(L - 3, 3, 3), acc, big);
  }
  function glow(ctx, t, acc, big) { const r = big ? 14 : 8, rg = ctx.createRadialGradient(t[0], t[1], 0, t[0], t[1], r); rg.addColorStop(0, acc); rg.addColorStop(1, 'rgba(0,0,0,0)'); ctx.fillStyle = rg; ctx.beginPath(); ctx.arc(t[0], t[1], r, 0, 7); ctx.fill(); }
  function code(ctx, p, d, acc, big) { ctx.save(); ctx.font = '600 ' + (big ? 13 : 8) + 'px ui-monospace,monospace'; ctx.fillStyle = 'rgba(236,234,228,.9)'; ctx.fillText(d.parcel, p[0], p[1]); ctx.fillStyle = acc; ctx.fillRect(p[0] - (big ? 6 : 4), p[1] - (big ? 10 : 7), big ? 3 : 2, big ? 10 : 7); ctx.restore(); }
  // ref 1: chamfer edges lit as thin strips, and a lit hex grille panel on the top of armour modules
  function armour(ctx, P, d, b, c, big, dark) {
    const { x0, x1, y0, y1, z1 } = b, strip = dark ? '#bff4fb' : 'rgba(111,216,255,.8)';
    line(ctx, P, [x1, y0 + c, z1 - c * 0.15], [x1, y1 - c, z1 - c * 0.15], strip, big ? 1.4 : 0.8);
    line(ctx, P, [x0 + c, y1, z1 - c * 0.15], [x1 - c, y1, z1 - c * 0.15], strip, big ? 1.4 : 0.8);
    if (d.shell.shellMix !== 'plate-octa') return;
    const gx0 = x0 + c + 0.8, gx1 = Math.min(x1 - c - 0.8, gx0 + 5), gy0 = y0 + c + 0.8, gy1 = Math.min(y1 - c - 0.8, gy0 + 3);
    if (gx1 - gx0 < 1.5 || gy1 - gy0 < 1) return;
    poly(ctx, P, [[gx0, gy0, z1 + 0.02], [gx1, gy0, z1 + 0.02], [gx1, gy1, z1 + 0.02], [gx0, gy1, z1 + 0.02]], '#1a1f26', strip);
    for (let x = gx0 + 0.5; x < gx1 - 0.3; x += 0.7) for (let y = gy0 + 0.45; y < gy1 - 0.3; y += 0.6) { const q = P(x, y, z1 + 0.03); ctx.fillStyle = 'rgba(95,212,230,.75)'; ctx.fillRect(q[0], q[1], big ? 2 : 1, big ? 1.5 : 1); }
  }
  // roof: equipment plinths (ref 1 greebles), and on workshops / plant rooms a round fan housing with a yellow rim (ref 2)
  function roofPlant(ctx, P, d, b, c, big) {
    const { x0, x1, y0, y1, z1 } = b, n = 1 + Math.floor(rnd(d, 'rp' + b.i) * 4);
    const fan = (d.wing === 'E' || d.wing === 'F') && b.i === 0;
    for (let k = 0; k < n; k++) {
      const l = 1 + 2 * rnd(d, 'rl' + b.i + k), w = 1 + 1.8 * rnd(d, 'rw' + b.i + k), h = 0.6 + 1.4 * rnd(d, 'rh' + b.i + k);
      const px = x0 + c + 0.6 + (x1 - x0 - 2 * c - 1.2 - l) * rnd(d, 'rx' + b.i + k), py = y0 + c + 0.6 + (y1 - y0 - 2 * c - 1.2 - w) * rnd(d, 'ry' + b.i + k);
      if (px < x0 || py < y0) continue;
      block(ctx, P, { x0: px, x1: px + l, y0: py, y1: py + w, z0: z1, z1: z1 + h }, k % 2 ? PAL.mach : PAL.frame, 0.15);
    }
    if (fan) { const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, r = Math.min(x1 - x0, y1 - y0) * 0.28; ctx.save();
      const ring = (rr, col, w) => { ctx.beginPath(); for (let t = 0; t <= 32; t++) { const a = t / 32 * Math.PI * 2, q = P(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr, z1 + 0.3); t ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]); } ctx.strokeStyle = col; ctx.lineWidth = w; ctx.stroke(); };
      ctx.beginPath(); for (let t = 0; t <= 32; t++) { const a = t / 32 * Math.PI * 2, q = P(cx + Math.cos(a) * r, cy + Math.sin(a) * r, z1 + 0.3); t ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]); } ctx.fillStyle = '#15191f'; ctx.fill();
      for (let t = 0; t < 12; t++) { const a = t / 12 * Math.PI * 2; line(ctx, P, [cx, cy, z1 + 0.3], [cx + Math.cos(a) * r * 0.92, cy + Math.sin(a) * r * 0.92, z1 + 0.3], '#5b636d', big ? 1.2 : 0.7); }
      ring(r, d.shell.accentHex, big ? 2.6 : 1.4); ring(r * 0.18, PAL.mach, big ? 3 : 1.6); ctx.restore(); }
  }
  // per-face detail: panel lines, accent trim band, louvres at the definition's pitch, hex vents lit cyan, status pips
  function faceDetail(ctx, P, d, b, c, big) {
    const v = d.shell, { x0, x1, y0, y1, z0, z1 } = b, h = z1 - z0, acc = v.accentHex;
    // accent trim band below the parapet on both visible faces
    poly(ctx, P, [[x1, y0, z1 - c - 0.9], [x1, y1, z1 - c - 0.9], [x1, y1, z1 - c - 0.5], [x1, y0, z1 - c - 0.5]], acc);
    poly(ctx, P, [[x0, y1, z1 - c - 0.9], [x1, y1, z1 - c - 0.9], [x1, y1, z1 - c - 0.5], [x0, y1, z1 - c - 0.5]], shade(acc, 0.8));
    if (v.shellMix === 'plate-octa') for (let zz = z0 + 0.4, k = 0; zz < z1 - c - 1.2; zz += 2.2, k++) poly(ctx, P, [[x1 + 0.005, y0 + 0.3, zz], [x1 + 0.005, y1 - 0.3, zz], [x1 + 0.005, y1 - 0.3, zz + 1.8], [x1 + 0.005, y0 + 0.3, zz + 1.8]], k % 2 ? 'rgba(74,80,88,.55)' : 'rgba(236,234,228,.12)');
    if (v.shellMix === 'rib-heavy') for (let yy = y0 + 1; yy < y1; yy += 2.4) poly(ctx, P, [[x1 + 0.3, yy, z0], [x1 + 0.3, yy + 0.4, z0], [x1 + 0.3, yy + 0.4, z1 - c], [x1 + 0.3, yy, z1 - c]], PAL.frame);
    // panel seams
    for (let yy = y0 + 3.2; yy < y1 - 0.5; yy += 3.2) line(ctx, P, [x1, yy, z0], [x1, yy, z1 - c - 0.9], 'rgba(0,0,0,.25)', 0.5);
    for (let xx = x0 + 3.2; xx < x1 - 0.5; xx += 3.2) line(ctx, P, [xx, y1, z0], [xx, y1, z1 - c - 0.9], 'rgba(0,0,0,.25)', 0.5);
    // module bays on the +y face (ref 1, ref 2): recessed dark panels in a rhythm set by the definition's pitch, each
    // with a thin light strip along its top edge (the light tone) and, on some, a lit hex grille; no house windows
    const tone = TONE[v.lightTone] || '#ffd9a0', lit = d.zoneKind === 'home' ? 0.5 : 0.75, bay = Math.max(2.6, v.windowPitch * 1.6);
    for (let zz = z0 + 0.9; zz < z1 - c - 2.2; zz += 3.2) for (let xx = x0 + 0.6; xx < x1 - bay + 0.2; xx += bay) {
      const bw = bay - 0.5, on = rnd(d, 'bay' + Math.round(xx * 10) + ':' + Math.round(zz)) < lit;
      poly(ctx, P, [[xx, y1 + 0.01, zz], [xx + bw, y1 + 0.01, zz], [xx + bw, y1 + 0.01, zz + 2.0], [xx, y1 + 0.01, zz + 2.0]], '#1e2329', 'rgba(255,255,255,.18)');
      if (on) line(ctx, P, [xx + 0.15, y1 + 0.02, zz + 1.85], [xx + bw - 0.15, y1 + 0.02, zz + 1.85], tone, big ? 1.6 : 0.9);
      if (rnd(d, 'grl' + Math.round(xx * 10) + ':' + Math.round(zz)) < 0.45) for (let gx = xx + 0.4; gx < xx + bw - 0.3; gx += 0.55) for (let gz = zz + 0.4; gz < zz + 1.5; gz += 0.45) { const q = P(gx, y1 + 0.03, gz); ctx.fillStyle = 'rgba(95,212,230,.7)'; ctx.fillRect(q[0], q[1], big ? 1.6 : 1, big ? 1.2 : 1); }
      for (let k = 1; k < v.windowSplit; k++) line(ctx, P, [xx + bw * k / v.windowSplit, y1 + 0.02, zz], [xx + bw * k / v.windowSplit, y1 + 0.02, zz + 2.0], 'rgba(255,255,255,.12)', 0.5);
    }
    // hex vents on the +x face: pattern 0-5 sets count and arrangement
    const nv = 1 + (v.ventPattern % 3), rows = v.ventPattern >= 3 ? 2 : 1;
    for (let r = 0; r < rows; r++) for (let k = 0; k < nv; k++) {
      const cy = y0 + (y1 - y0) * (k + 1) / (nv + 1), cz = z0 + h * (rows === 1 ? 0.45 : 0.3 + 0.35 * r);
      poly(ctx, P, [[x1 + 0.01, cy - 1.2, cz - 0.8], [x1 + 0.01, cy + 1.2, cz - 0.8], [x1 + 0.01, cy + 1.2, cz + 0.8], [x1 + 0.01, cy - 1.2, cz + 0.8]], PAL.mach);
      for (let a = -1; a <= 1; a++) for (let bz = 0; bz < 2; bz++) { const q = P(x1 + 0.02, cy + a * 0.7 + (bz ? 0.35 : 0), cz - 0.35 + bz * 0.7); ctx.fillStyle = PAL.cyan; ctx.globalAlpha = 0.85; ctx.beginPath(); for (let t = 0; t < 6; t++) { const an = t * Math.PI / 3; ctx.lineTo(q[0] + Math.cos(an) * (big ? 2.2 : 1.2), q[1] + Math.sin(an) * (big ? 2.2 : 1.2)); } ctx.fill(); ctx.globalAlpha = 1; }
    }
    // status pips (dark while shell: drawn dim green)
    if (big) for (let k = 0; k < 3; k++) { const q = P(x1 + 0.02, y1 - 1 - k * 0.5, z0 + 1); ctx.fillStyle = 'rgba(95,212,230,.35)'; ctx.fillRect(q[0], q[1], 2, 2); }
  }

  // interior plan, top-down: door at x = 0 centre (never moves), zones by layout variant, mirrorZ flips across z
  function drawPlan(cv, d) {
    const ctx = cv.getContext('2d'), Wc = cv.width, Hc = cv.height, L = d.volume.length, W = 40, a = ARCH[d.archetype];
    ctx.clearRect(0, 0, Wc, Hc); ctx.fillStyle = css('--surface') || '#fff'; ctx.fillRect(0, 0, Wc, Hc);
    const s = Math.min((Wc - 40) / L, (Hc - 40) / W), ox = (Wc - L * s) / 2, oy = (Hc - W * s) / 2;
    const X = x => ox + x * s, Y = z => oy + (d.shell.mirrorZ ? W - z : z) * s;
    ctx.fillStyle = '#eef0f2'; ctx.fillRect(ox, oy, L * s, W * s);
    const zones = a.interiorZones.slice(0, 5), n = zones.length, lv = d.shell.layoutVariant;
    const cols = ['#d7e7f5', '#f5e6d3', '#dfeedd', '#efe0ef', '#f3efd2'];
    let rects = [];
    const entry = Math.min(9, L * 0.18);
    rects.push([0, 0, entry, W, zones[0]]);
    const rest = zones.slice(1), rl = L - entry;
    if (lv === 0) rest.forEach((z, i) => rects.push([entry + rl * i / rest.length, 0, rl / rest.length, W, z]));
    else if (lv === 1) rest.forEach((z, i) => { const half = Math.ceil(rest.length / 2), top = i < half; const k = top ? i : i - half, m = top ? half : rest.length - half; rects.push([entry + rl * k / m, top ? 0 : W / 2, rl / m, W / 2, z]); });
    else rest.forEach((z, i) => rects.push([entry, W * i / rest.length, rl, W / rest.length, z]));
    rects.forEach((r, i) => { ctx.fillStyle = cols[i % 5]; ctx.fillRect(X(r[0]) + 1, Math.min(Y(r[1]), Y(r[1] + r[3])) + 1, r[2] * s - 2, r[3] * s - 2); });
    // home development bay (>= 40% of floor), hazard outline + bay code
    if (d.zoneKind === 'home') { const bw = L * 0.45, bx = L - bw - 1.5; ctx.setLineDash([6, 4]); ctx.strokeStyle = d.shell.accentHex === '#eceae4' ? '#7c838d' : d.shell.accentHex; ctx.lineWidth = 2; ctx.strokeRect(X(bx), Math.min(Y(2), Y(38)), bw * s, 36 * s); ctx.setLineDash([]); ctx.fillStyle = '#4a5058'; ctx.font = '600 11px ui-monospace,monospace'; ctx.fillText('Development bay ' + d.wing + d.section + '-' + d.deck + ' (yours to build)', X(bx) + 6, Math.min(Y(2), Y(38)) + 16); }
    // centre aisle (work zones) and truss column grid
    if (d.zoneKind !== 'home') { ctx.fillStyle = 'rgba(255,255,255,.85)'; ctx.fillRect(X(entry), Y(W / 2) - 0.75 * s, rl * s, 1.5 * s); ctx.strokeStyle = '#9aa1a8'; ctx.setLineDash([4, 4]); ctx.beginPath(); ctx.moveTo(X(entry), Y(W / 2)); ctx.lineTo(X(L), Y(W / 2)); ctx.stroke(); ctx.setLineDash([]); }
    const nx = d.zoneKind === 'home' ? 4 : d.wing === 'F' ? 10 : 6;
    for (let i = 1; i < nx; i++) for (const z of [10, 30]) { ctx.fillStyle = PAL.black; ctx.fillRect(X(L * i / nx) - 3, Y(z) - 3, 6, 6); ctx.fillStyle = PAL.frame; ctx.fillRect(X(L * i / nx) - 3, Y(z) - 3, 2, 2); }
    // door (fixed at x = 0, z = W/2) and windows on the outer wall
    ctx.fillStyle = css('--accent') || '#C96442'; ctx.fillRect(X(0) - 3, Y(W / 2) - 0.9 * s, 6, 1.8 * s);
    ctx.strokeStyle = '#5f86c9'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(X(L * 0.3), Y(W)); ctx.lineTo(X(L * 0.7), Y(W)); ctx.stroke();
    // zone labels
    ctx.fillStyle = '#29261B'; ctx.font = '11px -apple-system,Segoe UI,sans-serif';
    rects.forEach(r => { const words = String(r[4]).split(/\s+/), lines = []; let cur = ''; words.forEach(w => { if ((cur + ' ' + w).length > Math.max(12, r[2] * s / 6.5)) { lines.push(cur); cur = w; } else cur = cur ? cur + ' ' + w : w; }); lines.push(cur); lines.slice(0, 4).forEach((t, k) => ctx.fillText(t, X(r[0]) + 6, Math.min(Y(r[1]), Y(r[1] + r[3])) + 16 + k * 13)); });
    ctx.strokeStyle = '#29261B'; ctx.lineWidth = 1.5; ctx.strokeRect(ox, oy, L * s, W * s);
    ctx.fillStyle = '#6B6A64'; ctx.font = '11px ui-monospace,monospace'; ctx.fillText(L.toFixed(1) + ' m × 40 m · door ◀ · windows ━ · columns ■ · ' + (d.shell.mirrorZ ? 'mirrored' : 'not mirrored') + ' · layout ' + d.shell.layoutVariant, ox, Hc - 8);
  }

  // ---------- the gallery: all 156, grouped by wing, decks as rows ----------
  const host = document.getElementById('gallery'), detail = document.getElementById('detail');
  const WING_NAME = { A: 'Wing A · residential', B: 'Wing B · business', C: 'Wing C · shopping', D: 'Wing D · residential', E: 'Wing E · manufacture', F: 'Wing F · infrastructure' };
  let sel = null;
  const filt = document.getElementById('filter');
  function build() {
    host.innerHTML = '';
    'ABCDEF'.split('').forEach(w => {
      const ds = DEFS.filter(d => d.wing === w); if (!ds.length) return;
      const sec = document.createElement('section'); sec.className = 'wing';
      const h = document.createElement('h3'); h.textContent = WING_NAME[w] + ' · ' + ds.length + ' parcels'; sec.appendChild(h);
      const grid = document.createElement('div'); grid.className = 'cells'; grid.style.gridTemplateColumns = 'repeat(' + Math.max(...ds.map(d => d.section)) + ', minmax(0,1fr))';
      [3, 2, 1].forEach(deck => ds.filter(d => d.deck === deck).sort((a, b) => a.section - b.section).forEach(d => {
        const b = document.createElement('button'); b.className = 'cell'; b.dataset.id = d.parcel; b.title = d.parcel + ' · ' + d.charter.title;
        const c = document.createElement('canvas'); c.width = 180; c.height = 120; b.appendChild(c);
        const t = document.createElement('span'); t.className = 'cap'; t.textContent = d.parcel; b.appendChild(t);
        const n = document.createElement('span'); n.className = 'nm'; n.textContent = ARCH[d.archetype].name; b.appendChild(n);
        b.onclick = () => show(d.parcel, true); grid.appendChild(b); drawShell(c, d, false);
      }));
      sec.appendChild(grid); host.appendChild(sec);
    });
    applyFilter();
  }
  function applyFilter() { const q = (filt.value || '').toLowerCase(); host.querySelectorAll('.cell').forEach(b => { const d = DEFS.find(x => x.parcel === b.dataset.id); const hay = (d.parcel + ' ' + d.charter.title + ' ' + ARCH[d.archetype].name + ' ' + d.zoneName + ' ' + d.shell.shellMix + ' ' + d.shell.accent).toLowerCase(); b.classList.toggle('dim', !!q && !hay.includes(q)); }); }
  filt.oninput = applyFilter;
  function row(k, v) { return '<tr><th>' + k + '</th><td>' + v + '</td></tr>'; }
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  function show(id, scroll) {
    const d = DEFS.find(x => x.parcel === id), a = ARCH[d.archetype], v = d.shell; sel = id;
    host.querySelectorAll('.cell').forEach(b => b.classList.toggle('on', b.dataset.id === id));
    const purpose = String(d.charter.purpose).replace(/,?\s*accent [a-z-]+/gi, '');
    detail.innerHTML = '<div class="dhead"><div><div class="k">' + esc(d.parcel) + ' · ' + esc(d.zoneName) + ' · deck ' + d.deck + ' · section ' + d.section + (d.spokeFoot ? ' · spoke foot' : '') + '</div><h3>' + esc(d.charter.title) + '</h3><p>' + esc(purpose) + '</p></div></div>' +
      '<div class="dgrid"><figure><canvas id="bigShell" width="760" height="420"></canvas><figcaption>Outer shell, in orbit: a section of wing ' + d.wing + '’s hull, seen at ' + ({ 1: 'its outer (floor-side) face', 2: 'its long side wall', 3: 'its inner face, toward the hub' })[d.deck] + '. Shell mix ' + esc(v.shellMix) + ', accent ' + esc(v.accent) + '.</figcaption></figure>' +
      '<figure><canvas id="bigPlan" width="760" height="420"></canvas><figcaption>Interior starter plan (' + esc(a.kindOfSpace) + ')</figcaption></figure></div>' +
      '<div class="dgrid"><table class="kv">' + row('Type', esc(a.name) + ' <span class="muted">(' + esc(d.archetype) + ')</span>') + row('Kind of space', esc(d.charter.kindOfSpace)) + row('Sign', d.charter.sign ? esc(d.charter.sign) : '<span class="muted">none in public (a home)</span>') + row('Zone kind', esc(d.zoneKind)) + row('Land', esc(d.landStatus) + (d.offer ? ' · ' + esc(d.offer) : '')) + row('Size', d.volume.length + ' × ' + d.volume.width + ' × ' + d.volume.height + ' m') + row('Develop', esc(a.develop)) + '</table>' +
      '<table class="kv">' + row('Shell mix', esc(v.shellMix)) + row('Accent', '<span class="sw" style="background:' + v.accentHex + '"></span>' + esc(v.accent)) + row('Light tone', esc(v.lightTone)) + row('Vent pattern', v.ventPattern) + row('Masts · beacon', v.antennas + ' · ' + (v.beacon ? 'yes' : 'no')) + row('Louvres', 'pitch ' + v.windowPitch + ' m, ' + v.windowSplit + ' band' + (v.windowSplit > 1 ? 's' : '')) + row('Edge light', esc(v.edgeLight)) + row('Hatch offset', v.hatchOffsetPct + '%') + row('Layout · mirror · density', v.layoutVariant + ' · ' + (v.mirrorZ ? 'z mirrored' : 'as drawn') + ' · ' + v.density) + row('Seed', 'fnv1a32 genesis:' + esc(d.parcel) + ', salt ' + d.seed.salt) + '</table></div>' +
      '<div class="dgrid"><div><h4>Interior zones</h4><ol>' + a.interiorZones.map(z => '<li>' + esc(z) + '</li>').join('') + '</ol></div><div><h4>Starter parts</h4><ul class="chips">' + a.interiorParts.map(z => '<li>' + esc(z) + '</li>').join('') + '</ul><h4>Shell modules</h4><ul class="chips">' + a.shellModules.map(z => '<li>' + esc(z) + '</li>').join('') + '</ul></div></div>';
    drawShell(document.getElementById('bigShell'), d, true); drawPlan(document.getElementById('bigPlan'), d);
    if (scroll) detail.scrollIntoView({ behavior: 'smooth', block: 'start' });
    history.replaceState(null, '', '#' + id);
  }
  build();
  show((location.hash || '').slice(1) && DEFS.some(d => d.parcel === location.hash.slice(1)) ? location.hash.slice(1) : 'E-06-d2', false);
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => sel && show(sel, false));
})();

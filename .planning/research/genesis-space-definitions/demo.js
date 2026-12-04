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
    for (let y = gy0 + 0.35; y < gy1 - 0.2; y += 0.32) line(ctx, P, [gx0 + 0.3, y, z1 + 0.03], [gx1 - 0.3, y, z1 + 0.03], 'rgba(95,212,230,.45)', big ? 1 : 0.6); // louvre slats, not lit panes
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
      if (rnd(d, 'grl' + Math.round(xx * 10) + ':' + Math.round(zz)) < 0.45) for (let gz = zz + 0.35; gz < zz + 1.6; gz += 0.22) line(ctx, P, [xx + 0.35, y1 + 0.03, gz], [xx + bw - 0.35, y1 + 0.03, gz], 'rgba(95,212,230,.4)', big ? 0.9 : 0.5); // louvre slats, not lit panes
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
    // door (fixed at x = 0, z = W/2) and the hull-camera screen on the outer wall (D-V3-50: no windows)
    ctx.fillStyle = css('--accent') || '#C96442'; ctx.fillRect(X(0) - 3, Y(W / 2) - 0.9 * s, 6, 1.8 * s);
    ctx.strokeStyle = '#2b8fa3'; ctx.lineWidth = 3; ctx.setLineDash([8, 3]); ctx.beginPath(); ctx.moveTo(X(L * 0.3), Y(W)); ctx.lineTo(X(L * 0.7), Y(W)); ctx.stroke(); ctx.setLineDash([]);
    // zone labels
    ctx.fillStyle = '#29261B'; ctx.font = '11px -apple-system,Segoe UI,sans-serif';
    rects.forEach(r => { const words = String(r[4]).split(/\s+/), lines = []; let cur = ''; words.forEach(w => { if ((cur + ' ' + w).length > Math.max(12, r[2] * s / 6.5)) { lines.push(cur); cur = w; } else cur = cur ? cur + ' ' + w : w; }); lines.push(cur); lines.slice(0, 4).forEach((t, k) => ctx.fillText(t, X(r[0]) + 6, Math.min(Y(r[1]), Y(r[1] + r[3])) + 16 + k * 13)); });
    ctx.strokeStyle = '#29261B'; ctx.lineWidth = 1.5; ctx.strokeRect(ox, oy, L * s, W * s);
    ctx.fillStyle = '#6B6A64'; ctx.font = '11px ui-monospace,monospace'; ctx.fillText(L.toFixed(1) + ' m × 40 m · door ◀ · hull-camera screen ┅ · columns ■ · ' + (d.shell.mirrorZ ? 'mirrored' : 'not mirrored') + ' · layout ' + d.shell.layoutVariant, ox, Hc - 8);
  }

  // ---------- interior view: one-point perspective, drawn from the definition only ----------
  // Operator references 2026-12-04 (style only, our own kit): panel-grid walls with seams, louvre bands, pillars with
  // glowing accent bands, cove light strips, ceiling panels with conduits and a light ring, a dark glossy deck with
  // plate seams, grille strips, light rails and a floor light ring, a bolted round hatch, wall screens, and a
  // hull-camera screen where a window would be (D-V3-50). No beds, kitchens, restrooms, sofas, rugs or plants.
  // ---------- the parts list -> a room ----------
  // "memory_stack x2 (import)", "seat x6-8 in arc", "console_table + display_sheet 'Wiki index'" -> [{k, n, arc}]
  const ALIAS = { seats: 'seat', rest: 'seat', lamp: 'light', privacy: 'partition', hull: 'display_sheet', observatory: 'display_sheet', police_desk: 'service_desk' };
  const SKIP = new Set(['import', 'mirror', 'new', 'hash', 'x']);
  // a kind named once in a work room is a run of them (bench runs, aisles, farms); homes stay as listed
  const RUN = { work_desk: 6, workbench: 4, storage_rack: 4, shelf: 4, counter: 3, kiosk: 3, seat: 4, server_rack: 4, battery_bank: 3, cargo_crate: 4, fabricator: 3, control_console: 2, display_sheet: 2, robot_arm: 2, records_archive: 3, memory_cabinet: 2, life_support_unit: 2 };
  function parseParts(list, home) {
    const out = [];
    for (const s of list || []) for (const tok of String(s).split(/\s*[+,]\s*/)) {
      const m = /^([a-z_]+)(?:\s+x(\d+)(?:-(\d+))?)?/.exec(tok.trim()); if (!m) continue;
      const k = ALIAS[m[1]] || m[1]; if (SKIP.has(k)) continue;
      out.push({ k, n: Math.max(1, Number(m[3] || m[2] || (home ? 1 : RUN[k] || 1))), arc: /\barc\b/.test(tok) });
    }
    return out;
  }
  const SCREEN_K = new Set(['display_sheet', 'task_board', 'notice_board', 'telos_board', 'clock_face']);
  const SCREENS = list => parseParts(list).filter(p => SCREEN_K.has(p.k)).reduce((n, p) => n + p.n, 0);
  const FOCAL = ['power_core', 'speaker_dais', 'lectern', 'compute_column', 'synthesis_table', 'passport_booth', 'fabricator', 'turbine_generator', 'meeting_table', 'life_support_unit', 'gantry_crane', 'counter', 'kiosk', 'service_desk', 'work_desk', 'workbench', 'server_rack', 'storage_rack'];
  const WALLK = { server_rack: 'rack', compute_rack: 'rack', battery_bank: 'battery', switchgear: 'switch', memory_cabinet: 'cabinet', records_archive: 'cabinet', storage_rack: 'cabinet', cargo_crate: 'crate', memory_stack: 'stack', library_stack: 'stack', shelf: 'stack', life_support_unit: 'lsu', turbine_generator: 'turbine', info_wall: 'infowall', vote_display: 'infowall' };
  const DESKK = new Set(['work_desk', 'workbench', 'console_table', 'control_console', 'service_desk', 'reception_desk', 'counter', 'kiosk', 'code_bench', 'drafting_table', 'contract_desk', 'wiki_desk', 'research_terminal', 'skill_terminal', 'civic_terminal', 'dues_terminal', 'search_terminal', 'approval_tray', 'guestbook', 'mailbox', 'deed_journal', 'passport_booth', 'entry_gate', 'meeting_table', 'synthesis_table', 'fabricator']);
  function composeParts(ctx, P, quad, seg, ring, glowAt, d, a, o) {
    const { hw, H, Dp, fz, e, acc, tone, r } = o, parts = parseParts(a.interiorParts, d.zoneKind === 'home'), has = k => parts.some(p => p.k === k);
    const cmds = []; const at = (z, f) => cmds.push([z, f]);
    const box = (x0, x1, y0, y1, z0, z1, col, edge) => { if (y1 < e) quad([[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]], shade(col, 1.1)); if (x0 > 0) quad([[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], shade(col, 0.8)); if (x1 < 0) quad([[x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0]], shade(col, 0.8)); quad([[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0]], col, 'rgba(0,0,0,.3)'); if (edge) seg([x0 + 0.05, y1 - 0.06, z0 - 0.01], [x1 - 0.05, y1 - 0.06, z0 - 0.01], edge, 1.6); };
    const screenOn = (x0, x1, y0, y1, z) => { quad([[x0, y0, z - 0.01], [x1, y0, z - 0.01], [x1, y1, z - 0.01], [x0, y1, z - 0.01]], '#0f1a24', 'rgba(191,244,251,.6)'); for (let j = 0; j < 3; j++) seg([x0 + 0.08, y0 + 0.1 + j * (y1 - y0) / 4, z - 0.02], [x0 + 0.08 + (x1 - x0 - 0.16) * (0.4 + 0.5 * r('sc' + x0 + j)), y0 + 0.1 + j * (y1 - y0) / 4, z - 0.02], 'rgba(95,212,230,.8)', 0.8); };
    const seat = (x, z) => box(x - 0.28, x + 0.28, 0, 0.45, z - 0.28, z + 0.28, '#5c6670', null);
    const cyl = (x, z, rad, y0, y1, col, band) => { const c0 = P(x - rad, y1, z), c1 = P(x + rad, y0, z); ctx.fillStyle = col; ctx.fillRect(c0[0], c0[1], c1[0] - c0[0], c1[1] - c0[1]); ring('y', [x, y1, z], rad, shade(col, 1.15), null); if (band) for (let y = y0 + 0.5; y < y1; y += 0.9) seg([x - rad, y, z - 0.01], [x + rad, y, z - 0.01], band, 2); };
    // a desk-like piece by kind, front face at z, centred at x
    function piece(k, x, z, w) {
      w = w || 1.5;
      if (k === 'kiosk') { at(z, () => { box(x - 0.35, x + 0.35, 0, 1.3, z, z + 0.5, '#d9dde2', acc); screenOn(x - 0.3, x + 0.3, 1.32, 1.8, z + 0.25); }); return; }
      if (k === 'entry_gate') { at(z, () => { box(x - 1.1, x - 0.85, 0, 2.2, z, z + 0.6, '#c9cdd4', null); box(x + 0.85, x + 1.1, 0, 2.2, z, z + 0.6, '#c9cdd4', null); box(x - 1.1, x + 1.1, 2.2, 2.4, z, z + 0.6, '#9aa1a8', acc); seg([x - 0.85, 1.1, z - 0.01], [x + 0.85, 1.1, z - 0.01], 'rgba(95,212,230,.7)', 2); }); return; }
      if (k === 'passport_booth') { at(z, () => { box(x - 0.9, x + 0.9, 0, 1.1, z, z + 1.6, '#d9dde2', acc); quad([[x - 0.85, 1.1, z - 0.01], [x + 0.85, 1.1, z - 0.01], [x + 0.85, 2.2, z - 0.01], [x - 0.85, 2.2, z - 0.01]], 'rgba(150,220,235,.3)', 'rgba(191,244,251,.7)'); box(x - 0.9, x + 0.9, 2.2, 2.35, z, z + 1.6, '#3a3f46', null); }); return; }
      if (k === 'fabricator') { at(z, () => { box(x - 1.2, x + 1.2, 0, 1.9, z, z + 1.5, '#d9dde2', acc); quad([[x - 0.95, 0.7, z - 0.01], [x + 0.95, 0.7, z - 0.01], [x + 0.95, 1.6, z - 0.01], [x - 0.95, 1.6, z - 0.01]], 'rgba(120,220,240,.35)', 'rgba(191,244,251,.8)'); glowAt([x, 1.1, z], 30, 'rgba(95,212,230,.35)'); }); return; }
      if (k === 'synthesis_table') { at(z, () => { ring('y', [x, 0.76, z + 1], 1.3, '#e6e8ea', tone, 2); box(x - 0.3, x + 0.3, 0, 0.74, z + 0.8, z + 1.2, '#9aa1a8', null); }); return; }
      if (k === 'meeting_table') { at(z, () => box(x - w * 0.9, x + w * 0.9, 0.62, 0.76, z, z + 1.2, '#e6e8ea', tone)); return; }
      const tall = /counter|service_desk|reception_desk|guestbook|mailbox/.test(k), term = /terminal|console|wiki|contract|code|drafting|approval|deed|dues/.test(k);
      const col = /workbench|code_bench/.test(k) ? '#8e959e' : tall ? '#e2e5e8' : '#2f353c';
      at(z, () => { box(x - w / 2, x + w / 2, 0, tall ? 1.05 : 0.76, z, z + 0.75, col, tall ? acc : tone); if (term || tall) screenOn(x - w * 0.3, x + w * 0.3, (tall ? 1.07 : 0.78), (tall ? 1.55 : 1.25), z + 0.4); if (k === 'workbench' && has('robot_arm')) { seg([x, 0.76, z + 0.4], [x - 0.4, 1.6, z + 0.5], '#c9cdd4', 2.4); seg([x - 0.4, 1.6, z + 0.5], [x - 0.8, 1.1, z + 0.3], '#c9cdd4', 2); } });
    }
    // a wall unit by style, against the side wall s at z
    function wallUnit(style, s, z, len) {
      const xi = s * (hw - 0.6), xo = s * (hw - 1.5), x0 = Math.min(xi, xo), x1 = Math.max(xi, xo), h = style === 'crate' ? 1.0 : style === 'lsu' ? 2.6 : 2.2;
      at(z, () => {
        if (style === 'turbine') { box(x0, x1, 0, 1.6, z, z + len, '#b9c0c8', null); for (let q = 0.4; q < len; q += 0.6) seg([s > 0 ? x0 : x1, 0.2, z + q], [s > 0 ? x0 : x1, 1.5, z + q], 'rgba(60,66,74,.6)', 1.4); seg([s > 0 ? x0 : x1, 0.8, z], [s > 0 ? x0 : x1, 0.8, z + len], acc, 2); return; }
        if (style === 'infowall') { quad([[s * (hw - 0.05), 0.8, z], [s * (hw - 0.05), 3.2, z], [s * (hw - 0.05), 3.2, z + len], [s * (hw - 0.05), 0.8, z + len]], '#0f1a24', 'rgba(191,244,251,.7)'); for (let j = 0; j < 6; j++) seg([s * (hw - 0.06), 1 + j * 0.35, z + 0.2], [s * (hw - 0.06), 1 + j * 0.35, z + len * (0.3 + 0.6 * r('iw' + z + j))], 'rgba(95,212,230,.8)', 1); return; }
        const col = style === 'rack' || style === 'switch' ? '#262b31' : style === 'battery' ? '#3a3f46' : style === 'lsu' ? '#e2e5e8' : style === 'crate' ? '#8e959e' : '#c9cdd4';
        box(x0, x1, 0, h, z, z + len, col, null);
        const fx = s > 0 ? x0 - 0.01 : x1 + 0.01;
        if (style === 'rack' || style === 'switch') for (let j = 0; j < 7; j++) { const q = P(fx, 0.3 + j * 0.27, z + 0.2); ctx.fillStyle = r('led' + s + z + j) < 0.55 ? PAL.cyan : 'rgba(95,212,230,.25)'; ctx.fillRect(q[0], q[1], 2, 1); }
        if (style === 'battery') for (let j = 0; j < 4; j++) seg([fx, 0.3 + j * 0.45, z + 0.15], [fx, 0.3 + j * 0.45, z + len - 0.15], 'rgba(255,165,58,.6)', 1.2);
        if (style === 'cabinet') for (let j = 1; j < 5; j++) seg([fx, j * h / 5, z + 0.1], [fx, j * h / 5, z + len - 0.1], 'rgba(40,46,54,.35)', 0.8);
        if (style === 'stack') for (let j = 1; j < 6; j++) { seg([fx, j * h / 6, z], [fx, j * h / 6, z + len], 'rgba(40,46,54,.45)', 0.8); for (let q = 0.1; q < len - 0.2; q += 0.22) if (r('mod' + s + z + j + q) < 0.7) seg([fx, j * h / 6 + 0.04, z + q], [fx, j * h / 6 + 0.26, z + q], r('mc' + j + q) < 0.3 ? acc : 'rgba(150,160,170,.7)', 2); }
        if (style === 'lsu') ring('x', [fx, 1.6, z + len / 2], Math.min(0.45, len / 3), '#3a3f46', '#9aa1a8', 1.5);
      });
    }
    // 1. the focal piece
    const home = d.zoneKind === 'home', focal = home ? 'compute_column' : (FOCAL.find(k => has(k)) || 'meeting_table');
    if (focal === 'compute_column') at(fz, () => { ring('y', [0, 0.28, fz], 1.6, '#c9ced4', null); box(-1.1, 1.1, 0, 0.28, fz - 1.1, fz - 1.0, '#aab1b8', tone); const c0 = P(-0.55, 3.6, fz), c1 = P(0.55, 0.28, fz), cg = ctx.createLinearGradient(c0[0], 0, c1[0], 0); cg.addColorStop(0, 'rgba(40,140,170,.55)'); cg.addColorStop(0.5, 'rgba(160,240,255,.85)'); cg.addColorStop(1, 'rgba(40,140,170,.55)'); ctx.fillStyle = cg; ctx.fillRect(c0[0], c0[1], c1[0] - c0[0], c1[1] - c0[1]); for (let y = 0.6; y < 3.6; y += 0.45) ring('y', [0, y, fz], 0.56, null, 'rgba(230,250,255,.7)', 1.2); ring('y', [0, 3.6, fz], 0.62, '#9aa1a8', null); glowAt([0, 2, fz], 60, 'rgba(95,212,230,.35)'); });
    else if (focal === 'power_core') at(fz, () => { cyl(0, fz, 1.5, 0, 3.8, '#9aa1a8', 'rgba(255,165,58,.85)'); glowAt([0, 2, fz], 90, 'rgba(255,190,120,.35)'); ring('y', [0, 0.02, fz], 2.4, null, 'rgba(255,165,58,.7)', 2.5); });
    else if (focal === 'speaker_dais' || focal === 'lectern') at(fz + 2, () => { box(-2.5, 2.5, 0, 0.3, fz + 1.2, fz + 2.6, '#c9cdd4', null); box(-1.8, 1.8, 0.3, 0.6, fz + 1.6, fz + 2.6, '#d9dde2', tone); box(-0.4, 0.4, 0.6, 1.7, fz + 1.8, fz + 2.2, '#2f353c', acc); if (has('vote_display') || has('display_sheet')) screenOn(-2.2, 2.2, 2.2, 3.6, Math.min(Dp - 0.2, fz + 4)); });
    else if (focal === 'turbine_generator') at(fz, () => { box(-1.3, 1.3, 0, 2.2, fz - 2, fz + 2.5, '#b9c0c8', acc); for (let q = -1.6; q < 2.4; q += 0.5) seg([-1.3, 0.3, fz + q], [-1.3, 2.0, fz + q], 'rgba(60,66,74,.5)', 1.2); });
    else if (focal === 'gantry_crane') { at(fz, () => { box(-hw + 0.6, hw - 0.6, 3.6, 3.9, fz, fz + 0.4, '#3a3f46', acc); seg([0, 3.6, fz + 0.2], [0, 1.6, fz + 0.2], '#c9cdd4', 1.4); box(-0.3, 0.3, 1.2, 1.6, fz, fz + 0.4, '#9aa1a8', null); }); piece('workbench', 0, fz + 0.4, 2.2); }
    else if (focal === 'server_rack' || focal === 'storage_rack' || focal === 'life_support_unit') for (const x of [-0.9, 0.9]) at(fz, () => { cyl(x, fz, 0.6, 0, 2.8, '#b9c0c8', acc); });
    else { piece(focal, 0, fz, 2.6); if (focal === 'meeting_table' || focal === 'synthesis_table') for (let k = -1; k <= 1; k++) { at(fz - 0.4, () => seat(k * 1.2, fz - 0.5)); at(fz + 1.8, () => seat(k * 1.2, fz + 1.9)); } }
    // 2. wall units, alternating sides, each kind its count (capped)
    const zc = { '-1': 1.2, '1': 1.2 }; let side = -1;
    for (const p of parts) { const st = WALLK[p.k]; if (!st) continue; const n = Math.min(p.n - (p.k === focal ? 1 : 0), 6), len = st === 'turbine' ? 3.2 : st === 'infowall' ? 3.5 : st === 'crate' ? 1.0 : 1.3; for (let k = 0; k < n; k++) { if (zc[side] + len > Dp - 1) { side = -side; if (zc[side] + len > Dp - 1) break; } wallUnit(st, side, zc[side], len); zc[side] += len + 0.25; side = -side; } }
    // 3. desks in two lanes, skipping the focal zone
    const lane = { '-1': 1.0, '1': 1.0 }; side = 1;
    for (const p of parts) { if (!DESKK.has(p.k)) continue; const n = Math.min(p.n - (p.k === focal ? 1 : 0), 4); for (let k = 0; k < n; k++) { let z = lane[side]; if (z > fz - 2.6 && z < fz + 2.6) z = fz + 2.6; if (z > Dp - 1.5) { side = -side; z = lane[side]; if (z > fz - 2.6 && z < fz + 2.6) z = fz + 2.6; if (z > Dp - 1.5) break; } piece(p.k, side * hw * 0.38, z, 1.5); lane[side] = z + 1.9; side = -side; } }
    // 4. seats: an arc before the focal piece, or tiers for an assembly
    for (const p of parts) if (p.k === 'seat' || p.k === 'assembly_seat') { const n = Math.min(p.n, p.k === 'assembly_seat' ? 18 : 9); if (p.arc || p.k === 'assembly_seat') { for (let k = 0; k < n; k++) { const row = p.k === 'assembly_seat' ? Math.floor(k / 6) : 0, m = p.k === 'assembly_seat' ? 6 : n, an = Math.PI * (0.2 + 0.6 * (k % m) / Math.max(1, m - 1)), rad = 2.6 + row * 1.1, sx = Math.cos(an) * rad, sz = fz - Math.sin(an) * rad; at(sz, () => seat(sx, sz)); } } else for (let k = 0; k < n; k++) { const sx = (k % 2 ? 1 : -1) * hw * 0.2, sz = 1.2 + k * 0.8; if (sz < fz - 1.6) at(sz, () => seat(sx, sz)); } }
    // 5. floor and overhead pieces
    if (has('floor_marking')) at(Dp, () => { for (const s of [-1, 1]) quad([[s * 2.4 - 0.06, 0.012, 0.6], [s * 2.4 + 0.06, 0.012, 0.6], [s * 2.4 + 0.06, 0.012, Dp - 0.6], [s * 2.4 - 0.06, 0.012, Dp - 0.6]], 'rgba(236,234,228,.5)'); });
    if (has('guard_rail')) at(fz - 2.2, () => { for (const y of [0.5, 1.05]) seg([-hw * 0.6, y, fz - 2.2], [hw * 0.6, y, fz - 2.2], '#c9cdd4', 2); for (let x = -hw * 0.6; x <= hw * 0.6 + 0.01; x += hw * 0.3) seg([x, 0, fz - 2.2], [x, 1.05, fz - 2.2], '#9aa1a8', 1.6); });
    if (has('partition')) at(fz - 1.4, () => { for (const s of [-1, 1]) quad([[s * hw * 0.55, 0, fz - 1.4], [s * hw * 0.2, 0, fz - 1.4], [s * hw * 0.2, 2.2, fz - 1.4], [s * hw * 0.55, 2.2, fz - 1.4]], 'rgba(210,225,235,.22)', 'rgba(220,235,245,.6)'); });
    if (has('truss_column')) for (const s of [-1, 1]) at(fz + 1, () => { const x = s * hw * 0.55; seg([x - 0.2, 0, fz + 1], [x - 0.2, H, fz + 1], '#9aa1a8', 2); seg([x + 0.2, 0, fz + 1], [x + 0.2, H, fz + 1], '#9aa1a8', 2); for (let y = 0; y < H - 0.5; y += 0.7) { seg([x - 0.2, y, fz + 1], [x + 0.2, y + 0.7, fz + 1], '#9aa1a8', 1); seg([x + 0.2, y, fz + 1], [x - 0.2, y + 0.7, fz + 1], '#9aa1a8', 1); } });
    if (has('pipe_run')) at(Dp, () => { for (const s of [-1, 1]) for (const y of [H - 1.6, H - 1.85]) seg([s * (hw - 0.15), y, 0.3], [s * (hw - 0.15), y, Dp], 'rgba(120,128,138,.9)', 3); });
    if (has('fan_housing')) at(Dp, () => { for (const s of [-1, 1]) { ring('x', [s * (hw - 0.03), 2.6, Dp * 0.75], 0.55, '#2a2f34', '#9aa1a8', 1.5); for (let t = 0; t < 6; t++) { const an = t / 6 * Math.PI * 2; seg([s * (hw - 0.04), 2.6, Dp * 0.75], [s * (hw - 0.04), 2.6 + Math.sin(an) * 0.5, Dp * 0.75 + Math.cos(an) * 0.5], '#5b636d', 1); } } });
    if (parts.filter(p => p.k === 'light_ring').length > 1 || has('light')) at(Dp, () => ring('y', [0, H - 0.03, Math.max(1.5, fz - 4)], 1.2, null, tone, 2));
    // draw far to near
    cmds.sort((p, q) => q[0] - p[0]).forEach(c => c[1]());
  }

  // Room finishes by shell mix, after the operator's references (style only): dark brushed metal with hex panels
  // (plate-octa), padded white modules with deep seams (box-inset), matte grey with lit ledges (rib-heavy), and a
  // truss frame over plates (truss-cage). A warm light tone turns white to cream with tan bands.
  const FINISH = {
    'plate-octa': { kind: 'hexmetal', wall: ['#5a626c', '#2c3238'], ceil: ['#6a727c', '#3a4048'], frame: ['#3a4048', '#1c2025'] },
    'box-inset': { kind: 'padded', wall: ['#eceff1', '#c9ced3'], ceil: ['#f1f3f4', '#cfd4d9'], frame: ['#e6e9ec', '#a9b0b7'] },
    'rib-heavy': { kind: 'matte', wall: ['#c3c8cd', '#8d949b'], ceil: ['#ced2d6', '#9aa1a8'], frame: ['#b9bec4', '#6f767d'] },
    'truss-cage': { kind: 'truss', wall: ['#8a929b', '#4d545c'], ceil: ['#99a1a9', '#5a626a'], frame: ['#6c747c', '#33393f'] },
  };
  const WARM = { '#eceff1': '#efe6d8', '#c9ced3': '#d2c3ac', '#f1f3f4': '#f2eadf', '#cfd4d9': '#d6c8b2', '#e6e9ec': '#ebe1d1', '#a9b0b7': '#b29c80' };
  function drawInterior(cv, d) {
    const ctx = cv.getContext('2d'), Wc = cv.width, Hc = cv.height, v = d.shell, a = d.hall ? { name: d.title, interiorParts: d.parts } : ARCH[d.archetype];
    const acc = v.accentHex === '#eceae4' ? '#bff4fb' : v.accentHex, tone = TONE[v.lightTone] || '#f1f4ff', warmRoom = v.lightTone === '3000K';
    const F = FINISH[v.shellMix] || FINISH['rib-heavy'], wc = h => (warmRoom && WARM[h]) || h;
    const [wl, wd] = F.wall.map(wc), [cl, cd] = F.ceil.map(wc), [frl, frd] = F.frame.map(wc), wl0 = wl, wd0 = wd;
    const r = k => rnd(d, 'iv:' + k);
    const hw = 5.4 + 1.2 * r('hw'), H = d.volume.height, Dp = 11 + 4 * r('dp'), e = 1.5, c = 3.6, f = Wc * 0.40, R = 1.3;
    const cx = Wc / 2 + (v.hatchOffsetPct - 50) * 0.7, cy = Hc * 0.55, zn = -2.6;
    const P = (x, y, z) => [cx + f * x / (z + c), cy - f * (y - e) / (z + c)];
    const quad = (pts, fill, stroke, lw) => { ctx.beginPath(); pts.forEach((p, i) => { const q = P(p[0], p[1], p[2]); i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]); }); ctx.closePath(); if (fill) { ctx.fillStyle = fill; ctx.fill(); } if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw || 0.7; ctx.stroke(); } };
    const seg = (p0, p1, col, w) => { const p = P(...p0), q = P(...p1); ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); ctx.strokeStyle = col; ctx.lineWidth = w || 0.7; ctx.stroke(); };
    const ring = (plane, c0, rad, fill, stroke, lw, n) => { ctx.beginPath(); for (let t = 0; t <= (n || 64); t++) { const an = t / (n || 64) * Math.PI * 2, u = Math.cos(an) * rad, w = Math.sin(an) * rad; const p = plane === 'y' ? [c0[0] + u, c0[1], c0[2] + w] : plane === 'x' ? [c0[0], c0[1] + w, c0[2] + u] : [c0[0] + u, c0[1] + w, c0[2]]; const q = P(...p); t ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]); } if (fill) { ctx.fillStyle = fill; ctx.fill(); } if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw || 1; ctx.stroke(); } };
    const glowAt = (p, rad, col) => { const q = P(...p), g = ctx.createRadialGradient(q[0], q[1], 0, q[0], q[1], rad); g.addColorStop(0, col); g.addColorStop(1, 'rgba(0,0,0,0)'); ctx.fillStyle = g; ctx.fillRect(q[0] - rad, q[1] - rad, rad * 2, rad * 2); };
    const bloom = (col, blur, fn) => { ctx.save(); ctx.shadowColor = col; ctx.shadowBlur = blur; fn(); ctx.restore(); };
    const grad = (p0, p1, c0, c1) => { const a0 = P(...p0), a1 = P(...p1), g = ctx.createLinearGradient(a0[0], a0[1], a1[0], a1[1]); g.addColorStop(0, c0); g.addColorStop(1, c1); return g; };
    ctx.clearRect(0, 0, Wc, Hc); ctx.fillStyle = '#0a0c10'; ctx.fillRect(0, 0, Wc, Hc);
    const fz = Dp * (0.5 + 0.08 * r('fz')), yv = H - R;

    // ---- ceiling: a vault (walls curve into it), a recessed centre with a bright ring, long light strips ----
    quad([[-(hw - R), H, zn], [hw - R, H, zn], [hw - R, H, Dp], [-(hw - R), H, Dp]], grad([0, H, zn], [0, H, Dp], cd, cl));
    for (const s of [-1, 1]) for (let k = 0; k < 6; k++) {
      const a0 = k / 6 * Math.PI / 2, a1 = (k + 1) / 6 * Math.PI / 2, p0 = [s * (hw - R + R * Math.cos(a0)), yv + R * Math.sin(a0)], p1 = [s * (hw - R + R * Math.cos(a1)), yv + R * Math.sin(a1)];
      const lum = 0.78 + 0.05 * k; quad([[p0[0], p0[1], zn], [p1[0], p1[1], zn], [p1[0], p1[1], Dp], [p0[0], p0[1], Dp]], grad([0, H, zn], [0, H, Dp], shade(cd, lum), shade(cl, lum)));
      if (k === 2) bloom(tone, 14, () => seg([p0[0], p0[1] - 0.02, zn], [p0[0], p0[1] - 0.02, Dp], tone, 3));
    }
    for (let z = 0; z < Dp; z += 1.8) seg([-(hw - R), H, z], [hw - R, H, z], 'rgba(0,0,0,.12)', 0.7);
    bloom(tone, 16, () => { for (const s of [-1, 1]) quad([[s * 2.6 - 0.1, H - 0.01, zn], [s * 2.6 + 0.1, H - 0.01, zn], [s * 2.6 + 0.1, H - 0.01, fz - 3.6], [s * 2.6 - 0.1, H - 0.01, fz - 3.6]], tone); });
    ring('y', [0, H - 0.01, fz], 3.2, shade(cd, 0.8), null); ring('y', [0, H - 0.02, fz], 2.3, shade(cl, 1.08), null);
    bloom('#ffffff', 22, () => { ring('y', [0, H - 0.03, fz], 3.05, null, '#f7fbff', 7); ring('y', [0, H - 0.03, fz], 1.5, null, tone, 3); });
    ring('y', [0, H - 0.03, fz], 2.5, null, acc, 1.4);
    glowAt([0, H - 0.3, fz], 140, 'rgba(255,255,255,.18)');

    // ---- back wall, with a round hull-camera screen (a bolted porthole-shaped display, never a window) ----
    quad([[-hw, 0, Dp], [hw, 0, Dp], [hw, yv, Dp], [-hw, yv, Dp]], grad([0, yv, Dp], [0, 0, Dp], wl, wd));
    { const prof = []; for (let k = 0; k <= 8; k++) { const an = Math.PI - k / 8 * Math.PI / 2; prof.push([-(hw - R) + R * Math.cos(an), yv + R * Math.sin(an), Dp]); } for (let k = 0; k <= 8; k++) { const an = Math.PI / 2 - k / 8 * Math.PI / 2; prof.push([(hw - R) + R * Math.cos(an), yv + R * Math.sin(an), Dp]); } prof.push([hw, yv - 0.01, Dp], [-hw, yv - 0.01, Dp]); quad(prof, grad([0, H, Dp], [0, yv, Dp], shade(wl, 1.02), wl)); } // the far wall fills the vault's curve
    const px = (v.mirrorZ ? -1 : 1) * hw * 0.28, py = 2.0, pr = 1.15 + 0.25 * r('pr');
    ring('z', [px, py, Dp - 0.01], pr + 0.32, frd, null); ring('z', [px, py, Dp - 0.02], pr + 0.18, frl, null);
    { const q = P(px, py, Dp - 0.03), rr2 = f * pr / (Dp + c); ctx.save(); ctx.beginPath(); ctx.arc(q[0], q[1], rr2, 0, Math.PI * 2); ctx.clip();
      const g = ctx.createRadialGradient(q[0], q[1] - rr2 * 0.4, 0, q[0], q[1], rr2 * 1.4); g.addColorStop(0, '#0a1526'); g.addColorStop(1, '#020409'); ctx.fillStyle = g; ctx.fillRect(q[0] - rr2, q[1] - rr2, rr2 * 2, rr2 * 2);
      for (let i = 0; i < 50; i++) { ctx.fillStyle = 'rgba(225,235,255,' + (0.3 + 0.6 * r('st' + i)) + ')'; ctx.fillRect(q[0] - rr2 + r('sx' + i) * rr2 * 2, q[1] - rr2 + r('sy' + i) * rr2 * 1.3, 1.2, 1.2); }
      const eg = ctx.createRadialGradient(q[0] - rr2 * 0.3, q[1] + rr2 * 1.6, rr2 * 0.4, q[0], q[1] + rr2 * 1.9, rr2 * 1.7); eg.addColorStop(0, '#5b8fc4'); eg.addColorStop(0.7, '#1f4a7a'); eg.addColorStop(1, '#0b2440');
      ctx.beginPath(); ctx.arc(q[0] + rr2 * 0.2, q[1] + rr2 * 1.95, rr2 * 1.55, 0, Math.PI * 2); ctx.fillStyle = eg; ctx.fill(); ctx.strokeStyle = 'rgba(170,215,255,.85)'; ctx.lineWidth = 2; ctx.stroke();
      for (let y = q[1] - rr2; y < q[1] + rr2; y += 3) { ctx.fillStyle = 'rgba(0,0,0,.14)'; ctx.fillRect(q[0] - rr2, y, rr2 * 2, 1); }
      ctx.restore(); ctx.fillStyle = 'rgba(191,244,251,.85)'; ctx.font = '600 ' + Math.max(8, Math.round(Wc / 110)) + 'px ui-monospace,monospace'; ctx.fillText('HULL CAM', q[0] - rr2 * 0.4, q[1] - rr2 * 0.62); }
    for (let t = 0; t < 12; t++) { const an = t / 12 * Math.PI * 2, q = P(px + Math.cos(an) * (pr + 0.25), py + Math.sin(an) * (pr + 0.25), Dp - 0.03); ctx.fillStyle = shade(frd, 0.6); ctx.beginPath(); ctx.arc(q[0], q[1], Math.max(1.2, Wc / 600), 0, 7); ctx.fill(); }
    bloom(acc, 10, () => ring('z', [px, py, Dp - 0.025], pr + 0.04, null, acc, 1.6));
    const bx = px + (v.mirrorZ ? 1 : -1) * (pr + 2.3); if (Math.abs(bx) < hw - 1.1) { ring('z', [bx, 1.2, Dp - 0.02], 1.1, frl, shade(frl, 1.15), 3); ring('z', [bx, 1.2, Dp - 0.03], 0.85, frd, null); seg([bx - 0.85, 1.2, Dp - 0.04], [bx + 0.85, 1.2, Dp - 0.04], shade(frd, 0.6), 2); for (let t = 0; t < 8; t++) { const an = t / 8 * Math.PI * 2, q = P(bx + Math.cos(an) * 0.98, 1.2 + Math.sin(an) * 0.98, Dp - 0.03); ctx.fillStyle = shade(frd, 0.5); ctx.fillRect(q[0] - 1.5, q[1] - 1.5, 3, 3); } }

    // ---- side walls: the room's finish, skirting light, ledges, pillars with bands, screens, a bolted hatch ----
    for (const s of [-1, 1]) {
      const x = s * hw, side = s < 0 ? 1 : 0.86;
      quad([[x, 0, zn], [x, 0, Dp], [x, yv, Dp], [x, yv, zn]], grad([x, yv, zn], [x, yv, Dp], shade(wl0, side), shade(wd0, side)));
      if (F.kind === 'padded') { // padded modules: rounded cushions with deep seams and a highlight; warm rooms get a tan band
        for (let z = zn + 0.1; z < Dp; z += 1.7) for (const [y0, y1] of [[0.15, 1.15], [1.25, 2.25], [2.35, yv - 0.1]]) {
          quad([[x - s * 0.06, y0, z + 0.08], [x - s * 0.06, y1, z + 0.08], [x - s * 0.06, y1, z + 1.6], [x - s * 0.06, y0, z + 1.6]], grad([x, y1, z], [x, y0, z], shade(wl0, side * 1.04), shade(wd0, side * 0.96)), 'rgba(0,0,0,.28)', 1.2);
          seg([x - s * 0.07, y1 - 0.08, z + 0.2], [x - s * 0.07, y1 - 0.08, z + 1.45], 'rgba(255,255,255,.5)', 1);
        }
        if (warmRoom) quad([[x - s * 0.07, 1.16, zn], [x - s * 0.07, 1.24, zn], [x - s * 0.07, 1.24, Dp], [x - s * 0.07, 1.16, Dp]], '#b9875a');
      } else if (F.kind === 'hexmetal') { // dark brushed metal: vertical brush streaks and a hex panel field
        for (let z = zn; z < Dp; z += 0.35) seg([x, 0, z], [x, yv, z], 'rgba(255,255,255,' + (0.03 + 0.04 * r('br' + s + z)) + ')', 0.8);
        for (let z = 0.2; z < Dp - 0.3; z += 0.86) for (let y = 0.35; y < yv - 0.3; y += 0.75) { const zz = z + ((Math.round(y / 0.75) % 2) ? 0.43 : 0); ctx.beginPath(); for (let tt = 0; tt <= 6; tt++) { const an = tt * Math.PI / 3, q = P(x - s * 0.01, y + Math.sin(an) * 0.4, zz + Math.cos(an) * 0.4); tt ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]); } ctx.strokeStyle = 'rgba(200,210,220,.22)'; ctx.lineWidth = 1; ctx.stroke(); }
      } else if (F.kind === 'matte') { // matte grey with two lit ledges (a band that stands out, glowing underneath)
        for (const y of [1.05, 2.55]) { quad([[x, y, zn], [x - s * 0.35, y, zn], [x - s * 0.35, y, Dp], [x, y, Dp]], shade(wl0, 1.1)); quad([[x - s * 0.35, y - 0.18, zn], [x - s * 0.35, y, zn], [x - s * 0.35, y, Dp], [x - s * 0.35, y - 0.18, Dp]], shade(wl0, side * 0.95), 'rgba(0,0,0,.2)'); bloom(tone, 12, () => seg([x - s * 0.3, y - 0.2, zn], [x - s * 0.3, y - 0.2, Dp], tone, 2)); }
        for (let z = 0; z < Dp; z += 2.4) seg([x, 0, z], [x, yv, z], 'rgba(0,0,0,.18)', 1);
      } else { for (let z = 0; z < Dp - 2.4; z += 2.4) { seg([x - s * 0.1, 0.1, z], [x - s * 0.1, yv - 0.1, z + 2.4], 'rgba(40,46,54,.6)', 2); seg([x - s * 0.1, yv - 0.1, z], [x - s * 0.1, 0.1, z + 2.4], 'rgba(40,46,54,.6)', 2); seg([x - s * 0.1, 0, z], [x - s * 0.1, yv, z], 'rgba(40,46,54,.7)', 3); } }
      bloom(tone, 12, () => seg([x - s * 0.05, 0.06, zn], [x - s * 0.05, 0.06, Dp], tone, 2.4)); // skirting light
      const pstep = v.shellMix === 'rib-heavy' ? 4.4 : 5.6;
      for (let z = pstep * 0.5; z < Dp; z += pstep) { const xi = x - s * 0.5; quad([[x, 0, z - 0.38], [xi, 0, z - 0.26], [xi, yv, z - 0.26], [x, yv, z - 0.38]], shade(frl, 1.02)); quad([[xi, 0, z - 0.26], [xi, 0, z + 0.26], [xi, yv, z + 0.26], [xi, yv, z - 0.26]], grad([xi, yv, z], [xi, 0, z], shade(frl, 1.05), shade(frd, 1.1)), 'rgba(0,0,0,.25)'); bloom(acc, 10, () => { for (const y of [0.5, 2.9]) quad([[xi - s * 0.01, y, z - 0.25], [xi - s * 0.01, y, z + 0.25], [xi - s * 0.01, y + 0.14, z + 0.25], [xi - s * 0.01, y + 0.14, z - 0.25]], acc); }); }
      const ns = Math.max(1, Math.min(4, Math.ceil(SCREENS(a.interiorParts) / 2)));
      for (let k = 0; k < ns; k++) { const z = 1.6 + (Dp - 5) * r('sz' + s + k), w = 1.3 + r('sw' + s + k); quad([[x - s * 0.04, 1.3, z], [x - s * 0.04, 2.2, z], [x - s * 0.04, 2.2, z + w], [x - s * 0.04, 1.3, z + w]], '#0b1620', 'rgba(191,244,251,.7)', 1.4); for (let j = 0; j < 4; j++) bloom('rgba(95,212,230,.8)', 6, () => seg([x - s * 0.05, 1.45 + j * 0.18, z + 0.15], [x - s * 0.05, 1.45 + j * 0.18 + 0.08 * r('tr' + s + k + j), z + w * (0.35 + 0.55 * r('tl' + s + k + j))], 'rgba(95,212,230,.9)', 1)); }
      if ((s < 0) !== v.mirrorZ) { const hz = Math.max(1.2, Dp * 0.16 + 1.5 * r('hz')); ring('x', [x - s * 0.03, 1.25, hz], 1.25, frd, null); ring('x', [x - s * 0.04, 1.25, hz], 1.12, frl, shade(frl, 1.2), 3); ring('x', [x - s * 0.05, 1.25, hz], 0.86, shade(frd, 0.85), null); seg([x - s * 0.06, 0.39, hz], [x - s * 0.06, 2.11, hz], shade(frd, 0.5), 2.5); for (let tt = 0; tt < 10; tt++) { const an = tt / 10 * Math.PI * 2, q = P(x - s * 0.05, 1.25 + Math.sin(an) * 1.0, hz + Math.cos(an) * 1.0); ctx.fillStyle = shade(frd, 0.5); ctx.fillRect(q[0] - 1.5, q[1] - 1.5, 3, 3); } const q = P(x - s * 0.05, 2.62, hz); ctx.fillStyle = PAL.red; ctx.fillRect(q[0] - 3, q[1], 3, 3); ctx.fillStyle = PAL.cyan; ctx.fillRect(q[0] + 2, q[1], 3, 3); }
    }

    // ---- deck: polished plates that reflect, thick segmented light rings round the centrepiece ----
    quad([[-hw, 0, zn], [hw, 0, zn], [hw, 0, Dp], [-hw, 0, Dp]], grad([0, 0, Dp], [0, 0, zn], F.kind === 'padded' ? shade(wc('#c9ced3'), 0.62) : '#2a2f36', F.kind === 'padded' ? shade(wc('#c9ced3'), 0.42) : '#0c0f13'));
    for (let x = -hw + 1.5; x < hw; x += 1.5) seg([x, 0, zn], [x, 0, Dp], 'rgba(255,255,255,.07)', 1);
    for (let z = zn + 0.5; z < Dp; z += 1.8) seg([-hw, 0, z], [hw, 0, z], 'rgba(255,255,255,.05)', 1);
    for (const s of [-1, 1]) { const q0 = P(s * hw * 0.93, 0, zn + 0.3), q1 = P(s * hw * 0.9, 0, Dp); const gg = ctx.createLinearGradient(q0[0], q0[1], q1[0], q1[1]); gg.addColorStop(0, 'rgba(255,255,255,.14)'); gg.addColorStop(1, 'rgba(255,255,255,0)'); ctx.strokeStyle = gg; ctx.lineWidth = Wc / 90; ctx.beginPath(); ctx.moveTo(q0[0], q0[1]); ctx.lineTo(q1[0], q1[1]); ctx.stroke(); }
    { const q0 = P(0, 0, fz), q1 = P(0, 0, zn + 0.5), rg = ctx.createLinearGradient(0, q0[1], 0, q1[1]); rg.addColorStop(0, 'rgba(235,245,255,.20)'); rg.addColorStop(1, 'rgba(235,245,255,0)'); ctx.fillStyle = rg; const w0 = P(-1.2, 0, fz), w1 = P(1.2, 0, fz), w2 = P(2.2, 0, zn + 0.5), w3 = P(-2.2, 0, zn + 0.5); ctx.beginPath(); ctx.moveTo(w0[0], w0[1]); ctx.lineTo(w1[0], w1[1]); ctx.lineTo(w2[0], w2[1]); ctx.lineTo(w3[0], w3[1]); ctx.closePath(); ctx.fill(); }
    ring('y', [0, 0.005, fz], 3.4, 'rgba(255,255,255,.04)', null);
    bloom('#ffffff', 18, () => { ctx.save(); ctx.setLineDash([Wc / 22, Wc / 70]); ring('y', [0, 0.01, fz], 3.4, null, '#f4f8ff', Wc / 120); ctx.restore(); ring('y', [0, 0.01, fz], 2.5, null, tone, Wc / 300); });
    ring('y', [0, 0.01, fz], 4.1, null, acc, 1.6);

    composeParts(ctx, P, quad, seg, ring, glowAt, d, a, { hw, H, Dp, fz, e, acc, tone, r });

    // ---- air: a soft haze toward the far wall, and a vignette ----
    { const vp = P(0, e, Dp), hz = ctx.createRadialGradient(vp[0], vp[1], 0, vp[0], vp[1], Wc * 0.45); hz.addColorStop(0, 'rgba(235,242,250,.16)'); hz.addColorStop(1, 'rgba(235,242,250,0)'); ctx.fillStyle = hz; ctx.fillRect(0, 0, Wc, Hc);
      const vg = ctx.createRadialGradient(Wc / 2, Hc / 2, Hc * 0.35, Wc / 2, Hc / 2, Wc * 0.62); vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,.55)'); ctx.fillStyle = vg; ctx.fillRect(0, 0, Wc, Hc); }

    // ---- the bulkhead we stand in: a heavy rounded frame in the room's finish, lit at its inner edge ----
    const m = Wc * 0.035, rr = Hc * 0.2;
    const hole = () => { ctx.moveTo(m + rr, m); ctx.arcTo(Wc - m, m, Wc - m, Hc - m, rr); ctx.arcTo(Wc - m, Hc - m, m, Hc - m, rr); ctx.arcTo(m, Hc - m, m, m, rr); ctx.arcTo(m, m, Wc - m, m, rr); ctx.closePath(); };
    ctx.save(); const fg = ctx.createLinearGradient(0, 0, Wc, 0); fg.addColorStop(0, shade(frl, 0.55)); fg.addColorStop(0.5, shade(frl, 0.75)); fg.addColorStop(1, shade(frd, 0.6));
    ctx.fillStyle = fg; ctx.beginPath(); ctx.rect(0, 0, Wc, Hc); hole(); ctx.fill('evenodd');
    for (const y of [Hc * 0.3, Hc * 0.55, Hc * 0.8]) { ctx.fillStyle = 'rgba(0,0,0,.25)'; ctx.fillRect(0, y, m * 0.9, 2); ctx.fillRect(Wc - m * 0.9, y, m * 0.9, 2); }
    ctx.beginPath(); hole(); ctx.strokeStyle = 'rgba(0,0,0,.6)'; ctx.lineWidth = m * 0.5; ctx.stroke();
    ctx.shadowColor = acc; ctx.shadowBlur = 12; ctx.beginPath(); hole(); ctx.strokeStyle = acc; ctx.globalAlpha = 0.75; ctx.lineWidth = Math.max(1.5, Wc / 500); ctx.stroke(); ctx.restore();
    ctx.fillStyle = 'rgba(236,234,228,.9)'; ctx.font = '600 ' + Math.max(9, Math.round(Wc / 100)) + 'px ui-monospace,monospace'; ctx.fillText(d.parcel + ' · ' + a.name.toUpperCase(), m + rr * 0.5, Hc - m - Hc * 0.035);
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
      '<figure class="wide"><canvas id="bigInterior" width="1200" height="560"></canvas><figcaption>Interior view, standing in the hatch: wall panels by shell mix (' + esc(v.shellMix) + '), light tone ' + esc(v.lightTone) + ', accent ' + esc(v.accent) + '; the centrepiece comes from the starter parts. A hull-camera screen, never a window; no bed, kitchen or restroom (D-V3-50).</figcaption></figure>' +
      '<div class="dgrid"><table class="kv">' + row('Type', esc(a.name) + ' <span class="muted">(' + esc(d.archetype) + ')</span>') + row('Kind of space', esc(d.charter.kindOfSpace)) + row('Sign', d.charter.sign ? esc(d.charter.sign) : '<span class="muted">none in public (a home)</span>') + row('Zone kind', esc(d.zoneKind)) + row('Land', esc(d.landStatus) + (d.offer ? ' · ' + esc(d.offer) : '')) + row('Size', d.volume.length + ' × ' + d.volume.width + ' × ' + d.volume.height + ' m') + row('Develop', esc(a.develop)) + '</table>' +
      '<table class="kv">' + row('Shell mix', esc(v.shellMix)) + row('Accent', '<span class="sw" style="background:' + v.accentHex + '"></span>' + esc(v.accent)) + row('Light tone', esc(v.lightTone)) + row('Vent pattern', v.ventPattern) + row('Masts · beacon', v.antennas + ' · ' + (v.beacon ? 'yes' : 'no')) + row('Louvres', 'pitch ' + v.windowPitch + ' m, ' + v.windowSplit + ' band' + (v.windowSplit > 1 ? 's' : '')) + row('Edge light', esc(v.edgeLight)) + row('Hatch offset', v.hatchOffsetPct + '%') + row('Layout · mirror · density', v.layoutVariant + ' · ' + (v.mirrorZ ? 'z mirrored' : 'as drawn') + ' · ' + v.density) + row('Seed', 'fnv1a32 genesis:' + esc(d.parcel) + ', salt ' + d.seed.salt) + '</table></div>' +
      '<div class="dgrid"><div><h4>Interior zones</h4><ol>' + a.interiorZones.map(z => '<li>' + esc(z) + '</li>').join('') + '</ol></div><div><h4>Starter parts</h4><ul class="chips">' + a.interiorParts.map(z => '<li>' + esc(z) + '</li>').join('') + '</ul><h4>Shell modules</h4><ul class="chips">' + a.shellModules.map(z => '<li>' + esc(z) + '</li>').join('') + '</ul></div></div>';
    drawShell(document.getElementById('bigShell'), d, true); drawPlan(document.getElementById('bigPlan'), d); drawInterior(document.getElementById('bigInterior'), d);
    if (scroll) detail.scrollIntoView({ behavior: 'smooth', block: 'start' });
    history.replaceState(null, '', '#' + id);
  }
  // every type, inside: one view per parcel type (its first parcel) and one per hall
  function buildTypes() {
    const host2 = document.getElementById('typegallery'); if (!host2) return;
    const seen = new Set(), items = [];
    DEFS.forEach(d => { if (!seen.has(d.archetype)) { seen.add(d.archetype); items.push(d); } });
    items.sort((p, q) => p.archetype.localeCompare(q.archetype));
    (D.halls || []).forEach(h => items.push(h));
    items.forEach(d => {
      const b = document.createElement('button'); b.className = 'tcell'; b.type = 'button';
      const c = document.createElement('canvas'); c.width = 600; c.height = 280; b.appendChild(c);
      const t = document.createElement('span'); t.innerHTML = d.hall ? '<b>' + esc(d.title) + '</b> <small>hall · ' + esc(d.zoneName) + '</small>' : '<b>' + esc(ARCH[d.archetype].name) + '</b> <small>' + esc(d.zoneKind) + ' · e.g. ' + esc(d.parcel) + '</small>';
      b.appendChild(t); if (!d.hall) b.onclick = () => show(d.parcel, true); else b.disabled = true;
      host2.appendChild(b); drawInterior(c, d);
    });
  }
  buildTypes();
  build();
  show((location.hash || '').slice(1) && DEFS.some(d => d.parcel === location.hash.slice(1)) ? location.hash.slice(1) : 'E-06-d2', false);
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => sel && show(sel, false));
})();

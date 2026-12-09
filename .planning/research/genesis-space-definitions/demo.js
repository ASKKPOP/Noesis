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

  // ---------- exteriors by wing (operator 2026-12-04, 12 references; analysis in EXTERIOR.md) ----------
  // Every wing has its own hull skin and module kit; every part has a job (see EXTERIOR.md). No windows, no brands,
  // no safety yellow, no status green; lights are the accent, dim cyan, warm white, and red for position.
  const SKIN = { A: ['#e9e7e2', '#cbc8c1'], B: ['#b5a892', '#9c907b'], C: ['#5e4d40', '#45392f'], D: ['#8a95a3', '#727c89'], E: ['#3b4047', '#2b2f35'], F: ['#cfd3d6', '#b0b4b8'] };
  // hull finishes per wing (2026-12-08, D-V3-55): a module takes one by its parcel's hash, so a wing is not one paint
  const HULL_FINISH = { A: ['#eeece7', '#ded4bd', '#66798f', '#a3998a'], B: ['#a3998a', '#efede9', '#26292e', '#66798f', '#cc9e4d'], D: ['#ded4bd', '#8c4033', '#ededeb', '#66798f', '#a3998a'], E: ['#4a4f57', '#8a9199', '#8c4033', '#a3998a'], F: ['#f1f1ef', '#cc9e4d', '#336673', '#c9ccd0', '#b87347'] };
  const hullFinish = (d, w, k) => { const f = HULL_FINISH[w]; return f[Math.floor(rnd(d, 'fin' + k) * f.length) % f.length]; };
  const CARGO = ['#d9692e', '#2f8f9d', '#e6dac0', '#4a5563', '#8a4a2a', '#c0563a', '#3d7a8a'];
  function cylX(ctx, P, x0, x1, yc, zc, r, col, bands, opt) {   // a cylinder lying along the wing (opt.facets: armour)
    opt = opt || {}; const n = opt.facets || 12, fs = [], st = (opt.facets ? 2 * Math.PI / n : Math.PI / n), a0 = opt.facets ? -Math.PI / 2 : -Math.PI / 4, cnt = opt.facets ? n : n;
    for (let i = 0; i < cnt; i++) { const t0 = a0 + i * st, t1 = t0 + st, tm = (t0 + t1) / 2; if (Math.cos(tm) + Math.sin(tm) > -0.2) fs.push([t0, t1, tm]); }
    fs.sort((a, b) => (Math.cos(a[2]) + Math.sin(a[2])) - (Math.cos(b[2]) + Math.sin(b[2])));
    const pt = (x, t) => [x, yc + r * Math.cos(t), zc + r * Math.sin(t)];
    const face = (xa, xb, c) => fs.forEach(([t0, t1, tm]) => poly(ctx, P, [pt(xa, t0), pt(xb, t0), pt(xb, t1), pt(xa, t1)], shade(c, 0.62 + 0.45 * Math.max(0, 0.75 * Math.sin(tm) + 0.4 * Math.cos(tm))), 'rgba(0,0,0,.12)'));
    face(x0, x1, col);
    (bands || []).forEach(([a, b, c]) => face(a, b, c));
    if (opt.seams) fs.forEach(([t0]) => { if (Math.cos(t0) + Math.sin(t0) > 0) { const pa = P(...pt(x0 + 0.4, t0)), pb = P(...pt(x1 - 0.4, t0)); ctx.save(); ctx.shadowColor = opt.seams; ctx.shadowBlur = 6; ctx.beginPath(); ctx.moveTo(pa[0], pa[1]); ctx.lineTo(pb[0], pb[1]); ctx.strokeStyle = opt.seams; ctx.lineWidth = opt.big ? 1.8 : 1; ctx.stroke(); ctx.restore(); } });
    for (let xr = x0 + 2.5; xr < x1 - 1; xr += 5) { ctx.beginPath(); for (let k = 0; k <= 10; k++) { const q = P(...pt(xr, -Math.PI / 4 + k * Math.PI / 10)); k ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]); } ctx.strokeStyle = 'rgba(0,0,0,.22)'; ctx.lineWidth = 0.7; ctx.stroke(); }
    const nc = opt.facets || 24, cap = []; for (let k = 0; k < nc; k++) cap.push(pt(x1, a0 + k / nc * Math.PI * 2)); poly(ctx, P, cap, shade(col, 0.8), 'rgba(0,0,0,.35)');
    const cap2 = []; for (let k = 0; k < nc; k++) cap2.push([x1 + 0.02, yc + r * 0.62 * Math.cos(a0 + k / nc * Math.PI * 2), zc + r * 0.62 * Math.sin(a0 + k / nc * Math.PI * 2)]); poly(ctx, P, cap2, shade(col, 0.7), 'rgba(0,0,0,.3)');
  }
  function cylZ(ctx, P, x, y, z0, z1, r, col, band) {           // a standing tank
    const n = 10;
    for (let i = 0; i < n; i++) { const t0 = -Math.PI / 4 + i * Math.PI / n, t1 = t0 + Math.PI / n, tm = (t0 + t1) / 2;
      poly(ctx, P, [[x + r * Math.cos(t0), y + r * Math.sin(t0), z0], [x + r * Math.cos(t1), y + r * Math.sin(t1), z0], [x + r * Math.cos(t1), y + r * Math.sin(t1), z1], [x + r * Math.cos(t0), y + r * Math.sin(t0), z1]], shade(col, 0.6 + 0.4 * Math.max(0, Math.cos(tm))), 'rgba(0,0,0,.12)'); }
    if (band) for (let i = 0; i < n; i++) { const t0 = -Math.PI / 4 + i * Math.PI / n, t1 = t0 + Math.PI / n; poly(ctx, P, [[x + r * Math.cos(t0), y + r * Math.sin(t0), z1 - 1.4], [x + r * Math.cos(t1), y + r * Math.sin(t1), z1 - 1.4], [x + r * Math.cos(t1), y + r * Math.sin(t1), z1 - 0.9], [x + r * Math.cos(t0), y + r * Math.sin(t0), z1 - 0.9]], band); }
    const top = []; for (let k = 0; k < 20; k++) top.push([x + r * Math.cos(k / 20 * Math.PI * 2), y + r * Math.sin(k / 20 * Math.PI * 2), z1]); poly(ctx, P, top, shade(col, 1.1), 'rgba(0,0,0,.3)');
  }
  function redLight(ctx, P, x, y, z, big) { const t = P(x, y, z); ctx.fillStyle = PAL.red; ctx.beginPath(); ctx.arc(t[0], t[1], big ? 2.2 : 1.3, 0, 7); ctx.fill(); }
  function mast(ctx, P, x, y, h, big) { line(ctx, P, [x, y, 0], [x, y, h], '#d7dadd', big ? 1.6 : 1); [0.55, 0.8].forEach(f => line(ctx, P, [x - 1, y, h * f], [x + 1, y, h * f], '#d7dadd', 0.8)); redLight(ctx, P, x, y, h, big); }
  function valve(ctx, P, x, y, z, big) { ctx.beginPath(); for (let k = 0; k <= 12; k++) { const q = P(x, y + 0.7 * Math.cos(k / 12 * Math.PI * 2), z + 0.7 * Math.sin(k / 12 * Math.PI * 2)); k ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]); } ctx.strokeStyle = '#c8352b'; ctx.lineWidth = big ? 2 : 1.2; ctx.stroke(); }
  function fanDisc(ctx, P, cx, cy, z, r, rim, big) { ctx.beginPath(); for (let t = 0; t <= 32; t++) { const a = t / 32 * Math.PI * 2, q = P(cx + Math.cos(a) * r, cy + Math.sin(a) * r, z); t ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]); } ctx.fillStyle = '#15191f'; ctx.fill(); ctx.strokeStyle = rim; ctx.lineWidth = big ? 2.4 : 1.3; ctx.stroke();
    for (let t = 0; t < 14; t++) { const a = t / 14 * Math.PI * 2; line(ctx, P, [cx, cy, z], [cx + Math.cos(a) * r * 0.92, cy + Math.sin(a) * r * 0.92, z], '#5b636d', big ? 1.1 : 0.6); } }
  // the hull skin of the parcel's own face (ref 1): plates with recessed channels, hex hardpoints, slat vents
  function skin(ctx, P, d, L, ya, yb, big) {
    const pw = 3.5, ph = Math.min(4, yb - ya);
    for (let x = 0; x < L - 0.5; x += pw) for (let y = ya; y < yb - 0.5; y += ph) {
      const k = rnd(d, 'sk' + Math.round(x * 10) + ':' + y), x1 = Math.min(L, x + pw), y1 = Math.min(yb, y + ph), ch = 'rgba(0,0,0,.42)';
      poly(ctx, P, [[x + 0.35, y + 0.35, 0.02], [x1 - 0.35, y + 0.35, 0.02], [x1 - 0.35, y1 - 0.35, 0.02], [x + 0.35, y1 - 0.35, 0.02]], null, ch);
      if (k < 0.22) for (let q = 0; q < 4; q++) line(ctx, P, [x + 0.8, y + 0.9 + q * 0.45, 0.03], [x + 2.1, y + 0.9 + q * 0.45, 0.03], 'rgba(0,0,0,.55)', big ? 1.4 : 0.8);
      else if (k < 0.34) { const c = P(x1 - 0.35, y1 - 0.35, 0.04); ctx.fillStyle = 'rgba(30,34,40,.85)'; ctx.beginPath(); for (let t = 0; t < 6; t++) { const an = t * Math.PI / 3; ctx.lineTo(c[0] + Math.cos(an) * (big ? 3.2 : 1.8), c[1] + Math.sin(an) * (big ? 3.2 : 1.8)); } ctx.fill(); }
      else if (k < 0.46) line(ctx, P, [x + 0.35, y + ph / 2, 0.03], [x1 - 0.35, y + ph / 2, 0.03], 'rgba(0,0,0,.4)', big ? 1.6 : 0.9);   // a conduit channel across the plate
    }
  }
  // the module kit of each wing; parts are placed far to near (low y, then low x first)
  function wingKit(ctx, P, d, L, W, big) {
    const v = d.shell, acc = v.accentHex, w = d.wing, R = k => rnd(d, 'wk' + k);
    if (w === 'A') {   // hab wing: a white hab pod per home and its small annex pod, on saddles, a conduit and a link mast
      const x0 = 3, x1 = L - 3;
      for (let x = x0 + 2; x < x1 - 1; x += 7) { block(ctx, P, { x0: x - 0.6, x1: x + 0.6, y0: 9, y1: 19, z0: 0, z1: 2.2 }, '#8f949b', 0.2); }
      cylX(ctx, P, x0, x1, 14, 6.4, 5.6, hullFinish(d, 'A', 0), [[(x0 + x1) / 2 - 1, (x0 + x1) / 2 + 1, acc]]);
      for (let x = x0 + 6; x < x0 + 4 + (x1 - x0) * 0.42; x += 6) block(ctx, P, { x0: x - 0.5, x1: x + 0.5, y0: 24.5, y1: 29.5, z0: 0, z1: 1.2 }, '#8f949b', 0.2);
      cylX(ctx, P, x0 + 4, x0 + 4 + (x1 - x0) * 0.42, 27, 3.6, 3.2, '#e6e3dc', [[x0 + 5, x0 + 5.8, acc]]);
      cylX(ctx, P, 1.5, L - 1.5, 34, 0.9, 0.7, '#9aa1ab');
      mast(ctx, P, L - 5, 33, 9 + 5 * R('m'), big);
    } else if (w === 'B') {   // armoured office shells lit at the edges, dark truss and service boxes between, a dish
      const n = L > 44 ? 2 : 1, gap = 4, len = (L - 6 - gap * (n - 1)) / n;
      for (let i = 0; i < n; i++) { const xa = 3 + i * (len + gap);
        if (i > 0) { const xg = xa - gap; for (let t = 0; t < 4; t++) line(ctx, P, [xg, 12 + t * 3, 3 + (t % 2) * 5], [xg + gap, 12 + (t + 1) * 3, 3 + ((t + 1) % 2) * 5], '#3a3f46', big ? 2 : 1.2); block(ctx, P, { x0: xg + 0.5, x1: xg + gap - 0.5, y0: 14, y1: 22, z0: 0, z1: 4 }, '#3a3f46', 0.3); }
        for (let x = xa + 2; x < xa + len - 1; x += 6) block(ctx, P, { x0: x - 0.6, x1: x + 0.6, y0: 11, y1: 25, z0: 0, z1: 2 }, '#3a3f46', 0.2);
        cylX(ctx, P, xa, xa + len, 18, 8.2, 7.4, hullFinish(d, 'B', i), [[xa + len * 0.5 - 0.4, xa + len * 0.5 + 0.4, '#3a3f46']], { facets: 8, seams: acc, big }); }
      block(ctx, P, { x0: 3, x1: L - 3, y0: 34, y1: 37, z0: 0, z1: 1.6 }, '#3a3f46', 0.2);
      { const cx = L - 6, cy = 36, z = 6; line(ctx, P, [cx, cy, 1.6], [cx, cy, z], '#c9cdd4', big ? 2 : 1.2); ctx.beginPath(); for (let t = 0; t <= 20; t++) { const a = t / 20 * Math.PI * 2, q = P(cx + Math.cos(a) * 2.2, cy + Math.sin(a) * 1.2, z + Math.sin(a) * 1.4); t ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]); } ctx.fillStyle = '#e8e6e1'; ctx.fill(); ctx.strokeStyle = 'rgba(0,0,0,.35)'; ctx.stroke(); }
      mast(ctx, P, 5, 36, 10 + 4 * R('m'), big);
    } else if (w === 'C') {   // cargo wing: a spine with rows of colour-coded containers held by clamps, a docking port
      block(ctx, P, { x0: 1.5, x1: L - 1.5, y0: 18, y1: 22, z0: 0, z1: 2.4 }, '#2c3036', 0.3);
      const cells = [];
      for (let x = 2.5; x < L - 5; x += 3.1) for (const [ya, yb] of [[3, 17], [23, 37]]) for (let y = ya; y < yb - 0.5; y += 4.8) {
        const hgt = 1 + Math.floor(R('st' + x + ':' + y) * 3); for (let z = 0; z < hgt; z++) cells.push({ x, y, z, c: CARGO[Math.floor(R('cc' + x + ':' + y + ':' + z) * CARGO.length)] }); }
      cells.sort((a, b) => (a.x + a.y) - (b.x + b.y) || a.z - b.z).forEach(q => block(ctx, P, { x0: q.x, x1: q.x + 2.8, y0: q.y, y1: q.y + 4.4, z0: q.z * 2.7, z1: q.z * 2.7 + 2.55 }, q.c, 0.15, bb => { for (let k = 1; k < 4; k++) line(ctx, P, [bb.x0 + 0.1, bb.y1 + 0.01, bb.z0 + k * 0.64], [bb.x1 - 0.1, bb.y1 + 0.01, bb.z0 + k * 0.64], 'rgba(0,0,0,.25)', 0.6); }));
      for (let x = 2.5; x < L - 5; x += 6.2) { block(ctx, P, { x0: x - 0.3, x1: x + 0.1, y0: 2.4, y1: 37.6, z0: 0, z1: 0.9 }, '#24282d', 0.1); redLight(ctx, P, x, 37.6, 1.2, big); }
      cylX(ctx, P, L - 4.5, L - 1.2, 20, 3.6, 2.6, '#9aa1ab', [[L - 2.2, L - 1.6, acc]]);
    } else if (w === 'D') {   // cylinder hab ring: banded modules joined end to end, ribbed rings, a truss bridge, valve wheels
      const band = ['#b0613a', '#4f6d8a', '#8a6a4a', '#6b5b7b'][Math.floor(R('band') * 4)], n = L > 44 ? 3 : 2, len = (L - 6 - 2 * (n - 1)) / n;
      for (let x = 3; x < L - 3; x += 4) { line(ctx, P, [x, 31, 0], [x, 31, 4], '#8d9298', big ? 1.6 : 1); line(ctx, P, [x, 31, 4], [x + 4, 31, 4], '#8d9298', big ? 1.6 : 1); line(ctx, P, [x, 31, 0], [x + 4, 31, 4], 'rgba(141,146,152,.7)', 0.7); }
      for (let i = 0; i < n; i++) { const xa = 3 + i * (len + 2); cylX(ctx, P, xa, xa + len, 16, 6.2, 5.4, hullFinish(d, 'D', i), [[xa + 0.6, xa + 1.6, band], [xa + len - 1.6, xa + len - 0.6, '#9da1a6']]); if (i < n - 1) cylX(ctx, P, xa + len, xa + len + 2, 16, 6.2, 2.4, '#9da1a6'); }
      cylX(ctx, P, 2, L - 2, 26, 1.1, 0.8, '#b9bcc0');
      for (let x = 6; x < L - 4; x += 9) valve(ctx, P, x, 26.9, 1.9, big);
    } else if (w === 'E') {   // industrial hull: foundry hulls and heat stacks, a gantry crane and a robot arm
      const n = L > 44 ? 3 : 2, len = (L - 6 - 2 * (n - 1)) / n;
      for (let i = 0; i < n; i++) { const xa = 3 + i * (len + 2), h = 6 + 4 * R('eh' + i);
        if (i > 0) cylX(ctx, P, xa - 2, xa, 12, 2.2, 1.1, '#6b7078');
        // a machine, not a hall (2026-12-08, D-V3-55): a framed eight-sided foundry hull with radiator fins along its back, or a
        // manifold with two heat stacks
        const hc = hullFinish(d, 'E', i), dk = '#26292e';
        if (i % 2 === 0) { cylX(ctx, P, xa + 1.5, xa + len - 1.5, 17, 5.2, 5, hc, [0.25, 0.5, 0.75].map(f => [xa + len * f, xa + len * f + 0.6, dk]), { facets: 8, seams: '#ff8a3a', big });
          for (let x = xa + len * 0.2; x < xa + len * 0.8; x += 1.4) block(ctx, P, { x0: x, x1: x + 0.25, y0: 14, y1: 20, z0: 10.2, z1: 12.2 }, '#c9ccd0', 0.04); }
        else { block(ctx, P, { x0: xa, x1: xa + len, y0: 8, y1: 26, z0: 0, z1: 2.2 }, hc, 0.4);
          for (const fx of [0.3, 0.7]) { const r = Math.min(len * 0.16, 5), zt = 5 + h * 0.5; cylZ(ctx, P, xa + len * fx, 17, 2.2, zt, r, hc, '#ff8a3a'); cylZ(ctx, P, xa + len * fx, 17, zt, zt + 2, r * 0.45, dk); } } }
      for (const xg of [4, L - 4]) { line(ctx, P, [xg, 2, 0], [xg, 2, 15], '#8d9298', big ? 2.2 : 1.3); line(ctx, P, [xg, 36, 0], [xg, 36, 15], '#8d9298', big ? 2.2 : 1.3); line(ctx, P, [xg, 2, 15], [xg, 36, 15], '#8d9298', big ? 2.2 : 1.3); }
      line(ctx, P, [4, 19, 15], [L - 4, 19, 15], '#a3a8ad', big ? 2.6 : 1.5); const tx = 4 + (L - 8) * (0.3 + 0.4 * R('tx')); block(ctx, P, { x0: tx - 1, x1: tx + 1, y0: 18, y1: 20, z0: 13.8, z1: 15.6 }, '#c8352b', 0.1); line(ctx, P, [tx, 19, 13.8], [tx, 19, 10], '#d7dadd', 0.8);
      { const ax = L - 7, ay = 34; block(ctx, P, { x0: ax - 1, x1: ax + 1, y0: ay - 1, y1: ay + 1, z0: 0, z1: 1 }, '#3a3f46', 0.1); line(ctx, P, [ax, ay, 1], [ax - 2, ay - 2, 6], '#d9dde2', big ? 3 : 1.8); line(ctx, P, [ax - 2, ay - 2, 6], [ax - 6, ay - 3, 4], '#d9dde2', big ? 2.6 : 1.5); }
      for (let x = 3; x < L - 3; x += 5) block(ctx, P, { x0: x, x1: x + 1, y0: 37, y1: 38.4, z0: 0, z1: 0.8 }, '#24282d', 0.1);
    } else if (w === 'F') {   // service truss: tank bundle, radiator fins, a solar array, valve wheels
      const zt = 12; for (let x = 2; x <= L - 2; x += 6) { for (const y of [3, 37]) line(ctx, P, [x, y, 0], [x, y, zt], '#9aa1ab', big ? 1.6 : 1); line(ctx, P, [x, 3, zt], [x, 37, zt], '#9aa1ab', big ? 1.4 : 0.9); }
      line(ctx, P, [2, 3, zt], [L - 2, 3, zt], '#9aa1ab', big ? 1.4 : 0.9); line(ctx, P, [2, 37, zt], [L - 2, 37, zt], '#9aa1ab', big ? 1.4 : 0.9);
      for (const g0 of [4, 4 + (L - 12) / 2 + 1]) for (let x = g0; x < g0 + (L - 12) / 2 - 1; x += 1.6) block(ctx, P, { x0: x, x1: x + 0.3, y0: 5, y1: 14, z0: 0, z1: 8 }, '#c9ccd0', 0.05);
      for (const [y, z] of [[20, 2.6], [26, 2.6], [23, 7.4]]) cylX(ctx, P, 4, L - 6, y, z, 2.5, hullFinish(d, 'F', y), [[L - 9, L - 8.3, acc]]);
      cylX(ctx, P, 3, L - 3, 30.5, 1.0, 0.7, '#b9bcc0'); for (let x = 8; x < L - 8; x += 14) valve(ctx, P, x, 31.3, 1.9, big);
      { const sx = L - 5; line(ctx, P, [sx, 33, 0], [sx, 33, 8], '#9aa1ab', big ? 1.8 : 1); poly(ctx, P, [[sx - 5, 29, 8], [sx + 4, 29, 8], [sx + 4, 37, 12], [sx - 5, 37, 12]], '#1f3354', 'rgba(140,170,220,.6)'); for (let k = 1; k < 6; k++) line(ctx, P, [sx - 5 + k * 1.5, 29, 8], [sx - 5 + k * 1.5, 37, 12], 'rgba(140,170,220,.5)', 0.6); line(ctx, P, [sx - 5, 33, 10], [sx + 4, 33, 10], 'rgba(140,170,220,.5)', 0.6); }
    }
  }

  // deck 2's own band of the wing's side wall (4.5 m high): the wing's kit at that size, standing out of the wall
  function sideKit(ctx, P, d, L, ya, yb, big) {
    const v = d.shell, acc = v.accentHex, w = d.wing, ym = (ya + yb) / 2, R = k => rnd(d, 'sk2' + k);
    if (w === 'A') { const h = (L - 8) / 2; for (let i = 0; i < 2; i++) { const xa = 3 + i * (h + 2); cylX(ctx, P, xa, xa + h, ym, 2.1, 1.9, hullFinish(d, 'A', i), [[xa + h / 2 - 0.4, xa + h / 2 + 0.4, acc]]); } }
    else if (w === 'B') { const h = (L - 8) / 2; for (let i = 0; i < 2; i++) { const xa = 3 + i * (h + 2); cylX(ctx, P, xa, xa + h, ym, 2.3, 2.0, hullFinish(d, 'B', i), null, { facets: 8, seams: acc, big }); } }
    else if (w === 'C') { for (let x = 2.5; x < L - 3; x += 3.1) { const n = 1 + Math.floor(R('c' + x) * 2); for (let z = 0; z < n; z++) block(ctx, P, { x0: x, x1: x + 2.8, y0: ya + 0.4, y1: yb - 0.4, z0: z * 1.9, z1: z * 1.9 + 1.8 }, CARGO[Math.floor(R('cc' + x + z) * CARGO.length)], 0.12); } for (let x = 2.5; x < L - 3; x += 6.2) redLight(ctx, P, x, yb - 0.2, 0.6, big); }
    else if (w === 'D') { const band = ['#b0613a', '#4f6d8a', '#8a6a4a', '#6b5b7b'][Math.floor(R('band') * 4)], h = (L - 8) / 3; for (let i = 0; i < 3; i++) { const xa = 3 + i * (h + 1); cylX(ctx, P, xa, xa + h, ym, 2.1, 1.9, hullFinish(d, 'D', i), [[xa + 0.4, xa + 1.0, band]]); } for (let x = 6; x < L - 4; x += 10) valve(ctx, P, x, yb - 0.3, 0.9, big); }
    else if (w === 'E') { const h = (L - 8) / 2; for (let i = 0; i < 2; i++) { const xa = 3 + i * (h + 2); cylX(ctx, P, xa, xa + h, ym, 2.1, 1.9, hullFinish(d, 'E', i), [[xa + h / 2 - 0.3, xa + h / 2 + 0.3, '#26292e']], { facets: 8, seams: '#ff8a3a', big }); } }
    else if (w === 'F') { for (let x = 3; x < L - 10; x += 1.4) block(ctx, P, { x0: x, x1: x + 0.25, y0: ya + 0.3, y1: yb - 0.3, z0: 0, z1: 3.6 }, '#c9ccd0', 0.04); cylX(ctx, P, L - 9, L - 2, ym, 1.4, 1.3, '#f1f1ef', [[L - 4, L - 3.5, acc]]); }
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
      const SK = SKIN[d.wing] || ['#7d848e', '#5d636c'], plate = Math.round(s / seg) % 2 ? SK[1] : SK[0];
      poly(ctx, P, [[s, 0, 0], [e, 0, 0], [e, FW, 0], [s, FW, 0]], shade(side ? SK[1] : plate, (mine ? 1.0 : 0.62) * fade), 'rgba(0,0,0,.35)');
      poly(ctx, P, [[s, FW, -TH], [e, FW, -TH], [e, FW, 0], [s, FW, 0]], shade(side ? plate : SK[1], 0.6 * fade), 'rgba(0,0,0,.4)');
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
      // deck 2 owns its band of the side wall: edge lights, the wing's skin and kit (EXTERIOR.md), masts standing out, beacon, painted code
      const [ya, yb] = bandY(2), ym = (ya + yb) / 2;
      edge([yb, 0.04], [ya, 0.04]); line(ctx, P, [0, ya, 0.04], [0, yb, 0.04], acc, edgeW); line(ctx, P, [L, ya, 0.04], [L, yb, 0.04], acc, edgeW);
      skin(ctx, P, d, L, ya, yb, big);
      sideKit(ctx, P, d, L, ya, yb, big);
      for (let m = 0; m < Math.max(1, v.antennas); m++) { const ax = L * (0.15 + 0.7 * rnd(d, 'ax' + m)), h = 7 + 8 * rnd(d, 'ah' + m); line(ctx, P, [ax, ym, 0], [ax, ym, h], '#d7dadd', big ? 1.8 : 1); [0.5, 0.75].forEach(f => line(ctx, P, [ax - 1, ym, h * f], [ax + 1, ym, h * f], '#d7dadd', 0.8)); const t = P(ax, ym, h); ctx.fillStyle = PAL.red; ctx.beginPath(); ctx.arc(t[0], t[1], big ? 2.6 : 1.5, 0, 7); ctx.fill(); }
      if (v.beacon) glow(ctx, P(L - 2, ym, 0.6), acc, big);
      code(ctx, P(L * 0.05, yb - 0.6, 0.05), d, acc, big);
      return;
    }
    edge([W, 0.03], [W - 0.8, 0.03]); line(ctx, P, [0, 0, 0.03], [0, W, 0.03], acc, edgeW); line(ctx, P, [L, 0, 0.03], [L, W, 0.03], acc, edgeW);
    // the hull skin and this wing's module kit (EXTERIOR.md); the painted parcel code stays on the face
    skin(ctx, P, d, L, 0, W, big);
    code(ctx, P(L * 0.05, W - 1.5, 0.05), d, acc, big);
    wingKit(ctx, P, d, L, W, big);
    if (v.beacon) glow(ctx, P(L - 3, 3, 3), acc, big);
  }
  function glow(ctx, t, acc, big) { const r = big ? 14 : 8, rg = ctx.createRadialGradient(t[0], t[1], 0, t[0], t[1], r); rg.addColorStop(0, acc); rg.addColorStop(1, 'rgba(0,0,0,0)'); ctx.fillStyle = rg; ctx.beginPath(); ctx.arc(t[0], t[1], r, 0, 7); ctx.fill(); }
  function code(ctx, p, d, acc, big) { ctx.save(); ctx.font = '600 ' + (big ? 13 : 8) + 'px ui-monospace,monospace'; ctx.fillStyle = 'rgba(236,234,228,.9)'; ctx.fillText(d.parcel, p[0], p[1]); ctx.fillStyle = acc; ctx.fillRect(p[0] - (big ? 6 : 4), p[1] - (big ? 10 : 7), big ? 3 : 2, big ? 10 : 7); ctx.restore(); }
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
  // ---------- what every object is for (operator 2026-12-04: "every object required what function, what purpose") ----------
  // One plain sentence per part kind. A part with no entry here is not drawn and is listed as "no purpose written".
  const FUNC = {
    compute_column: 'The Nous\'s own compute: its mind runs here. The room is built round it.',
    console_table: 'Where the Nous reads and steers its own state: goals, memory, tasks.',
    display_sheet: 'A glass monitor for one thing the room must show: the Nous\'s state, a queue, a board. Clear glass, so the room stays in view.',
    seat: 'A place for a visiting Nous or person to stay while they work or talk here.',
    light_ring: 'The work light over the room\'s centre; it marks where the room\'s main job happens.',
    light: 'Task light over one work spot.',
    meeting_table: 'Where two or more parties sit to agree something: a deal, a plan, a verdict.',
    work_desk: 'One worker\'s station: a surface and a terminal for paid work.',
    workbench: 'A bench where a physical part is assembled, repaired or tested.',
    code_bench: 'A bench for writing and testing code before it is offered as a skill.',
    drafting_table: 'Where a design is drawn before it is built.',
    wiki_desk: 'Where the Nous writes its durable notes (its personal wiki).',
    contract_desk: 'Where a Work Card contract is read, signed and filed.',
    research_terminal: 'A terminal for searching sources and collecting findings.',
    skill_terminal: 'A terminal where a skill is demonstrated and licensed.',
    civic_terminal: 'A terminal for the Nous\'s civic acts: reading laws, voting, filing.',
    dues_terminal: 'Where a member checks and pays what it owes.',
    search_terminal: 'A public terminal to search the Grid\'s open information before entering.',
    synthesis_table: 'A round table where findings are laid out and merged into one answer.',
    lectern: 'Where one speaker teaches a group.',
    task_board: 'Shows the room\'s open tasks and who holds each.',
    notice_board: 'Shows notices every visitor must be able to read.',
    telos_board: 'Shows the Nous\'s long-horizon goals, so its work stays pointed at them.',
    clock_face: 'Shows Grid time (the tick), which every deadline is counted in.',
    deed_journal: 'The record of this holding\'s deeds and transfers.',
    guestbook: 'Records who visited, with their consent.',
    mailbox: 'Where messages for the owner are left while it is away.',
    approval_tray: 'Holds requests waiting for the owner\'s yes or no.',
    memory_stack: 'Shelved memory modules: knowledge the Nous keeps and can re-read.',
    memory_cabinet: 'Locked storage for memory that must not be changed.',
    records_archive: 'Sealed cabinets of public records; anyone may ask to read them.',
    library_stack: 'Open shelves of knowledge modules anyone may read.',
    shelf: 'Open stock on display for buyers.',
    storage_rack: 'Stock and parts kept until they are needed or sold.',
    cargo_crate: 'Goods packed for delivery to another parcel.',
    counter: 'Where a seller and a buyer meet and settle a trade.',
    kiosk: 'A self-service point: browse a catalogue and order without a clerk.',
    reception_desk: 'The first stop for a visitor: say who you are and what you came for.',
    service_desk: 'A public desk where one of the Grid\'s services is asked for.',
    partition: 'Divides the room so two jobs do not disturb each other.',
    guard_rail: 'Keeps people out of a machine\'s working area.',
    floor_marking: 'Painted lanes on the deck: where to walk and where loads move.',
    truss_column: 'Carries the load of heavy equipment above.',
    fabricator: 'Makes parts from a design: the room\'s production machine.',
    robot_arm: 'Moves and assembles parts at the bench.',
    gantry_crane: 'Lifts loads too heavy to carry across the room.',
    server_rack: 'Compute for hire: it runs other Nous\'s jobs.',
    compute_rack: 'Extra compute for the owner\'s own work.',
    battery_bank: 'Stored power that carries the room when supply stops.',
    life_support_unit: 'Keeps air, pressure and temperature in range.',
    pipe_run: 'Carries coolant or air between machines.',
    fan_housing: 'Moves air through the room to carry heat away.',
    control_console: 'Where an operator watches and controls the room\'s systems.',
    power_core: 'Makes the Grid\'s heat, which the turbines turn into electricity.',
    turbine_generator: 'Turns the core\'s heat into electric power.',
    switchgear: 'Feeds power to one area of the Grid and can cut it off.',
    speaker_dais: 'Where a member of the Polis speaks to the assembly.',
    assembly_seat: 'A seat and vote key for one member of the Polis.',
    vote_display: 'Shows each vote\'s tally to everyone in the chamber.',
    passport_booth: 'Where a DID is shown and checked before entry.',
    entry_gate: 'Opens only for a verified DID: the Grid\'s border.',
    info_wall: 'Shows the Grid\'s public information to anyone arriving.',
  };
  // the room's own structure, the same in every room
  const STRUCTURE = [
    ['Hull-camera screen', 'Shows outside through a camera. A Grid has no windows (D-V3-50).'],
    ['Ceiling light ring and strips', 'The room\'s main light; the ring sits over the centre of work.'],
    ['Ceiling soffit with monitors', 'Shows the room\'s status to anyone inside.'],
    ['Floor light ring and bands', 'Mark the centre of work and the walking lanes round it.'],
    ['Skirting light and wall coves', 'Low light along the deck so edges are seen; walls curve into deck and ceiling so nothing catches.'],
    ['Wall pillars with accent bands', 'Carry the ceiling; the band colour is the parcel\'s accent, so you know whose room it is.'],
  ];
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
    const { grad, bloom } = o, tags = o.tags || [];
    const note = (k, x, y, z) => { if (!tags.some(q => q.k === k)) tags.push({ k, p: P(x, y, z) }); };
    const { hw, H, Dp, fz, e, acc, tone, r } = o, parts = parseParts(a.interiorParts, d.zoneKind === 'home'), has = k => parts.some(p => p.k === k);
    const cmds = []; const at = (z, f) => cmds.push([z, f]);
    const objCol = col => { if (THEME) return themeCol(col); const m = /^#([0-9a-f]{6})$/i.exec(col || ''); if (!m) return col; const n = parseInt(m[1], 16), R2 = n >> 16, G2 = (n >> 8) & 255, B2 = n & 255; if (Math.max(R2, G2, B2) - Math.min(R2, G2, B2) > 30) return col; const L = 0.3 * R2 + 0.59 * G2 + 0.11 * B2; return L < 95 ? '#d2b88f' : L < 170 ? '#e0cfb2' : col; };
    const box = (x0, x1, y0, y1, z0, z1, col, edge, det) => {
      col = objCol(col);
      // a soft contact shadow on the deck
      if (y0 < 0.05) { const a0 = P(x0, 0, z0), a1 = P(x1, 0, z0); ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.6)'; ctx.shadowBlur = Math.max(4, Math.abs(a1[0] - a0[0]) * 0.12); quad([[x0 - 0.08, 0.003, z0 - 0.06], [x1 + 0.08, 0.003, z0 - 0.06], [x1 + 0.08, 0.003, z1 + 0.06], [x0 - 0.08, 0.003, z1 + 0.06]], 'rgba(0,0,0,.32)'); ctx.restore(); }
      if (y1 < e) quad([[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]], grad([0, y1, z1], [0, y1, z0], shade(col, 1.0), shade(col, 1.16)));
      if (x0 > 0) quad([[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], grad([x0, y1, z0], [x0, y0, z0], shade(col, 0.86), shade(col, 0.62)));
      if (x1 < 0) quad([[x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0]], grad([x1, y1, z0], [x1, y0, z0], shade(col, 0.86), shade(col, 0.62)));
      quad([[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0]], grad([0, y1, z0], [0, y0, z0], shade(col, 1.06), shade(col, 0.8)));
      seg([x0 + 0.02, y1 - 0.015, z0 - 0.005], [x1 - 0.02, y1 - 0.015, z0 - 0.005], 'rgba(255,255,255,.55)', 1.4); // bevel highlight
      if (y0 < 0.05) quad([[x0 - 0.1, 0.004, z0 - 0.1], [x1 + 0.1, 0.004, z0 - 0.1], [x1, 0.12, z0 - 0.002], [x0, 0.12, z0 - 0.002]], grad([0, 0.12, z0], [0, 0, z0], shade(col, 0.82), shade(col, 0.95))); // a fillet into the deck
      // front detail: inset panels with seams, a vent, a status light per panel
      const fa = P(x0, y1, z0), fb = P(x1, y0, z0);
      if (det !== false && fb[1] - fa[1] > 14 && fb[0] - fa[0] > 14) {
        const n = Math.max(1, Math.round((x1 - x0) / 0.75)), pw = (x1 - x0) / n, ins = Math.min(0.08, pw * 0.12), ytop = y1 - Math.min(0.14, (y1 - y0) * 0.18);
        for (let k = 0; k < n; k++) {
          const a = x0 + k * pw + ins, b = x0 + (k + 1) * pw - ins;
          quad([[a, y0 + 0.1, z0 - 0.006], [b, y0 + 0.1, z0 - 0.006], [b, ytop, z0 - 0.006], [a, ytop, z0 - 0.006]], grad([0, ytop, z0], [0, y0, z0], 'rgba(255,255,255,.10)', 'rgba(90,60,35,.10)'), 'rgba(90,60,35,.25)', 1);
          seg([a + 0.01, ytop - 0.015, z0 - 0.007], [b - 0.01, ytop - 0.015, z0 - 0.007], 'rgba(255,255,255,.35)', 1);
          if (y1 - y0 > 0.55 && r('vent' + x0 + k + z0) < 0.5) for (let q = 0; q < 4; q++) seg([a + (b - a) * 0.2, y0 + 0.2 + q * 0.06, z0 - 0.007], [a + (b - a) * 0.8, y0 + 0.2 + q * 0.06, z0 - 0.007], 'rgba(0,0,0,.35)', 1);
          const lq = P(b - 0.06, ytop - 0.07, z0 - 0.008); ctx.fillStyle = r('led' + x0 + k) < 0.7 ? acc : PAL.cyan; ctx.globalAlpha = 0.9; ctx.fillRect(lq[0] - 1.5, lq[1] - 1.5, 3, 3); ctx.globalAlpha = 1;
        }
      }
      if (edge) bloom(edge, 8, () => seg([x0 + 0.05, y1 - 0.06, z0 - 0.01], [x1 - 0.05, y1 - 0.06, z0 - 0.01], edge, 1.8));
    };
    const screenOn = (x0, x1, y0, y1, z) => o.holo((u, w) => [x0 - 0.08 + u * (x1 - x0 + 0.16), y0 + w * (y1 - y0 + 0.22), z - 0.01], 'so' + x0 + ':' + z, true);
    const cush = o.warm ? '#c98a4e' : '#56606b';
    const seat = (x, z) => { box(x - 0.3, x + 0.3, 0, 0.2, z - 0.3, z + 0.3, o.warm ? '#efe6d8' : '#c9cdd4', null, false); box(x - 0.27, x + 0.27, 0.2, 0.42, z - 0.27, z + 0.27, cush, null, false); box(x - 0.27, x + 0.27, 0.42, 0.85, z + 0.16, z + 0.3, cush, null, false); };
    const cyl = (x, z, rad, y0, y1, col, band) => { col = objCol(col); const c0 = P(x - rad, y1, z), c1 = P(x + rad, y0, z), cg = ctx.createLinearGradient(c0[0], 0, c1[0], 0); cg.addColorStop(0, o.warmify(shade(col, 0.72))); cg.addColorStop(0.45, o.warmify(shade(col, 1.12))); cg.addColorStop(1, o.warmify(shade(col, 0.78))); if (y0 < 0.05) ring('y', [x, 0.01, z], rad * 1.25, shade(col, 0.9), null); ctx.fillStyle = cg; ctx.fillRect(c0[0], c0[1], c1[0] - c0[0], c1[1] - c0[1]); ring('y', [x, y1, z], rad, shade(col, 1.15), null); if (band) for (let y = y0 + 0.5; y < y1; y += 0.9) seg([x - rad, y, z - 0.01], [x + rad, y, z - 0.01], band, 2); };
    // a desk-like piece by kind, front face at z, centred at x
    function piece(k, x, z, w) {
      w = w || 1.5; note(k, x, 1.0, z);
      if (k === 'kiosk') { at(z, () => { box(x - 0.35, x + 0.35, 0, 1.3, z, z + 0.5, '#d9dde2', acc); screenOn(x - 0.3, x + 0.3, 1.32, 1.8, z + 0.25); }); return; }
      if (k === 'entry_gate') { at(z, () => { box(x - 1.1, x - 0.85, 0, 2.2, z, z + 0.6, '#c9cdd4', null); box(x + 0.85, x + 1.1, 0, 2.2, z, z + 0.6, '#c9cdd4', null); box(x - 1.1, x + 1.1, 2.2, 2.4, z, z + 0.6, '#9aa1a8', acc); seg([x - 0.85, 1.1, z - 0.01], [x + 0.85, 1.1, z - 0.01], 'rgba(95,212,230,.7)', 2); }); return; }
      if (k === 'passport_booth') { at(z, () => { box(x - 0.9, x + 0.9, 0, 1.1, z, z + 1.6, '#d9dde2', acc); quad([[x - 0.85, 1.1, z - 0.01], [x + 0.85, 1.1, z - 0.01], [x + 0.85, 2.2, z - 0.01], [x - 0.85, 2.2, z - 0.01]], 'rgba(150,220,235,.3)', 'rgba(191,244,251,.7)'); box(x - 0.9, x + 0.9, 2.2, 2.35, z, z + 1.6, '#3a3f46', null); }); return; }
      if (k === 'fabricator') { at(z, () => { box(x - 1.2, x + 1.2, 0, 1.9, z, z + 1.5, '#d9dde2', acc); quad([[x - 0.95, 0.7, z - 0.01], [x + 0.95, 0.7, z - 0.01], [x + 0.95, 1.6, z - 0.01], [x - 0.95, 1.6, z - 0.01]], 'rgba(120,220,240,.35)', 'rgba(191,244,251,.8)'); glowAt([x, 1.1, z], 30, 'rgba(95,212,230,.35)'); }); return; }
      if (k === 'synthesis_table') { at(z, () => { ring('y', [x, 0.76, z + 1], 1.3, '#e6e8ea', tone, 2); box(x - 0.3, x + 0.3, 0, 0.74, z + 0.8, z + 1.2, '#9aa1a8', null); }); return; }
      if (k === 'meeting_table') { at(z, () => box(x - w * 0.9, x + w * 0.9, 0.62, 0.76, z, z + 1.2, '#e6e8ea', tone)); return; }
      if (o.canopy && /counter|kiosk/.test(k)) at(z - 0.02, () => { for (const e2 of [-1, 1]) seg([x + e2 * (w / 2 - 0.05), 1.0, z + 0.05], [x + e2 * (w / 2 - 0.05), 2.35, z + 0.05], '#efe6d6', 3); box(x - w / 2 - 0.1, x + w / 2 + 0.1, 2.3, 2.62, z - 0.25, z + 0.8, '#e9dcc6', null, false); o.holo((u, w2) => [x - w / 2 + u * w, 2.34 + w2 * 0.24, z - 0.27], 'sign' + x + ':' + z, true); }); // a shop counter stands under a canopy with a glass sign band
      if (o.big && k === 'workbench') w = Math.max(w, 2.2);
      const tall = /counter|service_desk|reception_desk|guestbook|mailbox/.test(k), term = /terminal|console|wiki|contract|code|drafting|approval|deed|dues/.test(k);
      const col = /workbench|code_bench/.test(k) ? '#8e959e' : tall ? '#e2e5e8' : '#2f353c';
      at(z, () => { box(x - w / 2, x + w / 2, 0, tall ? 1.05 : 0.76, z, z + 0.75, col, tall ? acc : tone); if (term || tall) screenOn(x - w * 0.3, x + w * 0.3, (tall ? 1.07 : 0.78), (tall ? 1.55 : 1.25), z + 0.4); if (k === 'workbench' && has('robot_arm')) { seg([x, 0.76, z + 0.4], [x - 0.4, 1.6, z + 0.5], '#c9cdd4', 2.4); seg([x - 0.4, 1.6, z + 0.5], [x - 0.8, 1.1, z + 0.3], '#c9cdd4', 2); } });
    }
    // a wall unit by style, against the side wall s at z
    function wallUnit(style, s, z, len, kind) {
      note(kind, s * (hw - 1.5), 1.5, z + len / 2);
      if (o.tall && style === 'lsu') { at(z, () => { cyl(s * (hw - 1.5), z + len / 2, 0.95, 0, o.yv - 0.3, '#f1e9dc', acc); ring('y', [s * (hw - 1.5), o.yv - 0.3, z + len / 2], 0.95, '#f6efe2', 'rgba(255,255,255,.6)', 1.2); }); return; } // plant rooms: a tank to the ceiling
      const xi = s * (hw - 0.6), xo = s * (hw - (o.tall ? 1.9 : 1.5)), x0 = Math.min(xi, xo), x1 = Math.max(xi, xo), h = style === 'crate' ? 1.0 : o.tall && /rack|battery|switch|cabinet|stack/.test(style) ? o.yv - 0.25 : style === 'lsu' ? 2.6 : 2.2;
      at(z, () => {
        if (style === 'turbine') { box(x0, x1, 0, 1.6, z, z + len, '#b9c0c8', null); for (let q = 0.4; q < len; q += 0.6) seg([s > 0 ? x0 : x1, 0.2, z + q], [s > 0 ? x0 : x1, 1.5, z + q], 'rgba(60,66,74,.6)', 1.4); seg([s > 0 ? x0 : x1, 0.8, z], [s > 0 ? x0 : x1, 0.8, z + len], acc, 2); return; }
        if (style === 'infowall') { const n2 = Math.max(1, Math.round(len / 1.7)); for (let q = 0; q < n2; q++) { const za = z + q * len / n2 + 0.08, zl = len / n2 - 0.16; o.holo((u, w) => [s * (hw - 0.14), 0.75 + w * 2.2, s < 0 ? za + u * zl : za + zl - u * zl], 'iw' + s + z + q); } return; }
        const col = style === 'rack' || style === 'switch' ? '#e2d4bd' : style === 'battery' ? '#d6c2a2' : style === 'lsu' ? '#f1e9dc' : style === 'crate' ? '#c9a77c' : '#ece2d0';
        box(x0, x1, 0, h, z, z + len, col, null, false);
        { const fxx = s > 0 ? x0 - 0.012 : x1 + 0.012, rows = Math.max(3, Math.round(h / 0.36)), cols = Math.max(1, Math.round(len / 0.55));
          for (let i2 = 0; i2 < rows; i2++) for (let j2 = 0; j2 < cols; j2++) { const y0m = 0.08 + i2 * (h - 0.12) / rows, y1m = y0m + (h - 0.12) / rows - 0.04, z0m = z + 0.05 + j2 * (len - 0.1) / cols, z1m = z0m + (len - 0.1) / cols - 0.04;
            quad([[fxx, y0m, z0m], [fxx, y1m, z0m], [fxx, y1m, z1m], [fxx, y0m, z1m]], null, 'rgba(0,0,0,.3)', 1);
            const kind = r('mod' + s + z + i2 + j2);
            if (kind < 0.25) seg([fxx, (y0m + y1m) / 2, z0m + 0.08], [fxx, (y0m + y1m) / 2, z1m - 0.08], 'rgba(255,255,255,.45)', 1.4); // a handle
            else if (kind < 0.4) ring('x', [fxx, (y0m + y1m) / 2, (z0m + z1m) / 2], Math.min(0.12, (y1m - y0m) * 0.4), 'rgba(0,0,0,.35)', 'rgba(255,255,255,.3)', 1); // a round vent
            else if (kind < 0.55) { const q = P(fxx, y1m - 0.05, z1m - 0.06); ctx.fillStyle = kind < 0.47 ? acc : PAL.cyan; ctx.fillRect(q[0] - 1.5, q[1] - 1.5, 3, 3); } } }
        const fx = s > 0 ? x0 - 0.01 : x1 + 0.01;
        if (style === 'rack' || style === 'switch') for (let j = 0; j < 7; j++) { const q = P(fx, 0.3 + j * 0.27, z + 0.2); ctx.fillStyle = r('led' + s + z + j) < 0.55 ? PAL.cyan : 'rgba(95,212,230,.25)'; ctx.fillRect(q[0], q[1], 2, 1); }
        if (style === 'battery') for (let j = 0; j < 4; j++) seg([fx, 0.3 + j * 0.45, z + 0.15], [fx, 0.3 + j * 0.45, z + len - 0.15], 'rgba(255,165,58,.6)', 1.2);
        if (style === 'cabinet') for (let j = 1; j < 5; j++) seg([fx, j * h / 5, z + 0.1], [fx, j * h / 5, z + len - 0.1], 'rgba(40,46,54,.35)', 0.8);
        if (style === 'stack') for (let j = 1; j < 6; j++) { seg([fx, j * h / 6, z], [fx, j * h / 6, z + len], 'rgba(40,46,54,.45)', 0.8); for (let q = 0.1; q < len - 0.2; q += 0.22) if (r('mod' + s + z + j + q) < 0.7) seg([fx, j * h / 6 + 0.04, z + q], [fx, j * h / 6 + 0.26, z + q], r('mc' + j + q) < 0.3 ? acc : 'rgba(150,160,170,.7)', 2); }
        if (style === 'lsu') ring('x', [fx, 1.6, z + len / 2], Math.min(0.45, len / 3), '#3a3f46', '#9aa1a8', 1.5);
      });
    }
    // ---------- a DESIGNED space (operator 2026-12-04: purpose -> needs -> design) ----------
    // spaces/<id>.js states the space's purpose and needs and draws the room with this kit. Every part's first argument
    // is the part kind it is, which must be an `object` of one of the space's needs: nothing is drawn without a reason.
    const DS = o.design; let planned = false;
    if (DS) {
      planned = true; o.canopy = false;
      const yv = o.yv, lo = (a2, b2) => Math.min(a2, b2), hi = (a2, b2) => Math.max(a2, b2);
      const glassQ = pts => quad(pts, 'rgba(170,228,240,.22)', 'rgba(240,252,255,.85)', 1.3);
      const solidQ = pts => quad(pts, grad(pts[2], pts[0], '#f4ecde', '#d9c7a8'), 'rgba(90,60,30,.22)', 1);
      const K = {
        hw, Dp, H, yv, fz, acc, tone, rnd: k => r('k:' + k),
        box(kind, x0, x1, y0, y1, z0, z1, opt = {}) { note(kind, (x0 + x1) / 2, hi(y1, 0.7), lo(z0, z1)); at(lo(z0, z1), () => box(lo(x0, x1), hi(x0, x1), y0, y1, lo(z0, z1), hi(z0, z1), opt.color || '#ece2d0', opt.edge === true ? acc : (opt.edge || null), opt.detail)); },
        desk(kind, x, z, w = 1.6) { note(kind, x, 1.0, z); at(z, () => { box(x - w / 2, x + w / 2, 0, 0.76, z, z + 0.75, '#e9dcc6', tone); screenOn(x - w * 0.3, x + w * 0.3, 0.78, 1.25, z + 0.4); }); },
        counter(kind, x, z, w = 2, opt = {}) { note(kind, x, 1.1, z); at(z, () => box(x - w / 2, x + w / 2, 0, 1.05, z, z + 0.75, '#f1e8da', acc));
          if (opt.canopy) at(z - 0.03, () => { for (const e2 of [-1, 1]) seg([x + e2 * (w / 2 + 0.05), 0, z - 0.1], [x + e2 * (w / 2 + 0.05), 2.4, z - 0.1], '#f4ecde', 3); box(x - w / 2 - 0.15, x + w / 2 + 0.15, 2.35, 2.7, z - 0.3, z + 0.85, '#ecdcc0', null, false); });
          if (opt.label) K.sign(String(opt.label), x, opt.canopy ? 2.52 : 1.5, z - (opt.canopy ? 0.32 : 0.02)); },
        table(kind, x, z, w = 2, dep = 1.2) { note(kind, x, 0.9, z); at(z, () => { box(x - 0.25, x + 0.25, 0, 0.7, z + dep / 2 - 0.25, z + dep / 2 + 0.25, '#e0cfb2', null, false); box(x - w / 2, x + w / 2, 0.7, 0.8, z, z + dep, '#f6efe2', tone, false); }); },
        roundTable(kind, x, z, rad = 1.75, opt = {}) {
          note(kind, x, 1.0, z); const ri = rad + 0.6, ro = rad + 1.3, shell = '#f1e8da', pol = (rr, an, y) => [x + Math.cos(an) * rr, y, z + Math.sin(an) * rr];
          if (opt.bench) { note(opt.benchKind || 'seat', x + Math.cos(2.2) * ro, 1.0, z + Math.sin(2.2) * ro);
            for (let k = 0; k < 10; k++) { const a0 = -0.35 + k * (Math.PI + 0.7) / 10, a1 = a0 + (Math.PI + 0.7) / 10 - 0.05, am = (a0 + a1) / 2;
              at(z + Math.sin(am) * ro + (Math.sin(am) < 0 ? -0.5 : 0), () => {
                quad([pol(ro, a0, 0.1), pol(ro, a1, 0.1), pol(ro, a1, 1.1), pol(ro, a0, 1.1)], grad(pol(ro, am, 1.1), pol(ro, am, 0.1), shell, '#d9c7a8'));
                quad([pol(ro - 0.1, a0, 0.5), pol(ro - 0.1, a1, 0.5), pol(ro - 0.1, a1, 1.02), pol(ro - 0.1, a0, 1.02)], grad(pol(ro, am, 1.02), pol(ro, am, 0.5), '#d79a5c', '#b9793f'), 'rgba(90,55,25,.3)', 1);
                quad([pol(ri, a0, 0.46), pol(ro - 0.1, a0, 0.46), pol(ro - 0.1, a1, 0.46), pol(ri, a1, 0.46)], grad(pol(ro, am, 0.46), pol(ri, am, 0.46), '#c98a4e', '#dca468'), 'rgba(90,55,25,.3)', 1);
                quad([pol(ri, a0, 0.02), pol(ri, a1, 0.02), pol(ri, a1, 0.46), pol(ri, a0, 0.46)], grad(pol(ri, am, 0.46), pol(ri, am, 0), shell, '#d2bf9f'));
              }); } }
          at(z, () => { ring('y', [x, 0.012, z], rad * 0.92, 'rgba(60,40,22,.28)', null);
            const b0 = P(x - rad * 0.62, 0.7, z), b1 = P(x + rad * 0.62, 0, z), f0 = P(x - rad * 0.75, 0, z), f1 = P(x + rad * 0.75, 0, z), bg = ctx.createLinearGradient(b0[0], 0, b1[0], 0); bg.addColorStop(0, warmify('#cdb894')); bg.addColorStop(0.45, warmify('#efe4d0')); bg.addColorStop(1, warmify('#c9b38e'));
            ctx.fillStyle = bg; ctx.beginPath(); ctx.moveTo(b0[0], b0[1]); ctx.lineTo(b1[0], b0[1]); ctx.lineTo(f1[0], f1[1]); ctx.lineTo(f0[0], f0[1]); ctx.closePath(); ctx.fill();
            ring('y', [x, 0.68, z], rad, '#d8c6a6', null); ring('y', [x, 0.8, z], rad, '#f6efe2', 'rgba(255,255,255,.7)', 1.5); ring('y', [x, 0.802, z], rad * 0.42, null, 'rgba(120,85,50,.3)', 1.2);
            bloom(tone, 10, () => ring('y', [x, 0.69, z], rad, null, tone, 1.6)); }); },
        seat(kind, x, z) { note(kind, x, 0.8, z); at(z, () => seat(x, z)); },
        column(kind, x, z) { note(kind, x, 1.9, z); at(z, () => { ring('y', [x, 0.28, z], 1.6, '#e9dcc6', null); const c0 = P(x - 0.55, 3.6, z), c1 = P(x + 0.55, 0.28, z), cg = ctx.createLinearGradient(c0[0], 0, c1[0], 0); cg.addColorStop(0, 'rgba(40,140,170,.55)'); cg.addColorStop(0.5, 'rgba(160,240,255,.85)'); cg.addColorStop(1, 'rgba(40,140,170,.55)'); ctx.fillStyle = cg; ctx.fillRect(c0[0], c0[1], c1[0] - c0[0], c1[1] - c0[1]); for (let y = 0.6; y < 3.6; y += 0.45) ring('y', [x, y, z], 0.56, null, 'rgba(230,250,255,.7)', 1.2); ring('y', [x, 3.6, z], 0.62, '#e0cfb2', null); glowAt([x, 2, z], 60, 'rgba(95,212,230,.35)'); }); },
        rack(kind, x0, x1, z, h = 2.2, opt = {}) { note(kind, (x0 + x1) / 2, h * 0.6, z); at(z, () => { box(lo(x0, x1), hi(x0, x1), 0, h, z, z + (opt.depth || 0.9), opt.color || '#ece2d0', null); const xe = Math.abs(x0) < Math.abs(x1) ? x0 : x1; bloom(acc, 8, () => seg([xe, 0.3, z - 0.01], [xe, h - 0.3, z - 0.01], acc, 2.5)); }); },
        wallUnit(kind, side, z, len = 1.3, opt = {}) { const was = o.tall; o.tall = !!opt.tall; wallUnit(opt.style || 'cabinet', side < 0 ? -1 : 1, z, len, kind); o.tall = was; },
        tank(kind, x, z, rad = 1, h = 3) { note(kind, x, h * 0.6, z); at(z, () => { cyl(x, z, rad, 0, h, '#f1e9dc', acc); ring('y', [x, h, z], rad, '#f6efe2', 'rgba(255,255,255,.6)', 1.2); }); },
        cyl(kind, x, z, rad, y0, y1, opt = {}) { note(kind, x, hi(y1, 0.7), z); at(z, () => cyl(x, z, rad, y0, y1, opt.color || '#ece2d0', opt.band === true ? acc : (opt.band || null))); },
        glass(kind, x0, z0, x1, z1, h = 2.5, y0 = 0) { note(kind, (x0 + x1) / 2, y0 + h * 0.7, (z0 + z1) / 2); at(lo(z0, z1) - 0.03, () => glassQ([[x0, y0, z0], [x1, y0, z1], [x1, y0 + h, z1], [x0, y0 + h, z0]])); },
        wall(kind, x0, x1, z, h = 2.6, y0 = 0) { note(kind, (x0 + x1) / 2, y0 + h * 0.7, z); at(z, () => solidQ([[lo(x0, x1), y0, z], [hi(x0, x1), y0, z], [hi(x0, x1), y0 + h, z], [lo(x0, x1), y0 + h, z]])); },
        screen(kind, x0, x1, y0, y1, z) { note(kind, (x0 + x1) / 2, (y0 + y1) / 2, z); at(z, () => o.holo((u, w2) => [lo(x0, x1) + u * Math.abs(x1 - x0), y0 + w2 * (y1 - y0), z], 'sc' + x0 + ':' + z, true)); },
        sideScreen(kind, side, z0, z1, y0 = 0.8, y1 = 3) { const s = side < 0 ? -1 : 1; note(kind, s * (hw - 0.2), (y0 + y1) / 2, (z0 + z1) / 2); at(hi(z0, z1), () => o.holo((u, w2) => [s * (hw - 0.12), y0 + w2 * (y1 - y0), s < 0 ? lo(z0, z1) + u * Math.abs(z1 - z0) : hi(z0, z1) - u * Math.abs(z1 - z0)], 'ss' + s + z0)); },
        backScreen(kind, x0, x1, y0 = 0.8, y1 = 3.2) { K.screen(kind, x0, x1, y0, y1, Dp - 0.12); },
        sign(text, x, y, z) { at(z - 0.04, () => { const q = P(x, y, z), k2 = o.f / (z + o.c), hh = 0.36 * k2, ww = Math.max(0.5, String(text).length * 0.26) * k2; if (hh < 3) return; ctx.save(); ctx.fillStyle = 'rgba(18,96,128,.6)'; ctx.strokeStyle = 'rgba(190,248,255,.95)'; ctx.lineWidth = 1; ctx.fillRect(q[0] - ww / 2, q[1] - hh / 2, ww, hh); ctx.strokeRect(q[0] - ww / 2, q[1] - hh / 2, ww, hh); if (hh > 7) { ctx.fillStyle = '#eafcff'; ctx.font = '700 ' + Math.round(hh * 0.66) + 'px ui-monospace,monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(String(text), q[0], q[1] + 1); } ctx.restore(); }); },
        rail(kind, x0, z0, x1, z1) { note(kind, (x0 + x1) / 2, 1.0, (z0 + z1) / 2); at(lo(z0, z1), () => { for (const y of [0.55, 1.05]) seg([x0, y, z0], [x1, y, z1], '#f4ecde', 2.5); const n = Math.max(1, Math.round(Math.hypot(x1 - x0, z1 - z0) / 1.2)); for (let i = 0; i <= n; i++) seg([x0 + (x1 - x0) * i / n, 0, z0 + (z1 - z0) * i / n], [x0 + (x1 - x0) * i / n, 1.05, z0 + (z1 - z0) * i / n], '#e0cfb2', 2); }); },
        conveyor(kind, x0, x1, z0, z1) { note(kind, (x0 + x1) / 2, 0.9, lo(z0, z1) + 1); at(lo(z0, z1), () => { box(lo(x0, x1), hi(x0, x1), 0, 0.7, lo(z0, z1), hi(z0, z1), '#e0cfb2', acc, false); for (let zz = lo(z0, z1) + 0.3; zz < hi(z0, z1); zz += 0.45) seg([lo(x0, x1) + 0.06, 0.705, zz], [hi(x0, x1) - 0.06, 0.705, zz], 'rgba(120,85,50,.4)', 1); }); },
        arm(kind, x, z, dir = 1) { note(kind, x, 1.6, z); at(z, () => { cyl(x, z, 0.26, 0, 0.9, '#e0cfb2', null); seg([x, 0.9, z], [x - dir * 0.5, 1.95, z], '#f4ecde', 6); seg([x - dir * 0.5, 1.95, z], [x - dir * 1.1, 1.35, z], '#f4ecde', 4.5); bloom(acc, 8, () => seg([x - dir * 1.1, 1.35, z], [x - dir * 1.15, 1.12, z], acc, 3)); }); },
        arch(kind, z, half = 2, h = 3) { note(kind, half, h, z); at(z, () => { for (const s of [-1, 1]) box(s * half - 0.15, s * half + 0.15, 0, h, z - 0.12, z + 0.12, '#f1e8da', null, false); box(-half - 0.15, half + 0.15, h, h + 0.3, z - 0.12, z + 0.12, '#f1e8da', null, false); bloom(acc, 12, () => seg([-half, h - 0.02, z - 0.13], [half, h - 0.02, z - 0.13], acc, 3)); }); },
        // a pressure door (operator 2026-12-06: "need door ... so build door", so the inside reads clearly). Across the
        // room at depth z by default: a frame of two jambs and a lintel with a lit strip; open, the leaves are slid away into
        // the frame and only their lit edges show; shut (opt.closed), two tinted see-through leaves meet in the middle.
        // opt.side = -1 / 1 puts it on that side wall, opt.at = x in a wall that runs along the room at x; both span z .. z + w.
        door(kind, x, z, w = 1.8, h = 2.6, opt = {}) {
          const t = opt.closed ? 0.18 : 0.1, leaf = (pts, key) =>   // an open way in has a slimmer frame, so it hides less of the room
          { quad(pts, 'rgba(206,222,232,.28)', 'rgba(244,240,232,.95)', 1.6);   // a shut leaf is tinted, see-through: the room behind stays readable
            for (let i = 1; i < 4; i++) { const f = i / 4; seg([pts[0][0] + (pts[3][0] - pts[0][0]) * 0.2, pts[0][1] + (pts[1][1] - pts[0][1]) * f, pts[0][2] + (pts[3][2] - pts[0][2]) * 0.2], [pts[0][0] + (pts[3][0] - pts[0][0]) * (r(key + i) < 0.5 ? 0.55 : 0.8), pts[0][1] + (pts[1][1] - pts[0][1]) * f, pts[0][2] + (pts[3][2] - pts[0][2]) * (r(key + i) < 0.5 ? 0.55 : 0.8)], 'rgba(95,212,230,.45)', 1); } };
          if (opt.side || opt.at !== undefined) { const s = opt.at !== undefined ? (opt.at < 0 ? -1 : 1) : (opt.side < 0 ? -1 : 1), xw = opt.at !== undefined ? opt.at : s * (hw - 0.06); note(kind, xw - s * 0.24, h, z + w / 2);
            at(z + w, () => { for (const zz of [z - t, z + w]) quad([[xw, 0, zz], [xw, h, zz], [xw, h, zz + t], [xw, 0, zz + t]], '#f1e8da', 'rgba(90,60,30,.25)', 1);
              quad([[xw, h, z - t], [xw, h + 0.28, z - t], [xw, h + 0.28, z + w + t], [xw, h, z + w + t]], '#f1e8da', 'rgba(90,60,30,.25)', 1);
              if (opt.closed) { leaf([[xw, 0, z], [xw, h, z], [xw, h, z + w / 2], [xw, 0, z + w / 2]], 'dl' + z); leaf([[xw, 0, z + w / 2], [xw, h, z + w / 2], [xw, h, z + w], [xw, 0, z + w]], 'dr' + z); }
              else quad([[xw, 0, z], [xw, h, z], [xw, h, z + w], [xw, 0, z + w]], 'rgba(20,24,30,.35)', null);
              bloom(acc, 12, () => seg([xw, h + 0.14, z], [xw, h + 0.14, z + w], acc, 3)); });
            return; }
          note(kind, x, h, z); const a = x - w / 2, b = x + w / 2;
          at(z, () => {
            if (opt.closed) { leaf([[a, 0, z], [a, h, z], [x, h, z], [x, 0, z]], 'dl' + x + z); leaf([[x, 0, z], [x, h, z], [b, h, z], [b, 0, z]], 'dr' + x + z); seg([x, 0, z - 0.01], [x, h, z - 0.01], 'rgba(40,30,20,.5)', 1.5); }
            // open: the leaves are slid away inside the frame, so only their lit edges show at the jambs
            else for (const xe of [a + 0.03, b - 0.03]) bloom(PAL.cyan, 8, () => seg([xe, 0.06, z - 0.11], [xe, h - 0.06, z - 0.11], 'rgba(95,212,230,.75)', 2));
            for (const [x0, x1] of [[a - t, a], [b, b + t]]) box(x0, x1, 0, h, z - 0.1, z + 0.1, '#f1e8da', null, false);
            box(a - t, b + t, h, h + 0.28, z - 0.1, z + 0.1, '#f1e8da', null, false);
            bloom(acc, 12, () => seg([a, h + 0.14, z - 0.11], [b, h + 0.14, z - 0.11], acc, 3)); }); },
        pipe(kind, p0, p1, thick = 5) { note(kind, (p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2, (p0[2] + p1[2]) / 2); at(hi(p0[2], p1[2]), () => { seg(p0, p1, '#e0cfb2', thick); seg([p0[0], p0[1] + 0.03, p0[2]], [p1[0], p1[1] + 0.03, p1[2]], 'rgba(255,255,255,.45)', Math.max(1, thick / 4)); }); },
        mark(kind, pts, opt = {}) { const zs = pts.map(q => q[1]); note(kind, pts[0][0], 0.05, lo(...zs)); at(Dp + 1, () => { ctx.save(); if (opt.style === 'dash') ctx.setLineDash([10, 7]); quad(pts.map(q => [q[0], 0.012, q[1]]), opt.style === 'fill' ? 'rgba(122,84,48,.55)' : opt.style === 'dash' ? 'rgba(255,255,255,.10)' : 'rgba(122,84,48,.22)', opt.style === 'fill' ? null : acc, 2); ctx.restore(); }); },
        platform(kind, x0, x1, z0, z1, h = 0.25) { note(kind, (x0 + x1) / 2, h + 0.3, lo(z0, z1)); at(hi(z0, z1), () => box(lo(x0, x1), hi(x0, x1), 0, h, lo(z0, z1), hi(z0, z1), '#e9dcc6', acc, false)); },
        floorRing(kind, x, z, rad = 1.5) { note(kind, x, 0.1, z - rad); at(Dp + 1, () => bloom(tone, 12, () => ring('y', [x, 0.012, z], rad, null, tone, 3))); },
      };
      DS.draw(K);
    }
    if (!planned) {
    // 1. the focal piece
    const home = d.zoneKind === 'home', focal = home ? 'compute_column' : (FOCAL.find(k => has(k)) || 'meeting_table');
    note(focal, 0, 1.9, fz);
    if (focal === 'compute_column') at(fz, () => { ring('y', [0, 0.28, fz], 1.6, '#c9ced4', null); box(-1.1, 1.1, 0, 0.28, fz - 1.1, fz - 1.0, '#aab1b8', tone); const c0 = P(-0.55, 3.6, fz), c1 = P(0.55, 0.28, fz), cg = ctx.createLinearGradient(c0[0], 0, c1[0], 0); cg.addColorStop(0, 'rgba(40,140,170,.55)'); cg.addColorStop(0.5, 'rgba(160,240,255,.85)'); cg.addColorStop(1, 'rgba(40,140,170,.55)'); ctx.fillStyle = cg; ctx.fillRect(c0[0], c0[1], c1[0] - c0[0], c1[1] - c0[1]); for (let y = 0.6; y < 3.6; y += 0.45) ring('y', [0, y, fz], 0.56, null, 'rgba(230,250,255,.7)', 1.2); ring('y', [0, 3.6, fz], 0.62, '#9aa1a8', null); glowAt([0, 2, fz], 60, 'rgba(95,212,230,.35)'); });
    else if (focal === 'power_core') at(fz, () => { cyl(0, fz, 1.5, 0, 3.8, '#9aa1a8', 'rgba(255,165,58,.85)'); glowAt([0, 2, fz], 90, 'rgba(255,190,120,.35)'); ring('y', [0, 0.02, fz], 2.4, null, 'rgba(255,165,58,.7)', 2.5); });
    else if (focal === 'speaker_dais' || focal === 'lectern') at(fz + 2, () => { box(-2.5, 2.5, 0, 0.3, fz + 1.2, fz + 2.6, '#c9cdd4', null); box(-1.8, 1.8, 0.3, 0.6, fz + 1.6, fz + 2.6, '#d9dde2', tone); box(-0.4, 0.4, 0.6, 1.7, fz + 1.8, fz + 2.2, '#2f353c', acc); if (has('vote_display') || has('display_sheet')) screenOn(-2.2, 2.2, 2.2, 3.6, Math.min(Dp - 0.2, fz + 4)); });
    else if (focal === 'turbine_generator') at(fz, () => { box(-1.3, 1.3, 0, 2.2, fz - 2, fz + 2.5, '#b9c0c8', acc); for (let q = -1.6; q < 2.4; q += 0.5) seg([-1.3, 0.3, fz + q], [-1.3, 2.0, fz + q], 'rgba(60,66,74,.5)', 1.2); });
    else if (focal === 'gantry_crane') { at(fz, () => { box(-hw + 0.6, hw - 0.6, 3.6, 3.9, fz, fz + 0.4, '#3a3f46', acc); seg([0, 3.6, fz + 0.2], [0, 1.6, fz + 0.2], '#c9cdd4', 1.4); box(-0.3, 0.3, 1.2, 1.6, fz, fz + 0.4, '#9aa1a8', null); }); piece('workbench', 0, fz + 0.4, 2.2); }
    else if (focal === 'server_rack' || focal === 'storage_rack' || focal === 'life_support_unit') for (const x of [-0.9, 0.9]) at(fz, () => { cyl(x, fz, 0.6, 0, 2.8, '#b9c0c8', acc); });
    else if (focal === 'meeting_table' || focal === 'synthesis_table') {
      const RT = 1.75, ri = 2.35, ro = 3.05, shell = '#f1e8da', pol = (rad, an, y) => [Math.cos(an) * rad, y, fz + Math.sin(an) * rad];
      note('seat', Math.cos(2.2) * ro, 1.0, fz + Math.sin(2.2) * ro);
      for (let k = 0; k < 10; k++) { const a0 = -0.35 + k * (Math.PI + 0.7) / 10, a1 = a0 + (Math.PI + 0.7) / 10 - 0.05, am = (a0 + a1) / 2;
        at(fz + Math.sin(am) * ro + (Math.sin(am) < 0 ? -0.5 : 0), () => {
          quad([pol(ro, a0, 0.1), pol(ro, a1, 0.1), pol(ro, a1, 1.1), pol(ro, a0, 1.1)], grad(pol(ro, am, 1.1), pol(ro, am, 0.1), shell, '#d9c7a8'));                      // the shell's back
          quad([pol(ro - 0.1, a0, 0.5), pol(ro - 0.1, a1, 0.5), pol(ro - 0.1, a1, 1.02), pol(ro - 0.1, a0, 1.02)], grad(pol(ro, am, 1.02), pol(ro, am, 0.5), '#d79a5c', '#b9793f'), 'rgba(90,55,25,.3)', 1); // the back cushion
          quad([pol(ri, a0, 0.46), pol(ro - 0.1, a0, 0.46), pol(ro - 0.1, a1, 0.46), pol(ri, a1, 0.46)], grad(pol(ro, am, 0.46), pol(ri, am, 0.46), '#c98a4e', '#dca468'), 'rgba(90,55,25,.3)', 1);   // the seat cushion
          quad([pol(ri, a0, 0.02), pol(ri, a1, 0.02), pol(ri, a1, 0.46), pol(ri, a0, 0.46)], grad(pol(ri, am, 0.46), pol(ri, am, 0), shell, '#d2bf9f'));                       // the shell's front
        }); }
      at(fz, () => { ring('y', [0, 0.012, fz], RT * 0.92, 'rgba(60,40,22,.28)', null);
        const b0 = P(-RT * 0.62, 0.7, fz), b1 = P(RT * 0.62, 0, fz), bg = ctx.createLinearGradient(b0[0], 0, b1[0], 0); bg.addColorStop(0, warmify('#cdb894')); bg.addColorStop(0.45, warmify('#efe4d0')); bg.addColorStop(1, warmify('#c9b38e'));
        ctx.fillStyle = bg; ctx.beginPath(); const f0 = P(-RT * 0.75, 0, fz), f1 = P(RT * 0.75, 0, fz); ctx.moveTo(b0[0], b0[1]); ctx.lineTo(b1[0], b0[1]); ctx.lineTo(f1[0], f1[1]); ctx.lineTo(f0[0], f0[1]); ctx.closePath(); ctx.fill();   // a pedestal that flares into the deck
        for (let q = -2; q <= 2; q++) seg([q * RT * 0.22, 0.08, fz - RT * 0.3], [q * RT * 0.2, 0.64, fz - RT * 0.3], 'rgba(120,85,50,.25)', 1);
        ring('y', [0, 0.68, fz], RT, '#d8c6a6', null); ring('y', [0, 0.8, fz], RT, '#f6efe2', 'rgba(255,255,255,.7)', 1.5); ring('y', [0, 0.802, fz], RT * 0.42, null, 'rgba(120,85,50,.3)', 1.2);
        bloom(tone, 10, () => ring('y', [0, 0.69, fz], RT * 1.0, null, tone, 1.6)); });
    }
    else piece(focal, 0, fz, 2.6);
    // 2. wall units, alternating sides, each kind its count (capped)
    const zc = { '-1': 1.2, '1': 1.2 }; let side = -1;
    for (const p of parts) { const st = WALLK[p.k]; if (!st) continue; const n = Math.min(p.n - (p.k === focal ? 1 : 0), 6), len = st === 'turbine' ? 3.2 : st === 'infowall' ? 3.5 : st === 'crate' ? 1.0 : 1.3; for (let k = 0; k < n; k++) { if (zc[side] + len > Dp - 1) { side = -side; if (zc[side] + len > Dp - 1) break; } wallUnit(st, side, zc[side], len, p.k); zc[side] += len + 0.25; side = -side; } }
    // 3. desks in two lanes, skipping the focal zone
    const lane = { '-1': 1.0, '1': 1.0 }; side = 1;
    for (const p of parts) { if (!DESKK.has(p.k)) continue; const n = Math.min(p.n - (p.k === focal ? 1 : 0), 4); for (let k = 0; k < n; k++) { let z = lane[side]; if (z > fz - 2.6 && z < fz + 2.6) z = fz + 2.6; if (z > Dp - 1.5) { side = -side; z = lane[side]; if (z > fz - 2.6 && z < fz + 2.6) z = fz + 2.6; if (z > Dp - 1.5) break; } piece(p.k, side * hw * 0.38, z, 1.5); lane[side] = z + 1.9; side = -side; } }
    // 4. seats: an arc before the focal piece, or tiers for an assembly
    for (const p of parts) if (p.k === 'seat' || p.k === 'assembly_seat') { const n = Math.min(p.n, p.k === 'assembly_seat' ? 18 : 9); if (p.arc || p.k === 'assembly_seat') { for (let k = 0; k < n; k++) { const row = p.k === 'assembly_seat' ? Math.floor(k / 6) : 0, m = p.k === 'assembly_seat' ? 6 : n, an = Math.PI * (0.2 + 0.6 * (k % m) / Math.max(1, m - 1)), rad = 2.6 + row * 1.1, sx = Math.cos(an) * rad, sz = fz - Math.sin(an) * rad; note(p.k, sx, 0.8, sz); at(sz, () => seat(sx, sz)); } } else for (let k = 0; k < n; k++) { const sx = (k % 2 ? 1 : -1) * hw * 0.2, sz = 1.2 + k * 0.8; if (sz < fz - 1.6) { note(p.k, sx, 0.8, sz); at(sz, () => seat(sx, sz)); } } }
    // 4b. the type's big feature: free-standing columns, or portal arches across an aisle
    if (o.S.feature === 'columns') for (const s of [-1, 1]) for (let z = 1.6; z < Dp - 1; z += 3.2) { const x = s * hw * 0.62; at(z, () => { ring('y', [x, 0.02, z], 0.6, '#d9c7a8', null); cyl(x, z, 0.34, 0, o.yv + 0.9, '#f1e8da', null); bloom(acc, 10, () => { seg([x - 0.34, 2.5, z - 0.01], [x + 0.34, 2.5, z - 0.01], acc, 3); seg([x - 0.34, 0.35, z - 0.01], [x + 0.34, 0.35, z - 0.01], acc, 3); }); }); }
    if (o.S.feature === 'arches') for (let z = 2.2; z < Dp - 1.5; z += 3.4) { const xa = hw * 0.58; at(z, () => { for (const s of [-1, 1]) box(s * xa - 0.16, s * xa + 0.16, 0, 3.0, z - 0.12, z + 0.12, '#efe6d6', null, false); box(-xa - 0.16, xa + 0.16, 3.0, 3.3, z - 0.12, z + 0.12, '#efe6d6', null, false); bloom(acc, 14, () => seg([-xa, 2.98, z - 0.13], [xa, 2.98, z - 0.13], acc, 3.5)); }); }
    // 5. floor and overhead pieces
    if (has('display_sheet')) { const xg = (d.shell.mirrorZ ? 1 : -1) * 2.0, zg = fz - 1.9; note('display_sheet', xg, 1.5, zg);
      at(zg, () => { box(xg - 0.55, xg + 0.55, 0, 0.16, zg - 0.2, zg + 0.2, '#c9a77c', acc, false); for (const e2 of [-0.5, 0.5]) seg([xg + e2, 0.16, zg], [xg + e2, 0.5, zg], '#e9dcc6', 3); o.holo((u, w) => [xg - 0.6 + u * 1.2, 0.42 + w * 1.75, zg], 'stand', true); }); }
    if (has('floor_marking')) note('floor_marking', 2.4, 0, 2);
    if (has('guard_rail')) note('guard_rail', hw * 0.5, 1.0, fz - 2.2);
    if (has('partition')) note('partition', hw * 0.4, 1.8, fz - 1.4);
    if (has('truss_column')) note('truss_column', hw * 0.55, 2.4, fz + 1);
    if (has('pipe_run')) note('pipe_run', hw - 0.2, H - 1.7, 3);
    if (has('fan_housing')) note('fan_housing', hw - 0.1, 2.6, Dp * 0.75);
    if (has('floor_marking')) at(Dp, () => { for (const s of [-1, 1]) quad([[s * 2.4 - 0.06, 0.012, 0.6], [s * 2.4 + 0.06, 0.012, 0.6], [s * 2.4 + 0.06, 0.012, Dp - 0.6], [s * 2.4 - 0.06, 0.012, Dp - 0.6]], 'rgba(236,234,228,.5)'); });
    if (has('guard_rail')) at(fz - 2.2, () => { for (const y of [0.5, 1.05]) seg([-hw * 0.6, y, fz - 2.2], [hw * 0.6, y, fz - 2.2], '#c9cdd4', 2); for (let x = -hw * 0.6; x <= hw * 0.6 + 0.01; x += hw * 0.3) seg([x, 0, fz - 2.2], [x, 1.05, fz - 2.2], '#9aa1a8', 1.6); });
    if (has('partition')) at(fz - 1.4, () => { for (const s of [-1, 1]) quad([[s * hw * 0.55, 0, fz - 1.4], [s * hw * 0.2, 0, fz - 1.4], [s * hw * 0.2, 2.2, fz - 1.4], [s * hw * 0.55, 2.2, fz - 1.4]], 'rgba(210,225,235,.22)', 'rgba(220,235,245,.6)'); });
    if (has('truss_column')) for (const s of [-1, 1]) at(fz + 1, () => { const x = s * hw * 0.55; seg([x - 0.2, 0, fz + 1], [x - 0.2, H, fz + 1], '#9aa1a8', 2); seg([x + 0.2, 0, fz + 1], [x + 0.2, H, fz + 1], '#9aa1a8', 2); for (let y = 0; y < H - 0.5; y += 0.7) { seg([x - 0.2, y, fz + 1], [x + 0.2, y + 0.7, fz + 1], '#9aa1a8', 1); seg([x + 0.2, y, fz + 1], [x - 0.2, y + 0.7, fz + 1], '#9aa1a8', 1); } });
    if (has('pipe_run')) at(Dp, () => { for (const s of [-1, 1]) for (const y of [H - 1.6, H - 1.85]) seg([s * (hw - 0.15), y, 0.3], [s * (hw - 0.15), y, Dp], 'rgba(120,128,138,.9)', 3); });
    if (has('fan_housing')) at(Dp, () => { for (const s of [-1, 1]) { ring('x', [s * (hw - 0.03), 2.6, Dp * 0.75], 0.55, '#2a2f34', '#9aa1a8', 1.5); for (let t = 0; t < 6; t++) { const an = t / 6 * Math.PI * 2; seg([s * (hw - 0.04), 2.6, Dp * 0.75], [s * (hw - 0.04), 2.6 + Math.sin(an) * 0.5, Dp * 0.75 + Math.cos(an) * 0.5], '#5b636d', 1); } } });
    if (parts.filter(p => p.k === 'light_ring').length > 1 || has('light')) at(Dp, () => ring('y', [0, H - 0.03, Math.max(1.5, fz - 4)], 1.2, null, tone, 2));
    }
    // draw far to near
    cmds.sort((p, q) => q[0] - p[0]).forEach(c => c[1]());
  }

  // Room finishes by shell mix, after the operator's references (style only): dark brushed metal with hex panels
  // (plate-octa), padded white modules with deep seams (box-inset), matte grey with lit ledges (rib-heavy), and a
  // truss frame over plates (truss-cage). A warm light tone turns white to cream with tan bands.
  // Operator 2026-12-04: "none of them are gray". Every neutral is mapped onto a warm ramp (deep brown -> tan -> sand
  // -> ivory) by its lightness; saturated colours (cyan screens, accents, the hull-camera view) are left as they are.
  // Colour themes from the operator's 9 reference images (2026-12-04: "each part object color theme use attached 9 types
  // color theme"). A theme gives every material its own solid colour: walls, ceiling, frames, deck, object bodies, tops,
  // upholstery, trim, crates and dark parts. A themed room has no colour wash: each part keeps its theme colour.
  const THEMES = {
    pewter: { ref: 1, wall: ['#dcd9d3', '#a8a39a'], ceil: ['#e4e1db', '#b4afa6'], frame: ['#cfcbc3', '#8d887e'], floor: ['#5f5741', '#7a6f55'], floorLine: '#a7a49a', panel: '#c2ad8e', panelDark: '#9a8566', body: '#d6d2ca', shade: '#aaa59c', desk: '#cdc9c0', top: '#e8e5df', seat: '#8c877c', seatDark: '#6e6a60', seatBase: '#c8c4bb', trim: '#bdb9b0', crate: '#b9b3a6', dark: '#4e4c46', metal: '#9b978e', acc: '#b0452e' },
    glacier: { ref: 2, wall: ['#f3f5f7', '#c9d0d8'], ceil: ['#f6f8fa', '#d2d8df'], frame: ['#e9edf1', '#aab3bd'], floor: ['#101318', '#272c33'], floorLine: '#3a4048', panel: '#c79a5e', panelDark: '#9c7440', body: '#eef1f4', shade: '#c2c9d1', desk: '#2a3038', top: '#f7f9fb', seat: '#e7ebef', seatDark: '#b9c1ca', seatBase: '#8f6a3e', trim: '#b98d4e', crate: '#d9dee4', dark: '#1c2026', metal: '#7d8794', acc: '#4fb6ff' },
    nostromo: { ref: 3, wall: ['#efe6d6', '#d4c5aa'], ceil: ['#f3ecdf', '#d9ccb4'], frame: ['#ebe1cf', '#b8a582'], floor: ['#efe8da', '#ddd2bf'], floorLine: '#7a5a3a', panel: '#c98a4e', panelDark: '#9c6430', body: '#efe7d9', shade: '#d6c8ae', desk: '#efe7d9', top: '#f6f1e8', seat: '#c9853f', seatDark: '#a8662c', seatBase: '#ece3d3', trim: '#d9ccb4', crate: '#cdb48c', dark: '#5a4632', metal: '#b5a585', acc: '#c9853f' },
    lab: { ref: 4, wall: ['#f1f1ee', '#cfd0cc'], ceil: ['#f3f3f1', '#d6d7d3'], frame: ['#b8bcbf', '#8d9296'], floor: ['#4b4e51', '#3b3d40'], floorLine: '#8a8d90', panel: '#55585b', panelDark: '#3e4144', body: '#f3f3f0', shade: '#cfd0cc', desk: '#f3f3f0', top: '#f6f6f4', seat: '#3c3f42', seatDark: '#2c2e31', seatBase: '#a9adb0', trim: '#a3a8ab', crate: '#e9e8e4', dark: '#2a2c2e', metal: '#9ea3a6', acc: '#c8372d' },
    deco: { ref: 5, dark: true, wall: ['#2a2420', '#16120f'], ceil: ['#c69a45', '#7c5a24'], frame: ['#d4ab55', '#8a6428'], floor: ['#1b1714', '#2c2420'], floorLine: '#c79a46', panel: '#8a1f26', panelDark: '#5e1418', body: '#2c2622', shade: '#1a1613', desk: '#3a2f28', top: '#f1e9da', seat: '#9a7240', seatDark: '#6e4f2a', seatBase: '#c9a14e', trim: '#d4ab55', crate: '#5a3a22', darkPart: '#120f0d', metal: '#c9a14e', acc: '#e2b25a' },
    cupola: { ref: 6, wall: ['#efebe5', '#cfc7bb'], ceil: ['#f2eee8', '#d6cec2'], frame: ['#7c4b33', '#55321f'], floor: ['#e8e3db', '#c9c2b7'], floorLine: '#8a7a68', panel: '#8a5538', panelDark: '#62391f', body: '#ece7df', shade: '#c9c1b5', desk: '#e4ded4', top: '#f4f1ec', seat: '#d9d2c7', seatDark: '#b3aa9c', seatBase: '#7c4b33', trim: '#b8743f', crate: '#d8d0c4', dark: '#3a3530', metal: '#a59d91', acc: '#3fb6d6' },
    amber: { ref: 7, wall: ['#efe8dc', '#cbbfab'], ceil: ['#f3ede3', '#d3c7b3'], frame: ['#e9e0d0', '#b3a58c'], floor: ['#121110', '#26231f'], floorLine: '#d6a24a', panel: '#3a342c', panelDark: '#26211b', body: '#ede6da', shade: '#c8bca8', desk: '#ede6da', top: '#f6f2ea', seat: '#c9a07a', seatDark: '#a47c56', seatBase: '#e8e1d5', trim: '#d9a64c', crate: '#c9a77c', dark: '#1a1816', metal: '#b39a6a', acc: '#f2b544' },
    terracotta: { ref: 8, wall: ['#dcd8d2', '#aaa49c'], ceil: ['#e6e3de', '#b9b3aa'], frame: ['#b3643c', '#874528'], floor: ['#77726c', '#5c5853'], floorLine: '#9a958e', panel: '#b3643c', panelDark: '#874528', body: '#e8e5e0', shade: '#bab4ac', desk: '#efede9', top: '#f4f2ee', seat: '#e2ded8', seatDark: '#bdb7af', seatBase: '#9b542f', trim: '#b3643c', crate: '#cdc7bf', dark: '#3c3935', metal: '#9d978f', acc: '#e07a4a' },
    champagne: { ref: 9, dark: true, wall: ['#c9b68f', '#8a7652'], ceil: ['#2a2826', '#141312'], frame: ['#d6c49c', '#9a865e'], floor: ['#0c0c0d', '#232325'], floorLine: '#5a5650', panel: '#2a2826', panelDark: '#171615', body: '#cdbb94', shade: '#8f7c58', desk: '#1e1d1c', top: '#d9c8a2', seat: '#3a3632', seatDark: '#24211e', seatBase: '#c2ae84', trim: '#e0d8c8', crate: '#9a8660', darkPart: '#141312', metal: '#bfae86', acc: '#f4f1ea' },
  };
  // which material role each of the kit's fixed colours stands for
  const ROLE_OF = { '#ece2d0': 'body', '#f1e8da': 'body', '#e2d4bd': 'body', '#f1e9dc': 'body', '#d9dde2': 'body', '#e2e5e8': 'body', '#c9cdd4': 'body', '#f4ecde': 'trim', '#ecdcc0': 'trim',
    '#e0cfb2': 'shade', '#d9c7a8': 'shade', '#d2bf9f': 'shade', '#cdb894': 'shade', '#c9b38e': 'shade', '#d8c6a6': 'shade', '#d6c2a2': 'shade', '#b9c0c8': 'shade', '#9aa1a8': 'shade',
    '#e9dcc6': 'desk', '#f6efe2': 'top', '#efe4d0': 'top', '#e6e8ea': 'top', '#c98a4e': 'seat', '#d79a5c': 'seat', '#dca468': 'seat', '#b9793f': 'seatDark', '#efe6d8': 'seatBase',
    '#c9a77c': 'crate', '#2f353c': 'darkPart', '#3a3f46': 'darkPart', '#8e959e': 'metal', '#cf9558': 'panel', '#b9875a': 'panel', '#a8703c': 'panelDark' };
  let THEME = null;
  const RAMP = [[0, [42, 30, 21]], [70, [96, 70, 48]], [130, [160, 124, 88]], [180, [205, 182, 150]], [220, [233, 220, 200]], [255, [250, 245, 236]]];
  function warmify(c) {
    if (typeof c !== 'string') return c;
    if (THEME) return themeCol(c);
    let m = /^#([0-9a-f]{6})$/i.exec(c), rgb = null, a = 1;
    if (m) { const n = parseInt(m[1], 16); rgb = [n >> 16, (n >> 8) & 255, n & 255]; }
    else if ((m = /^rgba?\(([^)]+)\)$/.exec(c))) { const p = m[1].split(',').map(Number); rgb = p.slice(0, 3); a = p.length > 3 ? p[3] : 1; }
    if (!rgb || rgb.some(Number.isNaN)) return c;
    if (Math.max(...rgb) - Math.min(...rgb) > 30) return c;          // a real colour: keep it
    const L = 0.3 * rgb[0] + 0.59 * rgb[1] + 0.11 * rgb[2];
    let k = 1; while (k < RAMP.length - 1 && L > RAMP[k][0]) k++;
    const [l0, c0] = RAMP[k - 1], [l1, c1] = RAMP[k], t2 = Math.max(0, Math.min(1, (L - l0) / (l1 - l0 || 1)));
    const o = c0.map((v, i) => Math.round(v + (c1[i] - v) * t2));
    return a === 1 ? 'rgb(' + o.join(',') + ')' : 'rgba(' + o.join(',') + ',' + a + ')';
  }
  // in a themed room each of the kit's fixed colours becomes its material's theme colour; other colours (shadows,
  // highlights, screens, lights) stay as they are
  function themeCol(c) {
    if (typeof c !== 'string') return c;
    const role = ROLE_OF[c.toLowerCase()]; if (!role) return c;
    const t = THEME[role]; return typeof t === 'string' ? t : role === 'darkPart' && typeof THEME.dark === 'string' ? THEME.dark : c;
  }
  const FINISH = {
    'plate-octa': { kind: 'hexmetal', wall: ['#e6d6bb', '#b89a72'], ceil: ['#efe3cf', '#c9b08c'], frame: ['#e9dcc6', '#9c7d58'] },
    'box-inset': { kind: 'padded', wall: ['#f3ece0', '#d8c7ab'], ceil: ['#f6f0e6', '#ddcdb3'], frame: ['#f1e8da', '#b39a78'] },
    'rib-heavy': { kind: 'matte', wall: ['#efe5d4', '#cdb795'], ceil: ['#f4ecdf', '#d6c2a2'], frame: ['#ece0cc', '#a8895f'] },
    'truss-cage': { kind: 'truss', wall: ['#e7d3b4', '#b48f62'], ceil: ['#efe0c8', '#c3a37a'], frame: ['#e3d0b0', '#93724c'] },
  };
  const WARM = { '#eceff1': '#efe6d8', '#c9ced3': '#d2c3ac', '#f1f3f4': '#f2eadf', '#cfd4d9': '#d6c8b2', '#e6e9ec': '#ebe1d1', '#a9b0b7': '#b29c80' };
  // The room's architecture belongs to its TYPE (operator 2026-12-04: "why every design same? make difference").
  // Six things are chosen per type: the ceiling's shape, the layout, the ceiling light, the floor, the colour family
  // and the frame of the hatch we look through. A parcel of that type keeps them and varies finish, accent and size.
  // Colour schemes (operator 2026-12-04: "everything almost same, make different"): the room is drawn in cream and then
  // re-coloured by lightness onto a scheme's three stops (shadow, middle, light); `g` bends lightness, so a high g makes
  // a dark room where only the lights stay bright. Screens, accents and the hull-camera view keep their own colours.
  const PALETTES = {
    ivory: null,
    honey: { g: 1.4, s: ['#3a2412', '#c99652', '#fff3dc'] }, sand: { g: 1.0, s: ['#3d2a17', '#d2b48a', '#fbf4e6'] },
    walnut: { g: 2.4, s: ['#1a0f08', '#8a5a34', '#f6e3c4'] }, lilac: { g: 1.3, s: ['#2b1d42', '#a58bd0', '#f7f0ff'] }, royal: { g: 2.6, s: ['#190a2e', '#7c4fb8', '#f6ecff'] },
    coral: { g: 1.5, s: ['#4a1620', '#e8806a', '#fff0e8'] }, rose: { g: 1.2, s: ['#451a2a', '#d98aa0', '#fff2f4'] }, azure: { g: 1.6, s: ['#06203c', '#3b9be0', '#eaf6ff'] },
    foundry: { g: 4.0, s: ['#120805', '#b5521c', '#ffdcae'] }, deepblue: { g: 4.2, s: ['#040a20', '#2456b8', '#dcebff'] }, indigo: { g: 2.2, s: ['#120f36', '#6f6ad8', '#eeeaff'] },
  };
  const FAM_PAL = { home: ['ivory', 'honey', 'sand'], biz: ['walnut', 'lilac', 'royal'], shop: ['coral', 'rose', 'azure'], mfg: ['foundry', 'sand', 'honey'], infra: ['deepblue', 'indigo', 'azure'] };
  const hex3 = h => { const n = parseInt(h.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
  function grade(ctx, W, H2, pal) {
    if (!pal) return; let img; try { img = ctx.getImageData(0, 0, W, H2); } catch (e) { return; }
    const px = img.data, st = pal.s.map(hex3);
    for (let i = 0; i < px.length; i += 4) {
      const r = px[i], g = px[i + 1], b = px[i + 2], mx = Math.max(r, g, b), mn = Math.min(r, g, b), sat = mx ? (mx - mn) / mx : 0;
      let hue = 0; if (mx !== mn) { const dd = mx - mn; hue = (mx === r ? ((g - b) / dd) % 6 : mx === g ? (b - r) / dd + 2 : (r - g) / dd + 4) * 60; if (hue < 0) hue += 360; }
      const warm = hue >= 12 && hue <= 55, w = warm ? 1 : sat < 0.3 ? 1 : sat > 0.5 ? 0 : (0.5 - sat) / 0.2;   // how much of this pixel is "room", not a light or a screen
      if (w <= 0) continue;
      const L = Math.pow((0.3 * r + 0.59 * g + 0.11 * b) / 255, pal.g), lo = L < 0.5, tt = lo ? L * 2 : (L - 0.5) * 2, a = lo ? st[0] : st[1], c = lo ? st[1] : st[2];
      px[i] = r + (a[0] + (c[0] - a[0]) * tt - r) * w; px[i + 1] = g + (a[1] + (c[1] - a[1]) * tt - g) * w; px[i + 2] = b + (a[2] + (c[2] - a[2]) * tt - b) * w;
    }
    ctx.putImageData(img, 0, 0);
  }
  // The room's architecture belongs to its TYPE: ceiling, layout, light, floor, colour scheme, camera
  // (eye height and lens) and one big feature (columns, portal arches, a sunken centre).
  const HALL_STYLE = {
    hub: { fam: 'civic', shape: 'barrel', layout: 'radial', light: 'ring', floor: 'rings', frame: 'round', pal: 'royal', eye: 2.6, fov: 0.36, feature: 'pit' },
    'power-plant': { fam: 'infra', shape: 'octa', layout: 'radial', light: 'ring', floor: 'rings', frame: 'octa', pal: 'foundry', eye: 1.15, fov: 0.36, feature: 'none' },
    'civic-center': { fam: 'civic', shape: 'coffer', layout: 'side', light: 'grid', floor: 'tiles', frame: 'pads', pal: 'ivory', eye: 1.5, fov: 0.4, feature: 'columns' },
    immigration: { fam: 'civic', shape: 'coffer', layout: 'aisle', light: 'troughs', floor: 'lanes', frame: 'octa', pal: 'azure', eye: 1.5, fov: 0.46, feature: 'arches' },
    treasury: { fam: 'civic', shape: 'octa', layout: 'side', light: 'grid', floor: 'tiles', frame: 'round', pal: 'walnut', eye: 1.5, fov: 0.4, feature: 'columns' },
    court: { fam: 'civic', shape: 'vault', layout: 'radial', light: 'ring', floor: 'rings', frame: 'pads', pal: 'lilac', eye: 1.5, fov: 0.4, feature: 'pit' },
    'commons-guest': { fam: 'civic', shape: 'vault', layout: 'side', light: 'ring', floor: 'rings', frame: 'round', pal: 'rose', eye: 1.15, fov: 0.36, feature: 'none' },
    'commons-market': { fam: 'shop', shape: 'barrel', layout: 'aisle', light: 'troughs', floor: 'lanes', frame: 'pads', pal: 'coral', eye: 1.5, fov: 0.4, feature: 'arches' },
    'commons-workshop': { fam: 'mfg', shape: 'octa', layout: 'aisle', light: 'grid', floor: 'lanes', frame: 'octa', pal: 'foundry', eye: 2.6, fov: 0.36, feature: 'none' },
    'commons-archive': { fam: 'civic', shape: 'coffer', layout: 'aisle', light: 'grid', floor: 'tiles', frame: 'round', pal: 'honey', eye: 1.5, fov: 0.46, feature: 'columns' },
    'base-hall': { fam: 'civic', shape: 'barrel', layout: 'aisle', light: 'troughs', floor: 'tiles', frame: 'pads', pal: 'sand', eye: 1.5, fov: 0.4, feature: 'none' } };
  const DESIGNS = window.SPACE_DESIGNS || {};
  const designOf = d => DESIGNS[d.hall ? 'hall.' + d.parcel : d.archetype] || null;
  // the six detail sections (operator, 2026-12-05): spaces/details/<id>.json, inlined as window.SPACE_DETAILS
  const DETAILS = window.SPACE_DETAILS || {};
  function detailHTML(d) {
    const x = DETAILS[d.hall ? 'hall.' + d.parcel : d.archetype]; if (!x) return '';
    const nm = k => esc(String(k).replace(/_/g, ' ')), li = a => '<ul class="objs">' + a.join('') + '</ul>';
    return '<div class="more"><h4 class="mh">In more detail</h4>' +
      '<h4>1. What this space does</h4><p>' + esc(x.function) + '</p>' +
      '<h4>2. What it requires</h4><table class="needs"><tr><th>Requirement</th><th>What and why</th></tr>' + x.requires.map(r => '<tr><td><b>' + esc(r.what) + '</b></td><td>' + esc(r.detail) + '</td></tr>').join('') + '</table>' +
      '<h4>3. Design, and what is built inside</h4><p>' + esc(x.build.layout) + '</p><table class="needs"><tr><th>Built at the start</th><th>How many</th><th>Its job in the room</th></tr>' + x.build.starter.map(b => '<tr><td><b>' + nm(b.part) + '</b></td><td class="n">' + esc(b.count) + '</td><td>' + esc(b.role) + '</td></tr>').join('') + '</table>' +
      '<p class="muted small"><b>Added later, as the space develops:</b></p>' + li(x.build.later.map(t => '<li>' + esc(t) + '</li>')) +
      '<h4>4. How a Nous gets in and uses it</h4><p><b>Who may come in.</b> ' + esc(x.access.who) + '</p><ol class="objs">' + x.access.steps.map(t => '<li>' + esc(t) + '</li>').join('') + '</ol><p><b>What stays private.</b> ' + esc(x.access.private) + '</p><p class="muted small"><b>Today.</b> ' + esc(x.access.today) + '</p>' +
      '<h4>5. Who works here</h4>' + li(x.workers.map(w => '<li><b>' + esc(w.who) + '</b> ' + esc(w.does) + '</li>')) +
      '<h4>6. More to know</h4>' + li(x.extra.map(e => '<li><b>' + esc(e.label) + '.</b> ' + esc(e.text) + '</li>')) +
      '<p class="muted small">Sources: ' + x.sources.map(esc).join(' · ') + '</p></div>';
  }
  function roomStyle(d) {
    const ds = designOf(d);
    if (ds && ds.room) { const rm = ds.room, long = rm.depth === 'long';
      return { fam: d.hall ? 'civic' : d.archetype.split('.')[0], designed: true, shape: rm.ceiling || 'vault', layout: long ? 'aisle' : 'radial', depth: rm.depth || 'medium', width: rm.width || 'medium', centre: rm.centre,
        light: rm.light || 'ring', floor: rm.floor || 'tiles', frame: rm.frame || 'pads', pal: rm.palette || 'ivory', floorTone: rm.floorTone || 'cream', eye: rm.eye || 1.5, fov: rm.lens || 0.4, feature: 'none' }; }
    if (d.hall) return { floorTone: 'cream', ...HALL_STYLE[d.parcel] };
    const hs = fnv('roomstyle:' + d.archetype), fam = d.archetype.split('.')[0], layout = fam === 'home' ? ['radial', 'side'][(hs >>> 2) % 2] : ['radial', 'aisle', 'side'][(hs >>> 2) % 3];
    return { fam, shape: ['vault', 'octa', 'barrel', 'coffer'][hs % 4], layout, light: layout === 'aisle' ? ['troughs', 'grid'][(hs >>> 5) % 2] : ['ring', 'ring', 'grid'][(hs >>> 5) % 3],
      floor: layout === 'aisle' ? ['lanes', 'tiles'][(hs >>> 7) % 2] : ['rings', 'rings', 'tiles'][(hs >>> 7) % 3], frame: ['pads', 'round', 'octa'][(hs >>> 9) % 3],
      pal: (FAM_PAL[fam] || FAM_PAL.home)[(hs >>> 11) % 3], floorTone: ['cream', 'walnut', 'terracotta'][(hs >>> 13) % 3], side: (hs >>> 15) % 2 ? 1 : -1,
      eye: [1.15, 1.5, 1.5, 2.6][(hs >>> 17) % 4], fov: [0.34, 0.4, 0.47][(hs >>> 19) % 3], feature: layout === 'aisle' ? ['columns', 'none', 'arches'][(hs >>> 21) % 3] : ['none', 'pit', 'columns'][(hs >>> 21) % 3] };
  }
  function drawInterior(cv, d, pins) {
    const tags = [];
    const ctx = cv.getContext('2d'), Wc = cv.width, Hc = cv.height, v = d.shell, a = d.hall ? { name: d.title, interiorParts: d.parts } : ARCH[d.archetype];
    { const ds0 = designOf(d); THEME = (ds0 && ds0.room && THEMES[ds0.room.theme]) || null; }
    const acc = THEME ? THEME.acc : v.accentHex === '#eceae4' ? '#bff4fb' : v.accentHex, tone = TONE[v.lightTone] || '#f1f4ff', warmRoom = v.lightTone === '3000K';
    const F0 = FINISH[v.shellMix] || FINISH['rib-heavy'], F = THEME ? { kind: F0.kind, wall: THEME.wall, ceil: THEME.ceil, frame: THEME.frame } : F0, wc = h => (warmRoom && WARM[h]) || h;
    const [wl, wd] = F.wall.map(wc), [cl, cd] = F.ceil.map(wc), [frl, frd] = F.frame.map(wc), wl0 = wl, wd0 = wd;
    const r = k => rnd(d, 'iv:' + k);
    const S = roomStyle(d), aisle = S.layout === 'aisle';
    const DESIGN = designOf(d);
    const hw = S.designed ? ({ narrow: 4.6, medium: 5.6, wide: 6.6 }[S.width] || 5.6) + 0.4 * r('hw') : (aisle ? 4.6 : 5.4) + 1.2 * r('hw'), H = d.volume.height, Dp = S.designed ? ({ short: 12, medium: 15, long: 19 }[S.depth] || 15) + r('dp') : aisle ? 16 + 5 * r('dp') : 11 + 4 * r('dp'), e = S.eye || 1.5, c = 3.6, f = Wc * (S.fov || 0.4);
    const Rx = S.shape === 'barrel' ? hw * 0.72 : S.shape === 'coffer' ? 0.45 : S.shape === 'octa' ? 1.6 : 1.3, Ry = S.shape === 'barrel' ? H - 2.5 : S.shape === 'coffer' ? 0.45 : S.shape === 'octa' ? 1.5 : 1.3, fh = hw - Rx;
    // a point of the ceiling's edge profile: tt = 0 at the top of the wall, 1 where the flat ceiling starts
    const arc = (s, tt) => S.shape === 'octa' ? [s * (hw - Rx * tt), H - Ry + Ry * tt] : [s * (fh + Rx * Math.cos(tt * Math.PI / 2)), H - Ry + Ry * Math.sin(tt * Math.PI / 2)];
    const cx = Wc / 2 + (v.hatchOffsetPct - 50) * 0.7 + (S.layout === 'side' ? (S.side || 1) * Wc * 0.12 : 0), cy = Hc * (e > 2 ? 0.4 : e < 1.3 ? 0.63 : 0.55), zn = -2.6;
    const P = (x, y, z) => [cx + f * x / (z + c), cy - f * (y - e) / (z + c)];
    // every face is drawn with softly rounded corners (smooth joints, no hard seams); colours are warmed
    const quad = (pts, fill, stroke, lw) => { const q = pts.map(p => P(p[0], p[1], p[2])), n = q.length; let minE = Infinity; for (let i = 0; i < n; i++) { const a = q[i], b = q[(i + 1) % n]; minE = Math.min(minE, Math.hypot(b[0] - a[0], b[1] - a[1])); } const rad = Math.max(0, Math.min(Wc / 60, minE * 0.22)); ctx.beginPath(); if (rad < 1.5 || n < 3) q.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); else { const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], s0 = mid(q[n - 1], q[0]); ctx.moveTo(s0[0], s0[1]); for (let i = 0; i < n; i++) { const b = q[i], c2 = q[(i + 1) % n]; ctx.arcTo(b[0], b[1], c2[0], c2[1], rad); } } ctx.closePath(); if (fill) { ctx.fillStyle = warmify(fill); ctx.fill(); } if (stroke) { ctx.strokeStyle = warmify(stroke); ctx.lineWidth = lw || 0.7; ctx.stroke(); } };
    const seg = (p0, p1, col, w) => { const p = P(...p0), q = P(...p1); ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); ctx.strokeStyle = warmify(col); ctx.lineWidth = w || 0.7; ctx.lineCap = 'round'; ctx.stroke(); };
    const ring = (plane, c0, rad, fill, stroke, lw, n) => { fill = warmify(fill); stroke = warmify(stroke); ctx.beginPath(); for (let t = 0; t <= (n || 64); t++) { const an = t / (n || 64) * Math.PI * 2, u = Math.cos(an) * rad, w = Math.sin(an) * rad; const p = plane === 'y' ? [c0[0] + u, c0[1], c0[2] + w] : plane === 'x' ? [c0[0], c0[1] + w, c0[2] + u] : [c0[0] + u, c0[1] + w, c0[2]]; const q = P(...p); t ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]); } if (fill) { ctx.fillStyle = fill; ctx.fill(); } if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw || 1; ctx.stroke(); } };
    const glowAt = (p, rad, col) => { const q = P(...p), g = ctx.createRadialGradient(q[0], q[1], 0, q[0], q[1], rad); g.addColorStop(0, col); g.addColorStop(1, 'rgba(0,0,0,0)'); ctx.fillStyle = g; ctx.fillRect(q[0] - rad, q[1] - rad, rad * 2, rad * 2); };
    const bloom = (col, blur, fn) => { ctx.save(); ctx.shadowColor = col; ctx.shadowBlur = blur; fn(); ctx.restore(); };
    const grad = (p0, p1, c0, c1) => { const a0 = P(...p0), a1 = P(...p1), g = ctx.createLinearGradient(a0[0], a0[1], a1[0], a1[1]); g.addColorStop(0, warmify(c0)); g.addColorStop(1, warmify(c1)); return g; };
    // A monitor is a pane of clear glass with a glowing readout: cyan text and diagrams, and in gold the Nous's own
    // network (nodes and links, never a human figure). map(u, v) gives the pane's point for u, v in 0..1.
    const holo = (map, key, front) => {
      const pt = (u, w) => P(...map(u, w)), A = pt(0, 0), B = pt(1, 0), C2 = pt(1, 1), D2 = pt(0, 1);
      const wpx = Math.hypot(B[0] - A[0], B[1] - A[1]), hpx = Math.hypot(D2[0] - A[0], D2[1] - A[1]);
      const pane = () => { ctx.beginPath(); ctx.moveTo(A[0], A[1]); ctx.lineTo(B[0], B[1]); ctx.lineTo(C2[0], C2[1]); ctx.lineTo(D2[0], D2[1]); ctx.closePath(); };
      ctx.save(); const g = ctx.createLinearGradient(D2[0], D2[1], A[0], A[1]); g.addColorStop(0, 'rgba(150,240,250,.20)'); g.addColorStop(1, 'rgba(20,105,135,.36)'); pane(); ctx.fillStyle = g; ctx.fill();
      ctx.shadowColor = 'rgba(120,240,255,.95)'; ctx.shadowBlur = Math.max(4, wpx * 0.08); ctx.strokeStyle = 'rgba(185,248,255,.95)'; ctx.lineWidth = Math.max(1, wpx / 70); pane(); ctx.stroke(); ctx.restore();
      const CY = 'rgba(160,242,252,.92)', GD = 'rgba(246,190,92,.96)', lw = Math.max(0.7, wpx / 120);
      const ln = (u0, w0, u1, w1, col, wd2) => { const p0 = pt(u0, w0), p1 = pt(u1, w1); ctx.beginPath(); ctx.moveTo(p0[0], p0[1]); ctx.lineTo(p1[0], p1[1]); ctx.strokeStyle = col; ctx.lineWidth = wd2; ctx.stroke(); };
      ctx.save(); ctx.lineCap = 'round';
      if (wpx < 24 || hpx < 18) { for (let j = 0; j < 3; j++) ln(0.14, 0.75 - j * 0.25, 0.4 + 0.45 * r(key + 's' + j), 0.75 - j * 0.25, j ? CY : GD, lw); ctx.restore(); return; }
      ctx.shadowColor = 'rgba(120,240,255,.85)'; ctx.shadowBlur = 3;
      ln(0.06, 0.93, 0.46, 0.93, CY, lw * 2.2); ln(0.6, 0.93, 0.94, 0.93, GD, lw * 1.6);                       // title bars
      for (let gi = 0; gi < 2; gi++) { const top = 0.83 - gi * 0.25; ln(0.06, top, 0.28, top, GD, lw * 1.4); for (let j = 1; j <= 4; j++) ln(0.06, top - j * 0.042, 0.2 + 0.22 * r(key + 't' + gi + j), top - j * 0.042, CY, lw * 0.8); } // two text blocks
      { const cu = 0.24, cw = 0.19, ru = 0.15, rw = ru * wpx / Math.max(1, hpx); for (const k of [1, 0.62]) { ctx.beginPath(); for (let i = 0; i <= 28; i++) { const an = i / 28 * Math.PI * 2, q = pt(cu + Math.cos(an) * ru * k, cw + Math.sin(an) * rw * k); i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]); } ctx.strokeStyle = CY; ctx.lineWidth = lw; ctx.stroke(); } for (let i = 0; i < 10; i++) { const an = i / 10 * Math.PI * 2; ln(cu + Math.cos(an) * ru * 0.7, cw + Math.sin(an) * rw * 0.7, cu + Math.cos(an) * ru * 0.95, cw + Math.sin(an) * rw * 0.95, CY, lw * 0.8); } const q = pt(cu, cw); ctx.fillStyle = GD; ctx.beginPath(); ctx.arc(q[0], q[1], Math.max(1, wpx / 45), 0, 7); ctx.fill(); } // the ring diagram
      for (let i = 0; i < 9; i++) ln(0.56 + i * 0.045, 0.06, 0.56 + i * 0.045, 0.08 + 0.14 * r(key + 'b' + i), CY, lw * 1.6); // the data stream
      ctx.shadowColor = 'rgba(255,200,110,.9)';
      const layers = [2, 3, 3, 1].map((n, L) => Array.from({ length: n }, (_, i) => [0.54 + 0.4 * (i + 0.5) / n + (r(key + 'n' + L + i) - 0.5) * 0.05, 0.84 - L * 0.16]));
      for (let L = 0; L < 3; L++) for (const p0 of layers[L]) for (const p1 of layers[L + 1]) ln(p0[0], p0[1], p1[0], p1[1], 'rgba(246,190,92,.6)', lw * 0.8);
      for (const L of layers) for (const p0 of L) { const q = pt(p0[0], p0[1]); ctx.fillStyle = GD; ctx.beginPath(); ctx.arc(q[0], q[1], Math.max(1.2, wpx / 36), 0, 7); ctx.fill(); }      // the Nous's network, in gold
      if (front && wpx > 70) { ctx.shadowBlur = 0; ctx.fillStyle = CY; ctx.font = '600 ' + Math.max(6, Math.round(wpx / 13)) + 'px ui-monospace,monospace'; const q = pt(0.06, 0.975); ctx.fillText('NOUS STATE', q[0], q[1] + wpx / 26); }
      ctx.restore();
    };
    ctx.clearRect(0, 0, Wc, Hc); ctx.fillStyle = '#2a1e15'; ctx.fillRect(0, 0, Wc, Hc);
    const fz = S.designed ? Dp * (S.centre === undefined ? 0.5 : S.centre) : aisle ? Dp - 3.2 : Dp * (0.5 + 0.08 * r('fz')), yv = H - Ry;

    // ---- ceiling: a vault (walls curve into it), a recessed centre with a bright ring, long light strips ----
    // The ceiling is built in bays between arched ribs (operator references 2026-12-04): each bay has a padded pod on
    // both vault sides with an inset light slot or a striped vent, an embossed panel overhead and two recessed lights.
    const PRF = []; for (let k = 0; k <= 6; k++) { const q = arc(-1, k / 6); PRF.push([q[0], q[1], 0.8 + 0.04 * k]); } for (let k = 0; k <= 6; k++) { const q = arc(1, 1 - k / 6); PRF.push([q[0], q[1], 1.04 - 0.04 * k]); }
    const ribStep = (v.shellMix === 'rib-heavy' ? 4.4 : 5.6) / 2, ribZ = []; for (let z = 0; z < Dp; z += ribStep) ribZ.push(z);
    const inner = (q, dd) => { const dx = -q[0], dy = (yv - 0.6) - q[1], L2 = Math.hypot(dx, dy) || 1; return [q[0] + dx / L2 * dd, q[1] + dy / L2 * dd]; };
    const bays = [[zn, 0], ...ribZ.map((z, i) => [z, Math.min(Dp, ribZ[i + 1] === undefined ? Dp : ribZ[i + 1])])].reverse();
    bays.forEach(([z0, z1], bi) => {
      for (let i = 0; i < PRF.length - 1; i++) { const a0 = PRF[i], a1 = PRF[i + 1], lum = (a0[2] + a1[2]) / 2; quad([[a0[0], a0[1], z0], [a1[0], a1[1], z0], [a1[0], a1[1], z1], [a0[0], a0[1], z1]], grad([0, H, z0], [0, H, z1], shade(cd, lum), shade(cl, lum))); }
      const zl = z1 - z0; if (zl > 1.2) {
        // overhead: an embossed, chamfered panel, nested twice, and two recessed lights
        for (const [ins, col] of [[0.22, 'rgba(120,85,50,.30)'], [0.4, 'rgba(255,250,240,.55)']]) { const xa = fh - ins - 0.3, ch = 0.3; if (xa > 1) quad([[-xa + ch, H - 0.005, z0 + ins], [xa - ch, H - 0.005, z0 + ins], [xa, H - 0.005, z0 + ins + ch], [xa, H - 0.005, z1 - ins - ch], [xa - ch, H - 0.005, z1 - ins], [-xa + ch, H - 0.005, z1 - ins], [-xa, H - 0.005, z1 - ins - ch], [-xa, H - 0.005, z0 + ins + ch]], null, col, 1.2); }
        if (S.light === 'grid' || (S.light === 'ring' && Math.abs((z0 + z1) / 2 - fz) > 3.6)) { const lx = Math.min(S.light === 'grid' ? 2.2 : 1.5, Math.max(0.5, fh * 0.55)), lh = S.light === 'grid' ? 0.75 : 0.45; if (fh > 0.9) bloom(tone, 12, () => { for (const s of [-1, 1]) quad([[s * lx - lh, H - 0.008, z0 + zl * 0.3], [s * lx + lh, H - 0.008, z0 + zl * 0.3], [s * lx + lh, H - 0.008, z0 + zl * 0.7], [s * lx - lh, H - 0.008, z0 + zl * 0.7]], '#fffaf0'); }); }
        // both vault sides: a padded pod, with a light slot or (every third bay) a striped vent
        if (Rx > 0.8) for (const s of [-1, 1]) { const idx = s < 0 ? [1, 2, 3, 4, 5] : [12, 11, 10, 9, 8], pts = idx.map(i => inner(PRF[i], 0.06));
          quad([...pts.map(q => [q[0], q[1], z0 + 0.22]), ...pts.slice().reverse().map(q => [q[0], q[1], z1 - 0.22])], grad([0, H, z0], [0, H, z1], shade(cl, 0.96), shade(cl, 1.06)), 'rgba(120,85,50,.35)', 1.2);
          const m0 = inner(PRF[idx[1]], 0.08), m1 = inner(PRF[idx[3]], 0.08);
          if ((bi + (s < 0 ? 0 : 1)) % 3 === 2) { quad([[m0[0], m0[1], z0 + 0.5], [m1[0], m1[1], z0 + 0.5], [m1[0], m1[1], z1 - 0.5], [m0[0], m0[1], z1 - 0.5]], '#8a5a34'); for (let q = 0.6; q < zl - 0.6; q += 0.22) seg([m0[0], m0[1], z0 + q], [m1[0], m1[1], z0 + q + 0.16], 'rgba(226,150,90,.9)', 1.3); }
          else bloom('#fff6e6', 16, () => quad([[m0[0], m0[1], z0 + 0.55], [m1[0], m1[1], z0 + 0.55], [m1[0], m1[1], z1 - 0.55], [m0[0], m0[1], z1 - 0.55]], '#fffdf7')); }
      }
      // the rib at this bay's near edge: an arched band standing out from the vault, in the frame finish
      if (z0 >= 0) { const zf = z0 - 0.14, zb = z0 + 0.14, IN = PRF.map(q => inner(q, 0.24));
        for (let i = 0; i < PRF.length - 1; i++) quad([[IN[i][0], IN[i][1], zf], [IN[i + 1][0], IN[i + 1][1], zf], [IN[i + 1][0], IN[i + 1][1], zb], [IN[i][0], IN[i][1], zb]], shade(frd, 1.12));
        for (let i = 0; i < PRF.length - 1; i++) quad([[PRF[i][0], PRF[i][1], zf], [PRF[i + 1][0], PRF[i + 1][1], zf], [IN[i + 1][0], IN[i + 1][1], zf], [IN[i][0], IN[i][1], zf]], shade(frl, 0.9 + 0.12 * Math.min(PRF[i][2], 1)));
        ctx.beginPath(); IN.forEach((q, i) => { const s2 = P(q[0], q[1], zf); i ? ctx.lineTo(s2[0], s2[1]) : ctx.moveTo(s2[0], s2[1]); }); ctx.strokeStyle = 'rgba(255,250,240,.6)'; ctx.lineWidth = 1.4; ctx.lineJoin = 'round'; ctx.stroke(); }
    });
    if (S.light === 'ring') { const hung = S.shape === 'barrel', ry = hung ? H - 0.85 : H - 0.02, rR = hung ? 2.4 : Math.min(3.2, Math.max(1.8, fh + 0.4)), k2 = rR / 3.2;
      if (hung) for (let q = 0; q < 4; q++) { const an = q * Math.PI / 2 + 0.6; seg([Math.cos(an) * rR, ry, fz + Math.sin(an) * rR], [Math.cos(an) * rR * 0.7, H - 0.25, fz + Math.sin(an) * rR * 0.7], shade(frd, 1.0), 2); }
      ring('y', [0, ry + 0.01, fz], rR, shade(cd, 0.8), null); ring('y', [0, ry, fz], 2.3 * k2, shade(cl, 1.08), null);
      bloom('#ffffff', 22, () => { ring('y', [0, ry - 0.01, fz], 3.05 * k2, null, '#f7fbff', 7); ring('y', [0, ry - 0.01, fz], 1.5 * k2, null, tone, 3); });
      ring('y', [0, ry - 0.01, fz], 2.5 * k2, null, acc, 1.4); glowAt([0, ry - 0.3, fz], 140, 'rgba(255,255,255,.18)'); }
    else if (S.light === 'troughs') { const xs = fh > 1.6 ? [-Math.min(2.4, fh * 0.6), Math.min(2.4, fh * 0.6)] : [0];
      for (const x of xs) { quad([[x - 0.42, H - 0.012, zn], [x + 0.42, H - 0.012, zn], [x + 0.42, H - 0.012, Dp], [x - 0.42, H - 0.012, Dp]], shade(cd, 0.82)); bloom('#fff8ea', 20, () => quad([[x - 0.26, H - 0.016, zn], [x + 0.26, H - 0.016, zn], [x + 0.26, H - 0.016, Dp], [x - 0.26, H - 0.016, Dp]], '#fffdf6')); } }
    { const z0 = fz + 3.4, z1 = Math.min(Dp - 0.4, fz + 4.6); if (z1 - z0 > 0.6) { const sx2 = 2.1, yb = H - 0.85; quad([[-sx2, yb, z0], [sx2, yb, z0], [sx2 + 0.4, H, z0], [-sx2 - 0.4, H, z0]], grad([0, H, z0], [0, yb, z0], shade(cl, 0.95), shade(cd, 0.85)), 'rgba(0,0,0,.3)', 1); quad([[-sx2, yb, z0], [sx2, yb, z0], [sx2, yb, z1], [-sx2, yb, z1]], shade(cd, 0.7)); for (const mx of [-1.25, 0.25]) holo((u, w) => [mx + u * 1.0, yb + 0.1 + w * 0.62, z0 - 0.02], 'sof' + mx, true); bloom(tone, 10, () => seg([-sx2, yb + 0.02, z0 - 0.01], [sx2, yb + 0.02, z0 - 0.01], tone, 2)); } }

    // ---- back wall, with a round hull-camera screen (a bolted porthole-shaped display, never a window) ----
    quad([[-hw, 0, Dp], [hw, 0, Dp], [hw, yv, Dp], [-hw, yv, Dp]], grad([0, yv, Dp], [0, 0, Dp], wl, wd));
    { const prof = []; for (let k = 0; k <= 8; k++) { const q = arc(-1, k / 8); prof.push([q[0], q[1], Dp]); } for (let k = 0; k <= 8; k++) { const q = arc(1, 1 - k / 8); prof.push([q[0], q[1], Dp]); } prof.push([hw, yv - 0.01, Dp], [-hw, yv - 0.01, Dp]); quad(prof, grad([0, H, Dp], [0, yv, Dp], shade(wl, 1.02), wl)); } // the far wall fills the ceiling's profile
    const px = (v.mirrorZ ? -1 : 1) * hw * 0.28, py = 2.0, pr = 1.15 + 0.25 * r('pr');
    for (const xs of [-1, 1]) { const xc = -Math.sign(px || 1) * hw * (0.45 + 0.17 * (xs + 1) / 2) * 1, w2 = 0.75; if (Math.abs(xc) > hw - 0.6) continue; quad([[xc - w2, 0.2, Dp - 0.01], [xc + w2, 0.2, Dp - 0.01], [xc + w2, yv - 0.2, Dp - 0.01], [xc - w2, yv - 0.2, Dp - 0.01]], shade(wl, 0.95), 'rgba(0,0,0,.3)', 1.2); seg([xc - w2, 0.2, Dp - 0.02], [xc + w2, yv - 0.2, Dp - 0.02], 'rgba(0,0,0,.25)', 1.4); seg([xc + w2, 0.2, Dp - 0.02], [xc - w2, yv - 0.2, Dp - 0.02], 'rgba(0,0,0,.25)', 1.4); seg([xc - w2 + 0.05, yv - 0.25, Dp - 0.02], [xc + w2 - 0.05, yv - 0.25, Dp - 0.02], 'rgba(255,255,255,.4)', 1); }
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
      if (F.kind !== 'padded') for (let z = 0.5; z < Dp * 0.62 - 2.0; z += 2.8) { // chamfered relief panels, nested twice
        for (const [inset, col] of [[0, 'rgba(0,0,0,.28)'], [0.12, 'rgba(255,255,255,.22)']]) { const y0 = 0.45 + inset, y1 = yv - 0.35 - inset, z0 = z + inset, z1 = z + 2.0 - inset, ch = 0.25; quad([[x - s * 0.02, y0 + ch, z0], [x - s * 0.02, y1 - ch, z0], [x - s * 0.02, y1, z0 + ch], [x - s * 0.02, y1, z1 - ch], [x - s * 0.02, y1 - ch, z1], [x - s * 0.02, y0 + ch, z1], [x - s * 0.02, y0, z1 - ch], [x - s * 0.02, y0, z0 + ch]], null, col, 1.2); } }
      for (let z = Dp * 0.64; z < Dp - 0.9; z += 1.15) { // tan embossed panels toward the far wall (nested, rounded)
        quad([[x - s * 0.08, 0.45, z], [x - s * 0.08, yv - 0.35, z], [x - s * 0.08, yv - 0.35, z + 0.9], [x - s * 0.08, 0.45, z + 0.9]], grad([x, yv, z], [x, 0.45, z], '#cf9558', '#a8703c'), 'rgba(90,55,25,.4)', 1);
        for (const ins of [0.14, 0.27]) quad([[x - s * 0.09, 0.45 + ins, z + ins], [x - s * 0.09, yv - 0.35 - ins, z + ins], [x - s * 0.09, yv - 0.35 - ins, z + 0.9 - ins], [x - s * 0.09, 0.45 + ins, z + 0.9 - ins]], null, 'rgba(255,225,185,.55)', 1.1); }
      bloom(tone, 12, () => seg([x - s * 0.05, 0.06, zn], [x - s * 0.05, 0.06, Dp], tone, 2.4)); // skirting light
      const pstep = v.shellMix === 'rib-heavy' ? 4.4 : 5.6;
      for (let z = pstep * 0.5; z < Dp; z += pstep) { const xi = x - s * 0.5; quad([[x, 0, z - 0.42], [xi, 0, z - 0.28], [xi, yv, z - 0.28], [x, yv, z - 0.42]], grad([x, yv, z - 0.42], [xi, yv, z - 0.28], shade(frd, 1.1), shade(frl, 1.02))); { const a0 = P(xi, yv, z - 0.28), a1 = P(xi, yv, z + 0.28), gg = ctx.createLinearGradient(a0[0], 0, a1[0], 0); gg.addColorStop(0, warmify(shade(frd, 1.05))); gg.addColorStop(0.45, warmify(shade(frl, 1.08))); gg.addColorStop(1, warmify(shade(frd, 1.0))); quad([[xi, 0, z - 0.28], [xi, 0, z + 0.28], [xi, yv, z + 0.28], [xi, yv, z - 0.28]], gg); } bloom(acc, 10, () => { for (const y of [0.5, 2.9]) quad([[xi - s * 0.01, y, z - 0.25], [xi - s * 0.01, y, z + 0.25], [xi - s * 0.01, y + 0.14, z + 0.25], [xi - s * 0.01, y + 0.14, z - 0.25]], acc); }); }
      const ns = S.designed ? 0 : Math.max(1, Math.min(4, Math.ceil(SCREENS(a.interiorParts) / 2)));
      for (let k = 0; k < ns; k++) { const z = 1.6 + (Dp - 5) * r('sz' + s + k), w = 1.3 + r('sw' + s + k); if (z > Dp * 0.6) continue; holo((u, w2) => [x - s * 0.12, 1.15 + w2 * 1.25, s < 0 ? z + u * w : z + w - u * w], 'wall' + s + k); }
    }

    // ---- deck: polished plates that reflect, thick segmented light rings round the centrepiece ----
    quad([[-hw, 0, zn], [hw, 0, zn], [hw, 0, Dp], [-hw, 0, Dp]], grad([0, 0, Dp], [0, 0, zn], ...(THEME ? THEME.floor : { cream: ['#efe5d3', '#d9c6a6'], walnut: ['#c79a6c', '#8a5e3c'], terracotta: ['#edc3a4', '#cf9370'] }[S.floorTone] || ['#efe5d3', '#d9c6a6'])));
    for (let x = -hw + 1.5; x < hw; x += 1.5) seg([x, 0, zn], [x, 0, Dp], 'rgba(150,120,85,.12)', 1);
    for (let z = zn + 0.5; z < Dp; z += 1.8) seg([-hw, 0, z], [hw, 0, z], 'rgba(150,120,85,.1)', 1);
    for (const s of [-1, 1]) { const q0 = P(s * hw * 0.93, 0, zn + 0.3), q1 = P(s * hw * 0.9, 0, Dp); const gg = ctx.createLinearGradient(q0[0], q0[1], q1[0], q1[1]); gg.addColorStop(0, 'rgba(255,255,255,.14)'); gg.addColorStop(1, 'rgba(255,255,255,0)'); ctx.strokeStyle = gg; ctx.lineWidth = Wc / 90; ctx.beginPath(); ctx.moveTo(q0[0], q0[1]); ctx.lineTo(q1[0], q1[1]); ctx.stroke(); }
    { const q0 = P(0, 0, fz), q1 = P(0, 0, zn + 0.5), rg = ctx.createLinearGradient(0, q0[1], 0, q1[1]); rg.addColorStop(0, 'rgba(235,245,255,.20)'); rg.addColorStop(1, 'rgba(235,245,255,0)'); ctx.fillStyle = rg; const w0 = P(-1.2, 0, fz), w1 = P(1.2, 0, fz), w2 = P(2.2, 0, zn + 0.5), w3 = P(-2.2, 0, zn + 0.5); ctx.beginPath(); ctx.moveTo(w0[0], w0[1]); ctx.lineTo(w1[0], w1[1]); ctx.lineTo(w2[0], w2[1]); ctx.lineTo(w3[0], w3[1]); ctx.closePath(); ctx.fill(); }
    for (const s of [-1, 1]) { const RC = 0.5; for (let k = 0; k < 5; k++) { const a0 = k / 5 * Math.PI / 2, a1 = (k + 1) / 5 * Math.PI / 2, p0 = [s * (hw - RC + RC * Math.cos(a0)), RC - RC * Math.sin(a0)], p1 = [s * (hw - RC + RC * Math.cos(a1)), RC - RC * Math.sin(a1)]; quad([[p0[0], p0[1], zn], [p1[0], p1[1], zn], [p1[0], p1[1], Dp], [p0[0], p0[1], Dp]], grad([0, 0, zn], [0, 0, Dp], shade(wd0, 0.95 + 0.02 * k), shade(wl0, 0.92 + 0.02 * k))); } bloom(tone, 12, () => seg([s * (hw - 0.5), 0.02, zn], [s * (hw - 0.5), 0.02, Dp], tone, 2.4)); }
    const band = THEME ? THEME.floorLine : S.floorTone === 'cream' ? 'rgba(122,84,48,.8)' : 'rgba(250,240,222,.8)';
    if (S.floor === 'tiles') { for (let ix = 0, x = -hw + 0.6; x < hw - 0.6; x += 1.5, ix++) for (let iz = 0, z = 0; z < Dp - 0.5; z += 1.8, iz++) if ((ix + iz) % 2 === 0) quad([[x + 0.08, 0.006, z + 0.08], [x + 1.42, 0.006, z + 0.08], [x + 1.42, 0.006, z + 1.72], [x + 0.08, 0.006, z + 1.72]], THEME ? (h => 'rgba(' + [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)).join(',') + ',.22)')(THEME.floorLine) : S.floorTone === 'cream' ? 'rgba(160,115,70,.16)' : 'rgba(255,245,228,.16)');
      for (const s of [-1, 1]) quad([[s * (hw - 0.95) - 0.12, 0.007, 0.2], [s * (hw - 0.95) + 0.12, 0.007, 0.2], [s * (hw - 0.95) + 0.12, 0.007, Dp - 0.6], [s * (hw - 0.95) - 0.12, 0.007, Dp - 0.6]], band); }
    if (S.floor === 'lanes') { for (const s of [-1, 1]) quad([[s * 1.9 - 0.2, 0.007, zn], [s * 1.9 + 0.2, 0.007, zn], [s * 1.9 + 0.2, 0.007, Dp - 0.5], [s * 1.9 - 0.2, 0.007, Dp - 0.5]], band);
      for (let z = 0.6; z < fz - 2.5; z += 2.2) quad([[-0.9, 0.007, z], [0, 0.007, z + 0.9], [0.9, 0.007, z], [0.9, 0.007, z + 0.45], [0, 0.007, z + 1.35], [-0.9, 0.007, z + 0.45]], band);
      bloom(tone, 12, () => { for (const s of [-1, 1]) quad([[s * 1.55 - 0.035, 0.009, zn], [s * 1.55 + 0.035, 0.009, zn], [s * 1.55 + 0.035, 0.009, Dp - 0.5], [s * 1.55 - 0.035, 0.009, Dp - 0.5]], '#fffaf0'); }); }
    if (S.feature === 'pit' && !aisle) for (const [rad, al] of [[4.6, 0.14], [4.1, 0.16], [3.6, 0.18]]) ring('y', [0, 0.004, fz], rad, 'rgba(70,42,18,' + al + ')', 'rgba(255,248,235,.5)', 1.6); // three steps down to the centre of work
    if (S.floor === 'rings') { ring('y', [0, 0.005, fz], 3.4, 'rgba(255,255,255,.04)', null);
      bloom('#ffffff', 18, () => { ctx.save(); ctx.setLineDash([Wc / 22, Wc / 70]); ring('y', [0, 0.01, fz], 3.4, null, '#f4f8ff', Wc / 120); ctx.restore(); ring('y', [0, 0.01, fz], 2.5, null, tone, Wc / 300); });
      ring('y', [0, 0.01, fz], 4.1, null, acc, 1.6);
      ctx.save(); ctx.setLineDash([Wc / 14, Wc / 40]); ring('y', [0, 0.008, fz], 5.0, null, band, Wc / 70); ctx.restore();
      for (let k = 0; k < 18; k++) { const an = k / 18 * Math.PI * 2; if (Math.sin(an) > 0.55) continue; const ca = Math.cos(an), sa = Math.sin(an); quad([[ca * 5.5 - sa * 0.25, 0.008, fz + sa * 5.5 + ca * 0.25], [ca * 5.5 + sa * 0.25, 0.008, fz + sa * 5.5 - ca * 0.25], [ca * 6.6 + sa * 0.3, 0.008, fz + sa * 6.6 - ca * 0.3], [ca * 6.6 - sa * 0.3, 0.008, fz + sa * 6.6 + ca * 0.3]], band); } }
    else if (!aisle && !S.designed) bloom(tone, 12, () => ring('y', [0, 0.01, fz], 2.6, null, tone, Wc / 300)); // one thin ring still marks the centre of work

    // the type's colour scheme colours the room itself (walls, ceiling, deck); objects keep their own solid colours
    if (!THEME) grade(ctx, Wc, Hc, PALETTES[S.pal]);
    composeParts(ctx, P, quad, seg, ring, glowAt, d, a, { hw, H, Dp, fz, e, acc, tone, r, grad, bloom, warm: true, warmify, tags, holo, S, yv, tall: S.fam === 'infra', canopy: S.fam === 'shop', big: S.fam === 'mfg', f, c, design: DESIGN });
    if (!S.designed && SCREENS(a.interiorParts) > 0 && !tags.some(q => q.k === 'display_sheet')) tags.push({ k: 'display_sheet', p: P(-hw + 0.05, 1.75, 1.6 + (Dp - 5) * r('sz' + -1 + 0) + 0.6) });

    // ---- a vignette (no haze, no colour wash, no frame: operator 2026-12-04) ----
    { const vg = ctx.createRadialGradient(Wc / 2, Hc / 2, Hc * 0.35, Wc / 2, Hc / 2, Wc * 0.62); vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,.55)'); ctx.fillStyle = vg; ctx.fillRect(0, 0, Wc, Hc); }
    if (pins) tags.forEach((q, i) => { const x = Math.max(Wc * 0.09, Math.min(Wc * 0.91, q.p[0])), y = Math.max(Hc * 0.1, Math.min(Hc * 0.9, q.p[1])), rad = Wc / 85; ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.5)'; ctx.shadowBlur = 6; ctx.beginPath(); ctx.arc(x, y, rad, 0, 7); ctx.fillStyle = '#C96442'; ctx.fill(); ctx.restore(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(x, y, rad, 0, 7); ctx.stroke(); ctx.fillStyle = '#fff'; ctx.font = '700 ' + Math.round(rad * 1.15) + 'px ui-monospace,monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(String(i + 1), x, y + 1); ctx.textAlign = 'start'; ctx.textBaseline = 'alphabetic'; });
    ctx.fillStyle = (THEME ? THEME.dark === true : PALETTES[S.pal] && PALETTES[S.pal].g > 2) ? 'rgba(255,248,238,.95)' : 'rgba(70,48,30,.92)'; ctx.font = '600 ' + Math.max(9, Math.round(Wc / 95)) + 'px ui-monospace,monospace'; ctx.textAlign = 'center'; ctx.fillText(d.parcel + ' · ' + a.name.toUpperCase(), Wc / 2, Hc * 0.04); ctx.textAlign = 'start';
    THEME = null;
    return tags.map(q => q.k);
  }


  // ---------- the gallery: all 156, grouped by wing, decks as rows ----------
  const host = document.getElementById('gallery'), detail = document.getElementById('detail');
  const WING_NAME = { A: 'Wing A · residential', B: 'Wing B · business', C: 'Wing C · shopping', D: 'Wing D · residential', E: 'Wing E · manufacture', F: 'Wing F · infrastructure' };
  let sel = null;
  const filt = document.getElementById('filter');
  // the public spaces in the centre (operator 2026-12-04: "include public, gov, police, library … all design"):
  // where each hall is in the station (builder model: genesis.ts, hall.ts), and a point to mark it in the centre view
  const HALL_WHERE = {
    hub: ['In the hub, at its middle. The Polis (the Grid\'s government) meets here.', [0, 0, 19]],
    'power-plant': ['In the power plant\'s sphere (radius 26 m) at the start of the power plant section.', [-420, 0, 26]],
    'civic-center': ['On the operations ring at 0\u00b0. It holds the Police desk and the public library of lore and law.', [325, 48, 0]],
    court: ['On the operations ring, a quarter turn round (90\u00b0).', [325, 0, 48]],
    treasury: ['On the operations ring, half a turn round (180\u00b0).', [325, -48, 0]],
    immigration: ['In the government core\'s sphere (radius 23 m) at the end of the spine, where arrivals dock.', [530, 0, 23]],
    'commons-guest': ['In the hub, one of the four Commons: Polis-owned and open to all.', [-90, 0, 19]],
    'commons-market': ['In the hub, one of the four Commons: Polis-owned and open to all.', [-40, 0, 19]],
    'commons-workshop': ['In the hub, one of the four Commons: Polis-owned and open to all.', [40, 0, 19]],
    'commons-archive': ['In the hub, one of the four Commons: the public archive and library, Polis-owned and open to all.', [90, 0, 19]],
    'base-hall': ['Round the hub: eight empty plots, each built by a Nous.', [160, 0, 19]],
  };
  function build() {
    host.innerHTML = '';
    { const hs = D.halls || [], sec = document.createElement('section'); sec.className = 'wing';
      const h = document.createElement('h3'); h.textContent = 'Centre \u00b7 public, government and police \u00b7 ' + hs.length + ' halls'; sec.appendChild(h);
      const grid = document.createElement('div'); grid.className = 'cells'; grid.style.gridTemplateColumns = 'repeat(6, minmax(0,1fr))';
      hs.forEach(d => { const b = document.createElement('button'); b.className = 'cell'; b.dataset.id = d.parcel; b.title = d.title;
        const c = document.createElement('canvas'); c.width = 360; c.height = 200; b.appendChild(c);
        const n = document.createElement('span'); n.className = 'nm'; n.textContent = d.title; b.appendChild(n);
        b.onclick = () => show(d.parcel, true); grid.appendChild(b); drawInterior(c, d); });
      sec.appendChild(grid); host.appendChild(sec); }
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
  function applyFilter() { const q = (filt.value || '').toLowerCase(); host.querySelectorAll('.cell').forEach(b => { const d = DEFS.find(x => x.parcel === b.dataset.id); if (!d) { const h = (D.halls || []).find(x => x.parcel === b.dataset.id); b.classList.toggle('dim', !!q && !(h && (h.title + ' ' + h.zoneName + ' hall centre public').toLowerCase().includes(q))); return; } const hay = (d.parcel + ' ' + d.charter.title + ' ' + ARCH[d.archetype].name + ' ' + d.zoneName + ' ' + d.shell.shellMix + ' ' + d.shell.accent).toLowerCase(); b.classList.toggle('dim', !!q && !hay.includes(q)); }); }
  filt.oninput = applyFilter;
  function row(k, v) { return '<tr><th>' + k + '</th><td>' + v + '</td></tr>'; }
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  function showHall(d, scroll) {
    const id = d.parcel, ds = designOf(d), w = HALL_WHERE[id] || ['In the centre.', [0, 0, 19]]; sel = id;
    host.querySelectorAll('.cell').forEach(b => b.classList.toggle('on', b.dataset.id === id));
    detail.innerHTML = '<div class="dhead"><div><div class="k">Centre \u00b7 hall \u00b7 ' + esc(d.zoneName) + '</div><h3>' + esc(d.title) + '</h3><p>' + esc(ds ? ds.purpose : '') + '</p><p class="muted">' + esc(w[0]) + '</p></div></div>' +
      '<figure class="wide"><canvas id="bigCentre" width="1400" height="640"></canvas><figcaption>Where it is: the station\'s centre, this hall marked (the builder model\'s sizes).</figcaption></figure>' +
      '<figure class="wide"><canvas id="bigInterior" width="1200" height="560"></canvas><figcaption>Interior view from the near end' + (ds && ds.room && ds.room.theme ? ': colour theme ' + esc(ds.room.theme) : '') + '; the numbers match the list below. Doors are pressure doors: the way in stands open at the near end, a private part is shut; a hull-camera screen, never a window (D-V3-50).</figcaption></figure><div id="objlist"></div>';
    drawCentre(document.getElementById('bigCentre'), w[1], d.title);
    const shown = drawInterior(document.getElementById('bigInterior'), d, true), nm = k => esc(String(k).replace(/_/g, ' '));
    if (ds) document.getElementById('objlist').innerHTML = '<h4>Purpose</h4><p>' + esc(ds.purpose) + '</p><p class="muted small">Who uses it: ' + esc(ds.users) + '</p><h4>What that purpose needs, and the object that meets each need</h4><table class="needs"><tr><th>#</th><th>Need</th><th>Object</th><th>Why this object</th></tr>' +
      ds.needs.map(n => '<tr><td class="n">' + (n.object === 'room' ? '\u00b7' : (shown.indexOf(n.object) + 1 || '\u00b7')) + '</td><td>' + esc(n.need) + '</td><td><b>' + (n.object === 'room' ? 'the room' : nm(n.object)) + '</b></td><td>' + esc(n.why) + '</td></tr>').join('') + '</table>' +
      '<h4>Zones</h4><ul class="objs">' + ds.zones.map(z => '<li><b>' + esc(z.name) + '</b> ' + esc(z.where) + ': ' + (z.holds || []).map(nm).join(', ') + '</li>').join('') + '</ul>' + detailHTML(d);
    if (scroll) detail.scrollIntoView({ behavior: 'smooth', block: 'start' });
    history.replaceState(null, '', '#' + id);
  }
  function show(id, scroll) {
    { const hh = (D.halls || []).find(x => x.parcel === id); if (hh) return showHall(hh, scroll); }
    const d = DEFS.find(x => x.parcel === id), a = ARCH[d.archetype], v = d.shell; sel = id;
    host.querySelectorAll('.cell').forEach(b => b.classList.toggle('on', b.dataset.id === id));
    const purpose = String(d.charter.purpose).replace(/,?\s*accent [a-z-]+/gi, '');
    detail.innerHTML = '<div class="dhead"><div><div class="k">' + esc(d.parcel) + ' · ' + esc(d.zoneName) + ' · deck ' + d.deck + ' · section ' + d.section + (d.spokeFoot ? ' · spoke foot' : '') + '</div><h3>' + esc(d.charter.title) + '</h3><p>' + esc(purpose) + '</p></div></div>' +
      '<div class="dgrid"><figure><canvas id="bigShell" width="760" height="420"></canvas><figcaption>Outer shell, in orbit: a section of wing ' + d.wing + '’s hull, seen at ' + ({ 1: 'its outer (floor-side) face', 2: 'its long side wall', 3: 'its inner face, toward the hub' })[d.deck] + '. Shell mix ' + esc(v.shellMix) + ', accent ' + esc(v.accent) + '.</figcaption></figure>' +
      '<figure><canvas id="bigPlan" width="760" height="420"></canvas><figcaption>Interior starter plan (' + esc(a.kindOfSpace) + ')</figcaption></figure></div>' +
      '<figure class="wide"><canvas id="bigInterior" width="1200" height="560"></canvas><figcaption>Interior view from the near end: ' + (designOf(d) && designOf(d).room && designOf(d).room.theme ? 'colour theme ' + esc(designOf(d).room.theme) + ', ' : '') + 'light tone ' + esc(v.lightTone) + ', accent ' + esc(v.accent) + '; the numbers match the list below. Doors are pressure doors: the way in stands open at the near end, a private part is shut; a hull-camera screen, never a window; no bed, kitchen or restroom (D-V3-50).</figcaption></figure><div id="objlist"></div>' +
      '<div class="dgrid"><table class="kv">' + row('Type', esc(a.name) + ' <span class="muted">(' + esc(d.archetype) + ')</span>') + row('Kind of space', esc(d.charter.kindOfSpace)) + row('Sign', d.charter.sign ? esc(d.charter.sign) : '<span class="muted">none in public (a home)</span>') + row('Zone kind', esc(d.zoneKind)) + row('Land', esc(d.landStatus) + (d.offer ? ' · ' + esc(d.offer) : '')) + row('Size', d.volume.length + ' × ' + d.volume.width + ' × ' + d.volume.height + ' m') + row('Develop', esc(a.develop)) + '</table>' +
      '<table class="kv">' + row('Shell mix', esc(v.shellMix)) + row('Accent', '<span class="sw" style="background:' + v.accentHex + '"></span>' + esc(v.accent)) + row('Light tone', esc(v.lightTone)) + row('Vent pattern', v.ventPattern) + row('Masts · beacon', v.antennas + ' · ' + (v.beacon ? 'yes' : 'no')) + row('Louvres', 'pitch ' + v.windowPitch + ' m, ' + v.windowSplit + ' band' + (v.windowSplit > 1 ? 's' : '')) + row('Edge light', esc(v.edgeLight)) + row('Hatch offset', v.hatchOffsetPct + '%') + row('Layout · mirror · density', v.layoutVariant + ' · ' + (v.mirrorZ ? 'z mirrored' : 'as drawn') + ' · ' + v.density) + row('Seed', 'fnv1a32 genesis:' + esc(d.parcel) + ', salt ' + d.seed.salt) + '</table></div>' +
      '<div class="dgrid"><div><h4>Interior zones</h4><ol>' + a.interiorZones.map(z => '<li>' + esc(z) + '</li>').join('') + '</ol></div><div><h4>Starter parts</h4><ul class="chips">' + a.interiorParts.map(z => '<li>' + esc(z) + '</li>').join('') + '</ul><h4>Shell modules</h4><ul class="chips">' + a.shellModules.map(z => '<li>' + esc(z) + '</li>').join('') + '</ul></div></div>';
    drawShell(document.getElementById('bigShell'), d, true); drawPlan(document.getElementById('bigPlan'), d); { const shown = drawInterior(document.getElementById('bigInterior'), d, true), ds = designOf(d), nm = k => esc(String(k).replace(/_/g, ' ')), room = '<div><h4>The room itself</h4><ul class="objs">' + STRUCTURE.map(s => '<li><b>' + esc(s[0]) + '</b> ' + esc(s[1]) + '</li>').join('') + '</ul></div>';
      if (ds) document.getElementById('objlist').innerHTML = '<h4>Purpose</h4><p>' + esc(ds.purpose) + '</p><p class="muted small">Who uses it: ' + esc(ds.users) + '</p><h4>What that purpose needs, and the object that meets each need</h4><table class="needs"><tr><th>#</th><th>Need</th><th>Object</th><th>Why this object</th></tr>' +
        ds.needs.map(n => '<tr><td class="n">' + (n.object === 'room' ? '·' : (shown.indexOf(n.object) + 1 || '·')) + '</td><td>' + esc(n.need) + '</td><td><b>' + (n.object === 'room' ? 'the room' : nm(n.object)) + '</b></td><td>' + esc(n.why) + '</td></tr>').join('') + '</table>' +
        '<div class="dgrid"><div><h4>Zones</h4><ul class="objs">' + ds.zones.map(z => '<li><b>' + esc(z.name) + '</b> ' + esc(z.where) + ': ' + (z.holds || []).map(nm).join(', ') + '</li>').join('') + '</ul></div>' + room + '</div>' + detailHTML(d);
      else { const all = [...new Set(parseParts(a.interiorParts, d.zoneKind === 'home').map(q => q.k))], rest = all.filter(k => !shown.includes(k)), why = k => esc(FUNC[k] || 'no purpose written; not drawn');
        document.getElementById('objlist').innerHTML = '<div class="dgrid"><div><h4>Every object in this room, and what it is for</h4><ol class="objs">' + shown.map(k => '<li><b>' + nm(k) + '</b> ' + why(k) + '</li>').join('') + '</ol>' + (rest.length ? '<p class="muted small">Also in this type\'s parts list, not placed in this view: ' + rest.map(k => '<b>' + nm(k) + '</b> (' + why(k) + ')').join('; ') + '</p>' : '') + '</div>' + room + '</div>'; } }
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
      b.appendChild(t); { const ds = designOf(d), em = document.createElement('em'); em.textContent = ds ? ds.purpose.split(/(?<=[.:;])\s/)[0] : (d.hall ? '' : ARCH[d.archetype].kindOfSpace); b.appendChild(em); }
      b.onclick = () => show(d.parcel, true);
      host2.appendChild(b); drawInterior(c, d);
    });
  }
  buildTypes();
  build();

  // ---------- the station's centre, demo (operator 2026-12-04: "first part exterior design choose from second and third") ----------
  // Spine sections from the builder model (genesis.ts, hall.ts): radiators -600..-420, power plant -420..-250 (sphere r 26),
  // hub -250..250 (r 19; the Polis chamber inside; wings join at x = +-230), operations ring 250..400 (torus R 48, tube 9;
  // Civic Center 0 deg, Court 90 deg, Treasury 180 deg), government core 400..600 (Immigration sphere r 23 at x = 530).
  function drawCentre(cv, mark, markName) {
    const ctx = cv.getContext('2d'), Wc = cv.width, Hc = cv.height, faces = [], labels = [];
    const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], nrm = a => { const l = Math.hypot(...a) || 1; return a.map(v => v / l); };
    const C = [800, -300, 170], T = [360, 0, 0], fw = nrm(sub(T, C)), rt = nrm(cross(fw, [0, 0, 1])), up = cross(rt, fw), f = Wc * 0.78;
    const proj = p => { const q = sub(p, C), z = dot(q, fw); return [Wc / 2 + f * dot(q, rt) / z, Hc / 2 - f * dot(q, up) / z, z]; };
    const LGT = nrm([0.35, 0.45, 0.82]);
    function face(pts, col, hint, opt) {
      let n = nrm(cross(sub(pts[1], pts[0]), sub(pts[pts.length - 1], pts[0]))); const cen = pts.reduce((a, p) => [a[0] + p[0] / pts.length, a[1] + p[1] / pts.length, a[2] + p[2] / pts.length], [0, 0, 0]);
      if (dot(n, sub(cen, hint)) < 0) n = n.map(v => -v);
      if (dot(n, sub(C, cen)) <= 0) return;
      faces.push({ pts, col, n, depth: dot(sub(cen, C), fw), glow: opt && opt.glow });
    }
    const rot = (x, rho, t, th) => [x, rho * Math.cos(th) - t * Math.sin(th), rho * Math.sin(th) + t * Math.cos(th)];
    function cyl(x0, x1, r, n, colFn, yc = 0, zc = 0) {      // a cylinder along x
      const P = (x, a) => [x, yc + r * Math.cos(a), zc + r * Math.sin(a)];
      for (let i = 0; i < n; i++) { const a0 = i / n * Math.PI * 2, a1 = (i + 1) / n * Math.PI * 2, c = typeof colFn === 'function' ? colFn(i, a0) : colFn; face([P(x0, a0), P(x1, a0), P(x1, a1), P(x0, a1)], c, [(x0 + x1) / 2, yc, zc]); }
      const cap = (x, hx) => { const pts = []; for (let i = 0; i < n; i++) pts.push(P(x, i / n * Math.PI * 2)); face(pts, typeof colFn === 'function' ? colFn(-1, 0) : colFn, [hx, yc, zc]); };
      cap(x0, x0 + 1); cap(x1, x1 - 1);
    }
    function torus(xc, R, r, nu, nv, colFn) {
      const P = (u, v) => [xc + r * Math.sin(v), (R + r * Math.cos(v)) * Math.cos(u), (R + r * Math.cos(v)) * Math.sin(u)];
      for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) { const u0 = i / nu * Math.PI * 2, u1 = (i + 1) / nu * Math.PI * 2, v0 = j / nv * Math.PI * 2, v1 = (j + 1) / nv * Math.PI * 2;
        const c = colFn(i, j, (u0 + u1) / 2, (v0 + v1) / 2); face([P(u0, v0), P(u1, v0), P(u1, v1), P(u0, v1)], c.col || c, [xc, R * Math.cos((u0 + u1) / 2), R * Math.sin((u0 + u1) / 2)], { glow: c.glow }); }
    }
    function sphere(xc, r, nu, nv, colFn) {
      const P = (u, v) => [xc + r * Math.cos(v), r * Math.sin(v) * Math.cos(u), r * Math.sin(v) * Math.sin(u)];
      for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) { const u0 = i / nu * Math.PI * 2, u1 = (i + 1) / nu * Math.PI * 2, v0 = j / nv * Math.PI, v1 = (j + 1) / nv * Math.PI; face([P(u0, v0), P(u1, v0), P(u1, v1), P(u0, v1)], colFn(i, j), [xc, 0, 0]); }
    }
    function box(x0, x1, r0, r1, t0, t1, th, col, opt) {    // a block standing out from the spine at angle th
      const v = [[x0, r0, t0], [x1, r0, t0], [x1, r1, t0], [x0, r1, t0], [x0, r0, t1], [x1, r0, t1], [x1, r1, t1], [x0, r1, t1]].map(p => rot(p[0], p[1], p[2], th)), h = rot((x0 + x1) / 2, (r0 + r1) / 2, (t0 + t1) / 2, th);
      [[0, 1, 2, 3], [4, 5, 6, 7], [0, 1, 5, 4], [3, 2, 6, 7], [0, 3, 7, 4], [1, 2, 6, 5]].forEach(q => face(q.map(k => v[k]), col, h, opt));
    }
    // ---- radiators (-600..-420): the spine's tail with four radiator fins
    cyl(-600, -420, 9, 16, '#9ea4ab');
    for (let k = 0; k < 4; k++) box(-590, -430, 9, 70, -0.8, 0.8, Math.PI / 4 + k * Math.PI / 2, '#d9dcdf');
    // ---- power plant (-420..-250): its sphere, the section, and solar array racks on four struts (3rd image)
    cyl(-420, -250, 16, 20, (i) => i % 5 === 0 ? '#4a5058' : '#c9ccd0');
    sphere(-420, 26, 20, 12, (i, j) => (i + j) % 7 === 0 ? '#4a5058' : '#d6d9dc');
    for (let k = 0; k < 4; k++) { const th = k * Math.PI / 2 + Math.PI / 4; box(-380, -376, 16, 64, -1, 1, th, '#8d9298'); for (let m = 0; m < 3; m++) box(-410 + m * 46, -370 + m * 46, 66, 67, -18, 18, th, '#1f3354', { glow: false }); }
    // ---- hub (-250..250): the central cylinder (the Polis chamber inside), docking collars, service block clusters (3rd image), wing joins
    cyl(-250, 250, 19, 28, (i) => i % 7 === 0 ? '#3d434b' : i % 2 ? '#e4e5e6' : '#d3d5d8');
    for (const xc of [-238, -150, 0, 150, 238]) cyl(xc - 5, xc + 5, 23, 28, '#3d434b');
    for (let k = 0; k < 6; k++) { const th = k * Math.PI / 3 + Math.PI / 6; for (let m = 0; m < 3; m++) box(-120 + m * 40, -92 + m * 40, 19, 27 + 4 * (m % 2), -6, 6, th, '#4a5058'); }
    for (let k = 0; k < 6; k++) { const th = k * Math.PI / 3, xw = k % 2 === 0 ? -230 : 230; box(xw - 12, xw - 6, 19, 110, -3, 3, th, '#9aa1ab'); box(xw + 6, xw + 12, 19, 110, -3, 3, th, '#9aa1ab'); box(xw - 16, xw + 16, 110, 116, -22, 22, th, '#596069'); }
    // ---- operations ring (250..400): a thick armoured torus with panel bands and lit strips; three marked hall sections (3rd image)
    const ring = (i, j, u, v) => { const deg = (u * 180 / Math.PI + 360) % 360, hall = [0, 90, 180].find(a => Math.min(Math.abs(deg - a), 360 - Math.abs(deg - a)) < 14);
      if (hall !== undefined) return j === 0 ? { col: '#6fd8ff', glow: true } : (j % 2 ? '#e8e6e1' : '#dcdad4');
      if (j === 0 && i % 3 === 0) return { col: '#ff9a4a', glow: true };
      return i % 2 ? '#3b4149' : (j % 4 === 1 ? '#555c66' : '#454b54'); };
    torus(325, 48, 11, 96, 14, ring);
    for (const th of [Math.PI / 4, 3 * Math.PI / 4, 5 * Math.PI / 4, 7 * Math.PI / 4]) box(319, 331, 16, 38, -3, 3, th, '#596069');
    cyl(250, 400, 16, 20, (i) => i % 4 === 0 ? '#3d434b' : '#cfd2d5');
    // ---- government core (400..600): a layered disc of stepped decks round the Immigration sphere, docking arms (2nd image)
    cyl(400, 600, 14, 20, '#cfd2d5');
    [[470, 482, 78, '#cfc9bf'], [482, 494, 64, '#dcd6cc'], [494, 506, 50, '#e6e1d8'], [506, 516, 38, '#efebe4']].forEach(([a, b, r, c]) => cyl(a, b, r, 36, (i) => i % 6 === 0 ? '#b08a5a' : c));
    sphere(530, 23, 22, 12, (i, j) => j > 8 ? '#e9e6e0' : (i % 4 === 0 ? '#b08a5a' : '#f1eee8'));
    for (let k = 0; k < 4; k++) { const th = k * Math.PI / 2 + Math.PI / 4; box(474, 486, 78, 128, -5, 5, th, '#8d9298'); box(470, 490, 128, 136, -9, 9, th, '#3d434b'); }
    for (let k = 0; k < 12; k++) box(469, 471, 74, 80, -2, 2, k * Math.PI / 6, '#ff9a4a', { glow: true });
    // ---- paint far to near
    faces.sort((a, b) => b.depth - a.depth);
    const sky = ctx.createRadialGradient(Wc * 0.6, Hc * 0.3, 0, Wc * 0.6, Hc * 0.3, Wc); sky.addColorStop(0, '#0f1420'); sky.addColorStop(1, '#03050a'); ctx.fillStyle = sky; ctx.fillRect(0, 0, Wc, Hc);
    for (let i = 0; i < 220; i++) { const x = (fnv('cs' + i) % 10000) / 10000 * Wc, y = (fnv('cy' + i) % 10000) / 10000 * Hc; ctx.fillStyle = 'rgba(220,230,255,' + (0.2 + (fnv('cb' + i) % 100) / 160) + ')'; ctx.fillRect(x, y, 1, 1); }
    for (const fc of faces) {
      const q = fc.pts.map(proj); if (q.some(p => p[2] <= 1)) continue;
      const k = fc.glow ? 1 : 0.34 + 0.72 * Math.max(0, dot(fc.n, LGT)) + 0.12 * Math.max(0, -dot(fc.n, fw));
      ctx.beginPath(); q.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.closePath();
      ctx.fillStyle = fc.glow ? fc.col : shade(fc.col, Math.min(1.25, k)); ctx.fill(); ctx.strokeStyle = fc.glow ? fc.col : 'rgba(0,0,0,.18)'; ctx.lineWidth = 0.6; ctx.stroke();
    }
    // ---- labels
    const lab = (p, text, sub2) => { const q = proj(p); ctx.save(); ctx.fillStyle = 'rgba(236,234,228,.95)'; ctx.beginPath(); ctx.arc(q[0], q[1], 3, 0, 7); ctx.fill(); ctx.font = '600 ' + Math.round(Wc / 75) + 'px ui-sans-serif,system-ui,sans-serif'; ctx.fillText(text, q[0] + 8, q[1] - 4); if (sub2) { ctx.font = Math.round(Wc / 105) + 'px ui-sans-serif,system-ui,sans-serif'; ctx.fillStyle = 'rgba(200,205,212,.9)'; ctx.fillText(sub2, q[0] + 8, q[1] + Wc / 80); } ctx.restore(); };
    lab([-420, 0, 30], 'power plant', 'Power Hall in the sphere; solar racks');
    lab([0, 0, 34], 'hub', 'Polis chamber and the four Commons');
    lab([325, 58, 6], 'Civic Center (0°, far side)'); lab([325, 0, 62], 'Court (90°)'); lab([325, -58, -6], 'Treasury (180°)');
    lab([520, 0, 90], 'government core', 'Immigration Center; arrivals dock at the arms');
    if (mark) { const q = proj(mark); ctx.save(); ctx.strokeStyle = '#C96442'; ctx.lineWidth = 4; ctx.shadowColor = '#C96442'; ctx.shadowBlur = 16;
      for (const r of [14, 26]) { ctx.beginPath(); ctx.arc(q[0], q[1], r * Wc / 1400, 0, 7); ctx.stroke(); }
      ctx.shadowBlur = 0; ctx.fillStyle = '#C96442'; ctx.fillRect(q[0] + 30 * Wc / 1400, q[1] - 34 * Wc / 1400, ctx.measureText(markName || '').width * 1.9 + 24, 34 * Wc / 1400);
      ctx.fillStyle = '#fff'; ctx.font = '700 ' + Math.round(Wc / 60) + 'px ui-sans-serif,system-ui,sans-serif'; ctx.fillText(markName || '', q[0] + 40 * Wc / 1400, q[1] - 10 * Wc / 1400); ctx.restore(); }
  }
  { const cc = document.getElementById('centreView'); if (cc) drawCentre(cc); }
  show((location.hash || '').slice(1) && (DEFS.some(d => d.parcel === location.hash.slice(1)) || (D.halls || []).some(h => h.parcel === location.hash.slice(1))) ? location.hash.slice(1) : 'E-06-d2', false);
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => sel && show(sel, false));
})();

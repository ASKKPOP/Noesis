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
  function drawShell(cv, d, big) {
    const ctx = cv.getContext('2d'), Wc = cv.width, Hc = cv.height, v = d.shell, L = d.volume.length, W = 40, acc = v.accentHex;
    ctx.clearRect(0, 0, Wc, Hc);
    const g = ctx.createLinearGradient(0, 0, 0, Hc); g.addColorStop(0, '#0b0e14'); g.addColorStop(1, '#141922'); ctx.fillStyle = g; ctx.fillRect(0, 0, Wc, Hc);
    const s = Math.min(Wc / ((L + W) * 0.866 + 4), Hc / ((L + W) * 0.5 + 24)) * 0.97;
    const P = cam(ctx, s, Wc / 2 - (L - W) * 0.866 * s / 2, Hc / 2 - (L + W) * 0.25 * s + 10 * s);
    // the hull deck plate of this parcel, with plate seams at the window pitch rhythm
    block(ctx, P, { x0: 0, x1: L, y0: 0, y1: W, z0: -1.2, z1: 0 }, PAL.deep, 0);
    const pitch = [3, 4, 5][v.ventPattern % 3];
    for (let xx = pitch; xx < L; xx += pitch) line(ctx, P, [xx, 0, 0], [xx, W, 0], 'rgba(255,255,255,.07)', 0.6);
    for (let yy = 8; yy < W; yy += 8) line(ctx, P, [0, yy, 0], [L, yy, 0], 'rgba(255,255,255,.05)', 0.6);
    // hazard trim (E heavy, F medium), on the near edge
    if (d.wing === 'E' || d.wing === 'F') for (let xx = 0; xx < L; xx += 1.2) poly(ctx, P, [[xx, W, -0.2], [Math.min(L, xx + 0.6), W, -0.2], [Math.min(L, xx + 0.6), W, -0.9], [xx, W, -0.9]], (Math.round(xx / 1.2) % 2) ? PAL.white : PAL.black);
    // edge light by deck: d1 continuous, d2 dashed, d3 double
    const edge = (yy, z) => { if (v.edgeLight === 'dashed') for (let xx = 0; xx < L; xx += 3) line(ctx, P, [xx, yy, z], [Math.min(L, xx + 1.8), yy, z], PAL.edge, big ? 1.6 : 1); else line(ctx, P, [0, yy, z], [L, yy, z], PAL.edge, big ? 1.6 : 1); };
    edge(W, 0.02); if (v.edgeLight === 'double') edge(W - 0.8, 0.02);
    line(ctx, P, [L, 0, 0.02], [L, W, 0.02], PAL.edge, big ? 1.2 : 0.8);
    // truss cage (d1 only): a lattice frame over the deck
    const parts = shellParts(d);
    if (v.shellMix === 'truss-cage') { const zc = 10; for (let xx = 0; xx <= L; xx += 8) { line(ctx, P, [xx, 1, 0], [xx, 1, zc], PAL.frame, 1); line(ctx, P, [xx, W - 1, 0], [xx, W - 1, zc], PAL.frame, 1); line(ctx, P, [xx, 1, zc], [xx, W - 1, zc], PAL.frame, 0.8); if (xx + 8 <= L) { line(ctx, P, [xx, 1, 0], [xx + 8, 1, zc], 'rgba(154,161,171,.6)', 0.6); line(ctx, P, [xx, 1, zc], [xx + 8, 1, zc], PAL.frame, 0.8); line(ctx, P, [xx, W - 1, zc], [xx + 8, W - 1, zc], PAL.frame, 0.8); } } }
    // cable bundle along the far side band: 2-4 white pipes with dark clamps every 3 m (ref 1)
    const nb = 2 + (v.ventPattern % 3);
    for (let k = 0; k < nb; k++) line(ctx, P, [0.5, 1.2 + k * 0.7, 0.35], [L - 0.5, 1.2 + k * 0.7, 0.35], PAL.white, big ? 2 : 1.1);
    for (let xx = 2; xx < L; xx += 3) line(ctx, P, [xx, 0.9, 0.5], [xx, 1.2 + nb * 0.7, 0.5], PAL.mach, big ? 2.4 : 1.4);
    // hatch at its seeded offset on the near side band, with hazard rim
    const hx = L * v.hatchOffsetPct / 100; poly(ctx, P, [[hx - 1.6, W - 3.6, 0.05], [hx + 1.6, W - 3.6, 0.05], [hx + 1.6, W - 0.4, 0.05], [hx - 1.6, W - 0.4, 0.05]], PAL.mach, acc);
    // blocks, far to near
    parts.sort((a, b) => (a.x0 + a.y0) - (b.x0 + b.y0)).forEach(b => {
      const tone = b.i % 2 && v.shellMix === 'plate-octa' ? PAL.deep : (d.wing === 'D' || v.shellMix === 'box-inset' ? PAL.light : PAL.mid);
      const chamf = v.shellMix === 'plate-octa' ? 2.2 : v.shellMix === 'box-inset' ? 0.9 : 0.4;
      block(ctx, P, b, tone, chamf, (bb, c) => faceDetail(ctx, P, d, bb, c, big));
      roofPlant(ctx, P, d, b, chamf, big);
    });
    // masts with red tips, beacon
    for (let k = 0; k < v.antennas; k++) { const ax = L * (0.2 + 0.6 * rnd(d, 'ax' + k)), ay = 3 + 4 * k, h = 6 + 8 * rnd(d, 'ah' + k); line(ctx, P, [ax, ay, 0], [ax, ay, h], '#d7dadd', big ? 1.6 : 1); [0.55, 0.8].forEach(f => line(ctx, P, [ax - 1, ay, h * f], [ax + 1, ay, h * f], '#d7dadd', 0.8)); const t = P(ax, ay, h); ctx.fillStyle = PAL.red; ctx.beginPath(); ctx.arc(t[0], t[1], big ? 2.6 : 1.6, 0, 7); ctx.fill(); }
    if (v.beacon) { const t = P(L - 3, 3, 3); const rg = ctx.createRadialGradient(t[0], t[1], 0, t[0], t[1], big ? 14 : 8); rg.addColorStop(0, acc); rg.addColorStop(1, 'rgba(0,0,0,0)'); ctx.fillStyle = rg; ctx.beginPath(); ctx.arc(t[0], t[1], big ? 14 : 8, 0, 7); ctx.fill(); }
    // address plate on the near edge (ref 4: painted bay code)
    const pl = P(L * 0.08, W, -0.6); ctx.save(); ctx.fillStyle = PAL.deep; ctx.fillRect(pl[0] - 2, pl[1] - (big ? 11 : 7), big ? 70 : 42, big ? 14 : 9); ctx.fillStyle = PAL.white; ctx.font = (big ? 11 : 7) + 'px ui-monospace,monospace'; ctx.fillText(d.parcel, pl[0] + 1, pl[1] + (big ? 0 : -1)); ctx.fillStyle = acc; ctx.fillRect(pl[0] - 2, pl[1] - (big ? 11 : 7), 3, 3); ctx.restore();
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
  // per-face detail: panel lines, accent trim band, windows at the definition's pitch, hex vents lit cyan, status pips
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
    // windows on the +y face: rows per 3.5 m floor, pitch from the definition, split into 1-3 panes
    const tone = TONE[v.lightTone] || '#ffd9a0', lit = d.zoneKind === 'home' ? 0.45 : 0.7;
    for (let zz = z0 + 1.2; zz < z1 - c - 1.6; zz += 3.5) for (let xx = x0 + 0.8; xx < x1 - 1; xx += v.windowPitch) {
      const on = rnd(d, 'win' + Math.round(xx * 10) + ':' + Math.round(zz)) < lit, pw = (v.windowPitch * 0.62) / v.windowSplit;
      for (let k = 0; k < v.windowSplit; k++) poly(ctx, P, [[xx + k * pw * 1.15, y1 + 0.01, zz], [xx + k * pw * 1.15 + pw, y1 + 0.01, zz], [xx + k * pw * 1.15 + pw, y1 + 0.01, zz + 1.1], [xx + k * pw * 1.15, y1 + 0.01, zz + 1.1]], on ? tone : '#1b2633');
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
      '<div class="dgrid"><figure><canvas id="bigShell" width="760" height="420"></canvas><figcaption>Outer shell, drawn from the definition (shell mix ' + esc(v.shellMix) + ', accent ' + esc(v.accent) + ')</figcaption></figure>' +
      '<figure><canvas id="bigPlan" width="760" height="420"></canvas><figcaption>Interior starter plan (' + esc(a.kindOfSpace) + ')</figcaption></figure></div>' +
      '<div class="dgrid"><table class="kv">' + row('Type', esc(a.name) + ' <span class="muted">(' + esc(d.archetype) + ')</span>') + row('Kind of space', esc(d.charter.kindOfSpace)) + row('Sign', d.charter.sign ? esc(d.charter.sign) : '<span class="muted">none in public (a home)</span>') + row('Zone kind', esc(d.zoneKind)) + row('Land', esc(d.landStatus) + (d.offer ? ' · ' + esc(d.offer) : '')) + row('Size', d.volume.length + ' × ' + d.volume.width + ' × ' + d.volume.height + ' m') + row('Develop', esc(a.develop)) + '</table>' +
      '<table class="kv">' + row('Shell mix', esc(v.shellMix)) + row('Accent', '<span class="sw" style="background:' + v.accentHex + '"></span>' + esc(v.accent)) + row('Light tone', esc(v.lightTone)) + row('Vent pattern', v.ventPattern) + row('Masts · beacon', v.antennas + ' · ' + (v.beacon ? 'yes' : 'no')) + row('Windows', 'pitch ' + v.windowPitch + ' m, ' + v.windowSplit + ' pane' + (v.windowSplit > 1 ? 's' : '')) + row('Edge light', esc(v.edgeLight)) + row('Hatch offset', v.hatchOffsetPct + '%') + row('Layout · mirror · density', v.layoutVariant + ' · ' + (v.mirrorZ ? 'z mirrored' : 'as drawn') + ' · ' + v.density) + row('Seed', 'fnv1a32 genesis:' + esc(d.parcel) + ', salt ' + d.seed.salt) + '</table></div>' +
      '<div class="dgrid"><div><h4>Interior zones</h4><ol>' + a.interiorZones.map(z => '<li>' + esc(z) + '</li>').join('') + '</ol></div><div><h4>Starter parts</h4><ul class="chips">' + a.interiorParts.map(z => '<li>' + esc(z) + '</li>').join('') + '</ul><h4>Shell modules</h4><ul class="chips">' + a.shellModules.map(z => '<li>' + esc(z) + '</li>').join('') + '</ul></div></div>';
    drawShell(document.getElementById('bigShell'), d, true); drawPlan(document.getElementById('bigPlan'), d);
    if (scroll) detail.scrollIntoView({ behavior: 'smooth', block: 'start' });
    history.replaceState(null, '', '#' + id);
  }
  build();
  show((location.hash || '').slice(1) && DEFS.some(d => d.parcel === location.hash.slice(1)) ? location.hash.slice(1) : 'E-06-d2', false);
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => sel && show(sel, false));
})();

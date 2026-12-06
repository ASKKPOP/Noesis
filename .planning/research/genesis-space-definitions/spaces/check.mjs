// Checks one space design file (spaces/<id>.js) without a browser: the rule is "purpose -> needs -> design".
//   node spaces/check.mjs <id> [<id> ...]      (id = the file's base name, e.g. biz.counsel_ledger or hall.court)
// It loads the file, runs draw(K) against a recording kit at the smallest and the largest room, and fails when
//   - a field is missing or malformed, or a banned word is used (D-V3-50; Genesis is cyberspace for AI),
//   - a part is drawn whose kind is not the `object` of one of the space's needs (nothing without a reason),
//   - a need's object is never drawn,
//   - a part is outside the room, or stands in the clear zone inside the hatch,
//   - the room is nearly empty or overfull.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOM = {
  depth: ['short', 'medium', 'long'], width: ['narrow', 'medium', 'wide'], ceiling: ['vault', 'octa', 'barrel', 'coffer'],
  light: ['ring', 'troughs', 'grid'], floor: ['rings', 'lanes', 'tiles'], floorTone: ['cream', 'walnut', 'terracotta'],
  palette: ['ivory', 'honey', 'sand', 'walnut', 'lilac', 'royal', 'coral', 'rose', 'azure', 'foundry', 'deepblue', 'indigo'],
  eye: [1.15, 1.5, 2.6], lens: [0.34, 0.4, 0.47], frame: ['pads', 'round', 'octa'],
};
// optional: one of the 9 colour themes from the operator's references (2026-12-04)
const THEMES = ['pewter', 'glacier', 'nostromo', 'lab', 'deco', 'cupola', 'amber', 'terracotta', 'champagne'];
// operator 2026-12-06 reverses the 2026-12-04 no-door rule: "need door ... so build door". A room's door is the part kind
// `door` (the builder requires one in every zone); the border post's `entry_gate` is a part too. Other gate, portal, hatch
// or airlock kinds are still refused.
const DOORISH = /(gate|portal|hatch|airlock)/i, DOOR_OK = new Set(['entry_gate']);
// The builder's closed part catalog (packages/model/src/catalog.ts, 2026-12-06) plus the 7 kinds its PR adds on the
// operator's ok (2026-12-06). A design may draw only these kinds, so the builder can build it.
const BUILDER_KINDS = new Set(['corridor_panel','wall_rib','window','door','seat','light_ring','light','display_sheet','round_wall','compute_column','column_platform','console_table','reception_desk','work_desk','meeting_table','partition','counter','shelf','kiosk','fabricator','workbench','storage_rack','robot_arm','server_rack','battery_bank','life_support_unit','pipe_run','assembly_seat','speaker_dais','vote_display','records_archive','power_core','turbine_generator','switchgear','control_console','library_stack','service_desk','police_desk','info_wall','search_terminal','passport_booth','entry_gate', 'floor_marking', 'guard_rail', 'cargo_crate', 'gantry_crane', 'fan_housing', 'conveyor', 'truss_column']);
const BANNED = /\b(gates?|windows?|kitchen|bed|beds|bedroom|sofa|couch|rug|curtain|toilet|bathroom|restroom|shower|coffee|tea|cafe|café|food|snack|restaurant|garden|flowers?|plants?|toys?|shoes|lobby|lounge|house|apartment|roof|chimney|street|yellow|green|human body)\b/i;
const DEPTH = { short: 12, medium: 15, long: 19 }, WIDTH = { narrow: 4.6, medium: 5.6, wide: 6.6 }, H = 4.5;

function load(id) {
  const win = {}; const ctx = vm.createContext({ window: win, SPACE: (k, def) => { win[k] = def; }, Math, console });
  vm.runInContext(readFileSync(join(HERE, id + '.js'), 'utf8'), ctx, { filename: id + '.js' });
  return win;
}

function run(def, big, problems) {
  const hw = WIDTH[def.room.width] + (big ? 0.4 : 0), Dp = DEPTH[def.room.depth] + (big ? 1 : 0), yv = H - 1.3;
  const calls = [], num = (...v) => v.every(x => typeof x === 'number' && Number.isFinite(x));
  const rec = (fn, kind, pts, extra) => {
    if (typeof kind !== 'string' || !/^[a-z][a-z0-9_]*$/.test(kind)) { problems.add(`${fn}: the first argument must be a part kind in snake_case (got ${JSON.stringify(kind)})`); return; }
    for (const p of pts) {
      if (!num(...p)) { problems.add(`${fn}(${kind}): a coordinate is not a finite number`); return; }
      const [x, y, z] = p;
      if (Math.abs(x) > hw + 0.05) problems.add(`${fn}(${kind}): x ${x.toFixed(2)} is outside the room (half width ${hw}; use K.hw)`);
      if (z < -0.01 || z > Dp + 0.01) problems.add(`${fn}(${kind}): z ${z.toFixed(2)} is outside the room (depth ${Dp}; use K.Dp)`);
      if (y < -0.01 || y > H + 0.01) problems.add(`${fn}(${kind}): y ${y.toFixed(2)} is outside 0..${H}`);
    }
    const zmin = Math.min(...pts.map(p => p[2])), xmin = Math.min(...pts.map(p => Math.abs(p[0])));
    if (!extra?.flat && zmin < 0.6 && xmin < 1.2 && pts.every(p => p[1] < 2.6)) problems.add(`${fn}(${kind}): stands in the clear zone inside the hatch (keep |x| >= 1.2 for z < 0.6)`);
    calls.push({ fn, kind });
  };
  const K = {
    hw, Dp, H, yv, fz: Dp * (def.room.centre === undefined ? 0.5 : def.room.centre), acc: '#5fd4e6', tone: '#f1f4ff', rnd: k => (big ? 0.83 : 0.21),
    box: (k, x0, x1, y0, y1, z0, z1) => rec('box', k, [[x0, y0, z0], [x1, y1, z1]]),
    desk: (k, x, z, w = 1.6) => rec('desk', k, [[x - w / 2, 0, z], [x + w / 2, 1.3, z + 0.75]]),
    counter: (k, x, z, w = 2, opt = {}) => { rec('counter', k, [[x - w / 2, 0, z], [x + w / 2, 1.05, z + 0.75]]); if (opt.label !== undefined && String(opt.label).length > 14) problems.add(`counter label "${opt.label}" is longer than 14 characters`); if (opt.label !== undefined && BANNED.test(String(opt.label))) problems.add(`counter label "${opt.label}" uses a banned word`); },
    table: (k, x, z, w = 2, dep = 1.2) => rec('table', k, [[x - w / 2, 0, z], [x + w / 2, 0.8, z + dep]]),
    roundTable: (k, x, z, rad = 1.75, opt = {}) => { const rr = rad + (opt.bench ? 1.3 : 0); rec('roundTable', k, [[x - rr, 0, z - rr], [x + rr, 1.1, z + rr]]); if (opt.bench) calls.push({ fn: 'roundTable.bench', kind: opt.benchKind || 'seat' }); },
    seat: (k, x, z) => rec('seat', k, [[x - 0.3, 0, z - 0.3], [x + 0.3, 0.85, z + 0.3]]),
    column: (k, x, z) => rec('column', k, [[x - 1.6, 0, z - 1.6], [x + 1.6, 3.6, z + 1.6]]),
    rack: (k, x0, x1, z, h = 2.2, opt = {}) => rec('rack', k, [[x0, 0, z], [x1, h, z + (opt.depth || 0.9)]]),
    wallUnit: (k, side, z, len = 1.3) => rec('wallUnit', k, [[(side < 0 ? -1 : 1) * (hw - 1.5), 0, z], [(side < 0 ? -1 : 1) * (hw - 0.6), 2.2, z + len]]),
    tank: (k, x, z, rad = 1, h = 3) => rec('tank', k, [[x - rad, 0, z - rad], [x + rad, h, z + rad]]),
    cyl: (k, x, z, rad, y0, y1) => rec('cyl', k, [[x - rad, y0, z - rad], [x + rad, y1, z + rad]]),
    glass: (k, x0, z0, x1, z1, h = 2.5, y0 = 0) => rec('glass', k, [[x0, y0, z0], [x1, y0 + h, z1]]),
    wall: (k, x0, x1, z, h = 2.6, y0 = 0) => rec('wall', k, [[x0, y0, z], [x1, y0 + h, z]]),
    screen: (k, x0, x1, y0, y1, z) => rec('screen', k, [[x0, y0, z], [x1, y1, z]]),
    sideScreen: (k, side, z0, z1, y0 = 0.8, y1 = 3) => rec('sideScreen', k, [[(side < 0 ? -1 : 1) * (hw - 0.12), y0, z0], [(side < 0 ? -1 : 1) * (hw - 0.12), y1, z1]]),
    backScreen: (k, x0, x1, y0 = 0.8, y1 = 3.2) => rec('backScreen', k, [[x0, y0, Dp - 0.12], [x1, y1, Dp - 0.12]]),
    sign: (text, x, y, z) => { if (!num(x, y, z)) problems.add('sign: a coordinate is not a finite number'); if (String(text).length > 14) problems.add(`sign "${text}" is longer than 14 characters`); if (BANNED.test(String(text))) problems.add(`sign "${text}" uses a banned word`); },
    rail: (k, x0, z0, x1, z1) => rec('rail', k, [[x0, 0, z0], [x1, 1.05, z1]]),
    conveyor: (k, x0, x1, z0, z1) => rec('conveyor', k, [[x0, 0, z0], [x1, 0.7, z1]]),
    arm: (k, x, z) => rec('arm', k, [[x - 1.2, 0, z], [x + 1.2, 2, z]]),
    door: (k, x, z, w = 1.8, h = 2.6, opt = {}) => rec('door', k, opt.at !== undefined ? [[opt.at, 0, z], [opt.at, h + 0.28, z + w]] : opt.side ? [[(opt.side < 0 ? -1 : 1) * (hw - 0.06), 0, z], [(opt.side < 0 ? -1 : 1) * (hw - 0.06), h + 0.28, z + w]] : [[x - w / 2, 0, z], [x + w / 2, h + 0.28, z]], { flat: true }),
    arch: (k, z, half = 2, h = 3) => rec('arch', k, [[-half - 0.15, 0, z], [half + 0.15, h + 0.3, z]], { flat: true }),
    pipe: (k, p0, p1) => rec('pipe', k, [p0, p1], { flat: true }),
    mark: (k, pts) => rec('mark', k, pts.map(q => [q[0], 0, q[1]]), { flat: true }),
    platform: (k, x0, x1, z0, z1, h = 0.25) => rec('platform', k, [[x0, 0, z0], [x1, h, z1]]),
    floorRing: (k, x, z, rad = 1.5) => rec('floorRing', k, [[x - rad, 0, z - rad], [x + rad, 0, z + rad]], { flat: true }),
  };
  try { def.draw(K); } catch (e) { problems.add('draw(K) threw: ' + (e && e.message)); }
  return calls;
}

let failed = 0;
for (const id of process.argv.slice(2)) {
  const problems = new Set(); let def;
  try { def = load(id)[id]; } catch (e) { console.log(`FAIL ${id}: the file does not load: ${e.message}`); failed++; continue; }
  if (!def) { console.log(`FAIL ${id}: the file must call SPACE('${id}', { ... })`); failed++; continue; }
  const words = s => String(s || '').trim().split(/\s+/).filter(Boolean).length;
  for (const f of ['name', 'purpose', 'users']) if (typeof def[f] !== 'string' || !def[f].trim()) problems.add(`"${f}" is missing`);
  if (words(def.purpose) < 12 || words(def.purpose) > 60) problems.add(`"purpose" must be 12 to 60 words (it has ${words(def.purpose)})`);
  if (!Array.isArray(def.needs) || def.needs.length < 4 || def.needs.length > 13) problems.add('"needs" must list 4 to 13 needs (12 plus the door need, operator 2026-12-06)');
  if (!Array.isArray(def.zones) || def.zones.length < 2) problems.add('"zones" must list at least 2 zones');
  if (typeof def.draw !== 'function') problems.add('"draw" must be a function');
  if (!def.room || typeof def.room !== 'object') problems.add('"room" is missing');
  else for (const [k, allowed] of Object.entries(ROOM)) if (!allowed.includes(def.room[k])) problems.add(`room.${k} must be one of ${allowed.join(', ')} (got ${JSON.stringify(def.room[k])})`);
  if (def.room && def.room.theme !== undefined && !THEMES.includes(def.room.theme)) problems.add(`room.theme must be one of ${THEMES.join(', ')} (got ${JSON.stringify(def.room.theme)})`);
  if (def.room && def.room.centre !== undefined && !(def.room.centre >= 0.25 && def.room.centre <= 0.8)) problems.add('room.centre must be between 0.25 and 0.8');
  const objects = new Set(); let roomNeeds = 0;
  for (const [i, n] of (def.needs || []).entries()) {
    for (const f of ['need', 'object', 'why']) if (typeof n[f] !== 'string' || !n[f].trim()) problems.add(`needs[${i}].${f} is missing`);
    if (n.object === 'room') roomNeeds++; else if (typeof n.object === 'string') objects.add(n.object);
    if (words(n.why) < 4) problems.add(`needs[${i}].why must say why in at least 4 words`);
  }
  if (roomNeeds > 2) problems.add('at most 2 needs may be met by the room itself (object: "room")');
  for (const o of objects) if (DOORISH.test(o) && !DOOR_OK.has(o)) problems.add(`object "${o}" is a gate, portal, hatch or airlock: a room's way in is a \`door\` part (operator 2026-12-06)`);
  // operator 2026-12-06: every room has a door (the builder's ZONE_REQUIRED lists `door` for every zone)
  for (const o of objects) if (o !== 'room' && !BUILDER_KINDS.has(o)) problems.add(`object "${o}" is not a builder part kind: use one of the builder's kinds (operator 2026-12-06)`);
  if (!objects.has('door')) problems.add('no need has the object "door": every room has a door (operator 2026-12-06)');
  const text = JSON.stringify({ n: def.name, p: def.purpose, u: def.users, needs: def.needs, zones: def.zones });
  // "portal" as a doorway is refused; "Portal" (capital P) is the Noēsis Portal, the system's name, and stays
  { const pw = /\bportals?\b/.exec(text); if (pw) problems.add(`banned word "${pw[0]}" (a way in is a door; "Portal" with a capital P is the Noēsis Portal)`); }
  const bad = BANNED.exec(text); if (bad) problems.add(`banned word "${bad[0]}" (a Grid is not an Earth building and holds no human goods; no safety yellow or status green)`);
  if (problems.size === 0) {
    for (const big of [false, true]) {
      const calls = run(def, big, problems), drawn = new Set(calls.map(c => c.kind));
      for (const c of calls) if (!objects.has(c.kind)) problems.add(`${c.fn} draws a "${c.kind}" but no need has object "${c.kind}": add the need, or do not draw it`);
      for (const o of objects) if (!drawn.has(o)) problems.add(`the need with object "${o}" is never drawn`);
      if (calls.length < 10) problems.add(`only ${calls.length} parts are drawn: the room reads empty (at least 10)`);
      if (calls.length > 260) problems.add(`${calls.length} parts are drawn: too many (at most 260)`);
      if (!big && problems.size === 0) console.log(`  ${id}: ${calls.length} parts; ` + [...drawn].map(k => k + ' ×' + calls.filter(c => c.kind === k).length).join(', '));
    }
  }
  if (problems.size) { failed++; console.log(`FAIL ${id}`); for (const p of [...problems].slice(0, 25)) console.log('  - ' + p); }
  else console.log(`PASS ${id}`);
}
process.exit(failed ? 1 : 0);

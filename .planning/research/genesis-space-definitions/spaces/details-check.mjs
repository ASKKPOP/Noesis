// Checks the six detail sections of each designed space (spaces/details/<id>.json) without a browser.
//   node spaces/details-check.mjs [<id> ...]      (no id: every space in briefs.json)
// Operator, 2026-12-05: every type, inside, needs 1. its function, 2. what it requires, 3. its design and what is
// built inside, 4. how a Nous gets in and uses it, 5. who works there, 6. what else to know.
// Doors are allowed since 2026-12-06 (operator: "need door ... so build door").
// It fails when a section is missing or too thin, a banned word is used (the same list as check.mjs), Ousia is named
// as money (D-MONEY-01), a part named in "build" is not one of the space's own objects, or no source is given.
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const HERE = dirname(fileURLToPath(import.meta.url));
const briefs = JSON.parse(readFileSync(join(HERE, 'briefs.json'), 'utf8'));
const BANNED = /\b(gates?|windows?|kitchen|bed|beds|bedroom|sofa|couch|rug|curtain|toilet|bathroom|restroom|shower|coffee|tea|cafe|café|food|snack|restaurant|garden|flowers?|plants?|toys?|shoes|lobby|lounge|house|apartment|roof|chimney|street|yellow|green|human body)\b/i;
// proper names of rooms that contain a banned word; removed before the banned-word test
const NAMES = /\b(power|air|water|fluid|oxygen) plant\b|\bplant rooms?\b|\bentry_gate\b|\bentry gates?\b/gi;
const words = s => String(s).trim().split(/\s+/).filter(Boolean).length;

function design(id) {
  const win = {};
  vm.runInContext(readFileSync(join(HERE, id + '.js'), 'utf8'), vm.createContext({ window: win, SPACE: (k, d) => { win[k] = d; }, Math }));
  return win[id];
}

function check(id) {
  const p = [], f = join(HERE, 'details', id + '.json');
  if (!existsSync(f)) return [`no file spaces/details/${id}.json`];
  let d; try { d = JSON.parse(readFileSync(f, 'utf8')); } catch (e) { return [`not valid JSON: ${e.message}`]; }
  const ds = design(id), objects = new Set(ds.needs.map(n => n.object).filter(o => o !== 'room'));
  if (d.id !== id) p.push(`id must be "${id}"`);
  const str = (v, name, lo, hi) => { if (typeof v !== 'string' || !v.trim()) { p.push(`${name}: missing`); return; } const n = words(v); if (n < lo || n > hi) p.push(`${name}: ${n} words, want ${lo} to ${hi}`); };
  const list = (v, name, lo, hi) => { if (!Array.isArray(v)) { p.push(`${name}: must be a list`); return []; } if (v.length < lo || v.length > hi) p.push(`${name}: ${v.length} items, want ${lo} to ${hi}`); return v; };
  str(d.function, '1 function', 40, 170);
  for (const [i, r] of list(d.requires, '2 requires', 3, 9).entries()) { str(r && r.what, `2 requires[${i}].what`, 1, 14); str(r && r.detail, `2 requires[${i}].detail`, 6, 70); }
  if (!d.build || typeof d.build !== 'object') p.push('3 build: missing');
  else {
    str(d.build.layout, '3 build.layout', 30, 150);
    for (const [i, s] of list(d.build.starter, '3 build.starter', 3, 13).entries()) {
      if (!s || typeof s.part !== 'string') { p.push(`3 build.starter[${i}]: needs {part, count, role}`); continue; }
      if (!objects.has(s.part)) p.push(`3 build.starter[${i}].part "${s.part}" is not an object of this space's needs`);
      str(s.role, `3 build.starter[${i}].role`, 4, 45);
    }
    for (const [i, s] of list(d.build.later, '3 build.later', 1, 6).entries()) str(s, `3 build.later[${i}]`, 6, 50);
  }
  if (!d.access || typeof d.access !== 'object') p.push('4 access: missing');
  else {
    str(d.access.who, '4 access.who', 10, 80);
    for (const [i, s] of list(d.access.steps, '4 access.steps', 2, 7).entries()) str(s, `4 access.steps[${i}]`, 5, 55);
    str(d.access.private, '4 access.private', 6, 60);
    str(d.access.today, '4 access.today', 10, 90);
  }
  for (const [i, w] of list(d.workers, '5 workers', 1, 7).entries()) { str(w && w.who, `5 workers[${i}].who`, 1, 12); str(w && w.does, `5 workers[${i}].does`, 6, 60); }
  for (const [i, x] of list(d.extra, '6 extra', 2, 7).entries()) { str(x && x.label, `6 extra[${i}].label`, 1, 8); str(x && x.text, `6 extra[${i}].text`, 6, 80); }
  const src = list(d.sources, 'sources', 1, 20);
  for (const s of src) if (typeof s !== 'string' || !/^(noesis|builder|wiki|design): \S/.test(s)) p.push(`sources: "${s}" must start with "noesis: ", "builder: ", "wiki: " or "design: "`);
  const text = JSON.stringify({ ...d, id: '', sources: [] }).replace(NAMES, '');
  const b = text.match(BANNED); if (b) p.push(`banned word "${b[0]}" (D-V3-50; Genesis is cyberspace for AI)`);
  if (/\bousia\b/i.test(text) && !/ousia[^"]{0,60}\b(retired|no longer)/i.test(text)) p.push('names Ousia as money: Ousia is retired (D-MONEY-01)');
  if (/\b(proven|guaranteed)\b/i.test(text)) p.push('say what was checked, not "proven" or "guaranteed"');
  return p;
}

const ids = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(briefs);
let bad = 0;
for (const id of ids) {
  if (!briefs[id]) { console.log(`FAIL ${id}\n  not an id in briefs.json`); bad++; continue; }
  const p = check(id);
  if (p.length) { bad++; console.log(`FAIL ${id}\n` + p.map(x => '  ' + x).join('\n')); } else console.log(`PASS ${id}`);
}
if (ids.length > 1) console.log(`${ids.length - bad}/${ids.length} pass`);
process.exit(bad ? 1 : 0);

// Prints every designed space's purpose, users and needs (need -> object -> why) as Markdown, in briefs order.
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
const HERE = dirname(fileURLToPath(import.meta.url)), briefs = JSON.parse(readFileSync(join(HERE, 'briefs.json'), 'utf8'));
const out = [], missing = [];
// the six detail sections (operator, 2026-12-05), from details/<id>.json when present
function more(id, cell) {
  const f = join(HERE, 'details', id + '.json'); if (!existsSync(f)) return '';
  const x = JSON.parse(readFileSync(f, 'utf8')), nm = k => String(k).replace(/_/g, ' ');
  return `\n**1. What this space does.** ${x.function}\n\n**2. What it requires.**\n\n| Requirement | What and why |\n|---|---|\n` +
    x.requires.map(r => `| ${cell(r.what)} | ${cell(r.detail)} |`).join('\n') +
    `\n\n**3. Design, and what is built inside.** ${x.build.layout}\n\n| Built at the start | How many | Its job in the room |\n|---|---|---|\n` +
    x.build.starter.map(b => `| ${cell(nm(b.part))} | ${cell(b.count)} | ${cell(b.role)} |`).join('\n') +
    `\n\nAdded later, as the space develops:\n\n` + x.build.later.map(t => `- ${t}`).join('\n') +
    `\n\n**4. How a Nous gets in and uses it.** Who may come in: ${x.access.who}\n\n` + x.access.steps.map((t, i) => `${i + 1}. ${t}`).join('\n') +
    `\n\nWhat stays private: ${x.access.private}\n\nToday: ${x.access.today}\n\n**5. Who works here.**\n\n` + x.workers.map(w => `- **${w.who}** ${w.does}`).join('\n') +
    `\n\n**6. More to know.**\n\n` + x.extra.map(e => `- **${e.label}.** ${e.text}`).join('\n') +
    `\n\n_Sources: ${x.sources.join(' · ')}._\n`;
}
for (const id of Object.keys(briefs)) {
  const f = join(HERE, id + '.js'); if (!existsSync(f)) { missing.push(briefs[id].name); continue; }
  const win = {}; vm.runInContext(readFileSync(f, 'utf8'), vm.createContext({ window: win, SPACE: (k, d) => { win[k] = d; }, Math }));
  const d = win[id], cell = s => String(s).replace(/\|/g, '/').replace(/\n/g, ' ');
  out.push(`### ${d.name} (\`${id}\`)\n\n**Purpose.** ${d.purpose}\n\n**Who uses it.** ${d.users}\n\n| Need | Object | Why |\n|---|---|---|\n` + d.needs.map(n => `| ${cell(n.need)} | ${n.object === 'room' ? 'the room' : cell(n.object.replace(/_/g, ' '))} | ${cell(n.why)} |`).join('\n') + '\n' + more(id, cell));
}
console.log(out.join('\n'));
if (missing.length) console.log(`\n_Not designed yet (${missing.length}): ${missing.join(', ')}._\n`);

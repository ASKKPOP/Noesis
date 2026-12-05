// Prints every designed space's purpose, users and needs (need -> object -> why) as Markdown, in briefs order.
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
const HERE = dirname(fileURLToPath(import.meta.url)), briefs = JSON.parse(readFileSync(join(HERE, 'briefs.json'), 'utf8'));
const out = [], missing = [];
for (const id of Object.keys(briefs)) {
  const f = join(HERE, id + '.js'); if (!existsSync(f)) { missing.push(briefs[id].name); continue; }
  const win = {}; vm.runInContext(readFileSync(f, 'utf8'), vm.createContext({ window: win, SPACE: (k, d) => { win[k] = d; }, Math }));
  const d = win[id], cell = s => String(s).replace(/\|/g, '/').replace(/\n/g, ' ');
  out.push(`### ${d.name} (\`${id}\`)\n\n**Purpose.** ${d.purpose}\n\n**Who uses it.** ${d.users}\n\n| Need | Object | Why |\n|---|---|---|\n` + d.needs.map(n => `| ${cell(n.need)} | ${n.object === 'room' ? 'the room' : cell(n.object.replace(/_/g, ' '))} | ${cell(n.why)} |`).join('\n') + '\n');
}
console.log(out.join('\n'));
if (missing.length) console.log(`\n_Not designed yet (${missing.length}): ${missing.join(', ')}._\n`);

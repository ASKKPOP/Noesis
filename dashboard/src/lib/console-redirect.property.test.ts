/**
 * P-SYSGRID-03..04 (verification/PROPERTIES.md): where an old /console address goes. The nginx map
 * is read from docker/nginx.noesiis.conf.template and run the way nginx runs a regex map (first
 * match in order, else the default), so the template is checked against `consoleRedirect`.
 * Generated inputs, seed printed (FC_SEED).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CONSOLE_HOME, CONSOLE_SECTIONS, consoleRedirect } from './console-redirect';
import { SYSTEM_NAV } from './system-nav';

const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : Math.floor(Math.random() * 2 ** 31);
const RUNS = 10_000;
console.log(`[console redirect] seed=${SEED} runs=${RUNS}`);

const TEMPLATE = readFileSync(join(__dirname, '..', '..', '..', 'docker', 'nginx.noesiis.conf.template'), 'utf8');

/** The `$console_to_system` map: its default and its regex rules, in order. */
function nginxMap(): { fallback: string; rules: { re: RegExp; to: string }[] } {
    const block = /map \$uri \$console_to_system \{([\s\S]*?)\n\}/.exec(TEMPLATE);
    if (!block) throw new Error('no $console_to_system map in the nginx template');
    let fallback = '';
    const rules: { re: RegExp; to: string }[] = [];
    for (const line of block[1].split('\n').map((l) => l.trim()).filter(Boolean)) {
        const m = /^(\S+)\s+(\S+);$/.exec(line);
        if (!m) throw new Error(`unread map line: ${line}`);
        if (m[1] === 'default') fallback = m[2];
        else if (m[1].startsWith('~')) rules.push({ re: new RegExp(m[1].slice(1)), to: m[2] });
        else throw new Error(`exact-match line not modelled: ${line}`);
    }
    return { fallback, rules };
}
const MAP = nginxMap();
const viaNginx = (uri: string) => MAP.rules.find((r) => r.re.test(uri))?.to ?? MAP.fallback;

const GRID_PAGES = new Set(SYSTEM_NAV.find((s) => s.section.startsWith('GRID'))?.items.map((i) => i.href) ?? []);

const KNOWN = [...CONSOLE_SECTIONS.keys()];
const seg = fc.oneof(
    fc.constantFrom(...KNOWN),
    fc.constantFrom('', 'nousx', 'NOUS', 'admin', 'system', 'users', 'replay2', 'audit.html', 'did:noesis:nous:a', '%2F', '..', 'economy%20'),
    fc.stringMatching(/^[a-z0-9_.:-]{0,12}$/),
    fc.string({ unit: 'grapheme', maxLength: 6 }).filter((s) => !s.includes('/')),
);
const rest = fc.array(seg, { maxLength: 3 });
const consoleSub = fc.tuple(seg, rest).map(([first, r]) => ['/console', first, ...r].join('/'));
const anyPath = fc.oneof(
    consoleSub,
    fc.constant('/console'),
    fc.tuple(fc.constantFrom('/consolex', '/console-old', '/system', '/', '/portal', '/Console'), rest).map(([h, r]) => [h, ...r].join('/')),
);

describe('P-SYSGRID-03: every /console path lands on a Grid · Genesis page', () => {
    it('a /console path goes to a menu page of the Grid section; nothing else is redirected', () => {
        expect(GRID_PAGES.size).toBeGreaterThan(0);
        fc.assert(fc.property(anyPath, (p) => {
            const to = consoleRedirect(p);
            const isConsole = p === '/console' || p.startsWith('/console/');
            expect(to !== null).toBe(isConsole);
            if (to !== null) expect(GRID_PAGES.has(to)).toBe(true);
        }), { seed: SEED, numRuns: RUNS });
    });

    it('the first segment decides, whatever follows', () => {
        fc.assert(fc.property(seg, rest, rest, (first, a, b) => {
            expect(consoleRedirect(['/console', first, ...a].join('/'))).toBe(consoleRedirect(['/console', first, ...b].join('/')));
            expect(consoleRedirect(`/console/${first}`)).toBe(CONSOLE_SECTIONS.get(first) ?? CONSOLE_HOME);
        }), { seed: SEED, numRuns: RUNS });
    });
});

describe('P-SYSGRID-04: the nginx map agrees with consoleRedirect', () => {
    it('for every /console/ path', () => {
        expect(MAP.fallback).toBe(CONSOLE_HOME);
        fc.assert(fc.property(consoleSub, (p) => {
            expect(viaNginx(p)).toBe(consoleRedirect(p));
        }), { seed: SEED, numRuns: RUNS });
    });

    it('/console itself and /console/ answer 301 to the Grid home', () => {
        expect(TEMPLATE).toMatch(/location = \/console\s+\{ return 301 \/system\/grid; \}/);
        expect(TEMPLATE).toMatch(/location \^~ \/console\/ \{ return 301 \$console_to_system; \}/);
        expect(TEMPLATE).not.toMatch(/noesis_steward|steward:3002/);
    });
});

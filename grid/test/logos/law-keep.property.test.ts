/**
 * Laws that survive a restart (P-LAWKEEP-01..04). Models: verification/tla/LawKeep.tla,
 * verification/lean/Verification/LawKeep.lean.
 *
 * The real LogosEngine and LawStore run over a fake database that keeps its table across
 * "restarts", answers each statement a macrotask later (so writes overlap the operations) and can
 * fail. Every Grid boot starts from its founding laws (the config), then reads the table, as
 * main.ts does. What the SQL does on a real server is checked by scripts/check-governance-real-mysql.ts.
 *
 * PBT_SEED replays a run; PBT_RUNS changes the case count.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import fc from 'fast-check';
import { LogosEngine } from '../../src/logos/engine.js';
import { LawStore, type LawDb } from '../../src/logos/law-store.js';
import { isLaw } from '../../src/logos/law-shape.js';
import { AuditChain } from '../../src/audit/chain.js';
import { appendLawTriggered } from '../../src/governance/appendLawTriggered.js';
import type { Law } from '../../src/logos/types.js';

const SEED = Number(process.env['PBT_SEED'] ?? Date.now() % 2147483647);
const RUNS = Number(process.env['PBT_RUNS'] ?? 10_000);
console.log(`[P-LAWKEEP] seed=${SEED} runs=${RUNS}`);
const GRID = 'genesis';

const law = (id: string, severity: string, status = 'active', action = 'deny'): Law => ({
    id, title: `t-${id}`, description: `d-${id}`, severity: severity as Law['severity'], status: status as Law['status'],
    ruleLogic: { condition: { type: 'true' }, action: action as 'deny', sanction_on_violation: 'warning' },
} as Law);

/** The founding laws every boot starts from (the Grid config). */
const FOUNDING = [law('founding-1', 'info'), law('founding-2', 'warning')];
const IDS = ['founding-1', 'founding-2', 'law-1', 'law-2'];

type Row = { law: unknown; removed: number };

class FakeTable {
    rows = new Map<string, Row>();
    failing = 0;
    db(): LawDb {
        const later = () => new Promise<void>((r) => setImmediate(r));
        const hit = async () => {
            await later();
            if (this.failing > 0) { this.failing--; throw new Error('connection lost'); }
        };
        return {
            execute: async (sql, v = []) => {
                await hit();
                if (!sql.includes('INSERT INTO grid_laws')) throw new Error(`unknown statement: ${sql}`);
                // mysql2 returns a JSON column as a parsed value; the fake keeps the text a server would.
                this.rows.set(`${v[0]}|${v[1]}`, { law: v[2], removed: v[3] as number });
            },
            query: async <T>(sql: string, v: unknown[] = []) => {
                await hit();
                if (!sql.includes('FROM grid_laws')) throw new Error(`unknown statement: ${sql}`);
                return [...this.rows.entries()]
                    .filter(([k]) => k.startsWith(`${v[0]}|`))
                    .map(([k, r]) => ({ law_id: k.slice(String(v[0]).length + 1), law: r.law === null ? null : JSON.parse(r.law as string), removed: r.removed })) as T[];
            },
        };
    }
}

/** One Grid boot, as main.ts does it: founding laws, then what the table holds, then keep every change. */
async function boot(table: FakeTable): Promise<{ logos: LogosEngine; store: LawStore }> {
    const logos = new LogosEngine();
    for (const l of FOUNDING) logos.addLaw(structuredClone(l));
    const store = new LawStore(table.db(), GRID);
    logos.restore(await store.load());
    logos.subscribe((c) => store.keep(c));
    return { logos, store };
}

const snapshot = (logos: LogosEngine) => Object.fromEntries(IDS.map((id) => [id, logos.getLaw(id)]));

type Op =
    | { op: 'add'; law: Law }
    | { op: 'amend'; id: string; severity: string; status: string }
    | { op: 'remove'; id: string }
    | { op: 'wait' }
    | { op: 'restart' };

const op: fc.Arbitrary<Op> = fc.oneof(
    { weight: 4, arbitrary: fc.record({ op: fc.constant('add' as const), law: fc.tuple(fc.constantFrom(...IDS), fc.constantFrom('info', 'warning', 'major'), fc.constantFrom('active', 'repealed'), fc.constantFrom('deny', 'warn')).map(([i, s, st, a]) => law(i, s, st, a)) }) },
    { weight: 3, arbitrary: fc.record({ op: fc.constant('amend' as const), id: fc.constantFrom(...IDS), severity: fc.constantFrom('info', 'warning', 'major'), status: fc.constantFrom('active', 'repealed') }) },
    { weight: 3, arbitrary: fc.record({ op: fc.constant('remove' as const), id: fc.constantFrom(...IDS) }) },
    { weight: 2, arbitrary: fc.constant({ op: 'wait' as const }) },
    { weight: 3, arbitrary: fc.constant({ op: 'restart' as const }) },
);

afterEach(() => vi.restoreAllMocks());

describe('laws that survive a restart', () => {
    it(`P-LAWKEEP-01..03: after a restart the laws are the laws before it (seed ${SEED}, ${RUNS} runs)`, async () => {
        await fc.assert(
            fc.asyncProperty(fc.array(op, { minLength: 1, maxLength: 24 }), async (ops) => {
                const table = new FakeTable();
                let { logos } = await boot(table);
                const model = new Map<string, Law | undefined>(FOUNDING.map((l) => [l.id, structuredClone(l)]));
                for (const o of ops) {
                    if (o.op === 'add') { logos.addLaw(structuredClone(o.law)); model.set(o.law.id, structuredClone(o.law)); }
                    else if (o.op === 'amend') {
                        logos.amendLaw(o.id, { severity: o.severity as Law['severity'], status: o.status as Law['status'] });
                        const m = model.get(o.id);
                        if (m) model.set(o.id, { ...m, severity: o.severity as Law['severity'], status: o.status as Law['status'] });
                    } else if (o.op === 'remove') { logos.removeLaw(o.id); model.set(o.id, undefined); }
                    else if (o.op === 'wait') await logos.flush();
                    else {
                        // P-LAWKEEP-01: a restart (after the writes finished) changes nothing, a removed founding law stays removed.
                        await logos.flush();
                        const before = snapshot(logos);
                        ({ logos } = await boot(table));
                        expect(snapshot(logos)).toEqual(before);
                        // P-LAWKEEP-02: and it is what the changes added up to.
                        for (const id of IDS) expect(logos.getLaw(id)).toEqual(model.get(id));
                    }
                }
                // P-LAWKEEP-03: the table never holds anything that is not a law.
                await logos.flush();
                for (const r of table.rows.values()) expect(r.removed === 1 ? r.law === null : isLaw(JSON.parse(r.law as string))).toBe(true);
            }),
            { numRuns: RUNS, seed: SEED },
        );
    }, 600_000);

    it('P-LAWKEEP-04: a failed write is reported, is not silent, and the next change of that law repairs it', async () => {
        const err = vi.spyOn(console, 'error').mockImplementation(() => {});
        const table = new FakeTable();
        const { logos } = await boot(table);
        table.failing = 1;
        logos.addLaw(law('law-1', 'major'));
        await logos.flush();                                  // does not throw: the law is enacted in memory
        expect(err).toHaveBeenCalledOnce();
        expect(String(err.mock.calls[0]?.[0])).toContain('law-1');
        expect((await boot(table)).logos.getLaw('law-1')).toBeUndefined();   // not kept: that is what was reported
        logos.amendLaw('law-1', { severity: 'info' });        // the next change writes the whole law
        await logos.flush();
        expect((await boot(table)).logos.getLaw('law-1')).toEqual(law('law-1', 'info'));
    });

    it('a law enacted by vote is in the engine and in the table before law.triggered is recorded', async () => {
        const table = new FakeTable();
        const { logos } = await boot(table);
        const audit = new AuditChain();
        await appendLawTriggered(audit, { law: law('law-2', 'major'), enacted_by: 'collective', currentTick: 1, logos });
        expect([...table.rows.keys()]).toContain(`${GRID}|law-2`);          // kept already, no flush needed by the caller
        expect(audit.query({ eventType: 'law.triggered' })).toHaveLength(1);
        expect((await boot(table)).logos.getLaw('law-2')).toEqual(law('law-2', 'major'));
    });
});

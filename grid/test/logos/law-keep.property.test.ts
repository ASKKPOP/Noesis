/**
 * Laws that survive a restart (P-LAWKEEP-01..06). Models: verification/tla/LawKeep.tla,
 * verification/lean/Verification/LawKeep.lean.
 *
 * The real LogosEngine and LawStore run over a fake database that keeps its table across
 * "restarts", answers a macrotask later (so changes overlap) and can fail. Every Grid boot starts
 * from the founding laws of its config, which may have been edited, then reads the table, as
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
import {
    _resetPolisOverrides, enactPolisOverride, getImportantJobBudgetWei, getUpkeepRateBps, getZoneTaxBps,
    recordPolisOverride, subscribePolisOverrides,
} from '../../src/civic/founding-law.js';
import { appendLawTriggered } from '../../src/governance/appendLawTriggered.js';
import { GovernanceEngine } from '../../src/governance/engine.js';
import { createInMemoryStore } from '../../src/governance/store.js';
import type { NousRegistry } from '../../src/registry/registry.js';
import type { Law } from '../../src/logos/types.js';

const SEED = Number(process.env['PBT_SEED'] ?? Date.now() % 2147483647);
const RUNS = Number(process.env['PBT_RUNS'] ?? 10_000);
console.log(`[P-LAWKEEP] seed=${SEED} runs=${RUNS}`);
const GRID = 'genesis';

const law = (id: string, severity: string, status = 'active'): Law => ({
    id, title: `t-${id}`, description: `d-${id}`, severity: severity as Law['severity'], status: status as Law['status'],
    ruleLogic: { condition: { type: 'true' }, action: 'deny', sanction_on_violation: 'warning' },
} as Law);

const SEVERITIES = ['info', 'warning', 'major'] as const;
const IDS = ['founding-1', 'founding-2', 'law-1', 'law-2'];
type Config = Law[];
const FOUNDING: Config = [law('founding-1', 'info'), law('founding-2', 'warning')];

type Row = { law: string | null; removed: number; founding_hash: string | null; superseded: number };

class FakeTable {
    rows = new Map<string, Row>();
    constants = new Map<string, string>();
    failing = 0;
    db(): LawDb {
        const hit = async () => {
            await new Promise<void>((r) => setImmediate(r));
            if (this.failing > 0) { this.failing--; throw new Error('connection lost'); }
        };
        return {
            execute: async (sql, v = []) => {
                await hit();
                if (sql.includes('INSERT INTO grid_polis_constants')) {
                    this.constants.set(`${v[0]}|${v[1]}`, v[2] as string);
                } else if (sql.includes('INSERT INTO grid_laws')) {
                    this.rows.set(`${v[0]}|${v[1]}`, { law: v[2] as string | null, removed: v[3] as number, founding_hash: v[4] as string | null, superseded: 0 });
                } else if (sql.includes('UPDATE grid_laws SET superseded = 1')) {
                    this.rows.get(`${v[0]}|${v[1]}`)!.superseded = 1;
                } else throw new Error(`unknown statement: ${sql}`);
            },
            query: async <T>(sql: string, v: unknown[] = []) => {
                await hit();
                if (sql.includes('FROM grid_polis_constants')) {
                    return [...this.constants.entries()].filter(([k]) => k.startsWith(`${v[0]}|`))
                        .map(([k, value]) => ({ const_key: k.slice(String(v[0]).length + 1), const_value: value })) as T[];
                }
                if (!sql.includes('FROM grid_laws')) throw new Error(`unknown statement: ${sql}`);
                return [...this.rows.entries()]
                    .filter(([k]) => k.startsWith(`${v[0]}|`))
                    // mysql2 returns a JSON column as a parsed value
                    .map(([k, r]) => ({ ...r, law_id: k.slice(String(v[0]).length + 1), law: r.law === null ? null : JSON.parse(r.law) })) as T[];
            },
        };
    }
}

/** One Grid boot, as main.ts does it: founding laws, then what the table holds, then keep every change. */
async function boot(table: FakeTable, config: Config = FOUNDING): Promise<LogosEngine> {
    const logos = new LogosEngine();
    for (const l of config) logos.addLaw(structuredClone(l));
    const store = new LawStore(table.db(), GRID, config);
    logos.restore(await store.load());
    logos.subscribe((c) => store.save(c));
    return logos;
}

const snapshot = (logos: LogosEngine) => Object.fromEntries(IDS.map((id) => [id, logos.getLaw(id)]));

type Op =
    | { op: 'enact'; id: string; severity: string; fail: boolean }
    | { op: 'amend'; id: string; severity: string; fail: boolean }
    | { op: 'repeal'; id: string; fail: boolean }
    | { op: 'edit'; id: string; severity: string | null }   // the operator edits the config
    | { op: 'restart' };

const id = fc.constantFrom(...IDS);
const severity = fc.constantFrom(...SEVERITIES);
const fail = fc.oneof({ weight: 3, arbitrary: fc.constant(false) }, { weight: 1, arbitrary: fc.constant(true) });
const op: fc.Arbitrary<Op> = fc.oneof(
    { weight: 4, arbitrary: fc.record({ op: fc.constant('enact' as const), id, severity, fail }) },
    { weight: 3, arbitrary: fc.record({ op: fc.constant('amend' as const), id, severity, fail }) },
    { weight: 3, arbitrary: fc.record({ op: fc.constant('repeal' as const), id, fail }) },
    { weight: 2, arbitrary: fc.record({ op: fc.constant('edit' as const), id: fc.constantFrom('founding-1', 'founding-2', 'law-1'), severity: fc.option(severity, { nil: null }) }) },
    { weight: 3, arbitrary: fc.constant({ op: 'restart' as const }) },
);

const edit = (config: Config, lawId: string, s: string | null): Config => [
    ...config.filter((l) => l.id !== lawId),
    ...(s === null ? [] : [law(lawId, s)]),
];

afterEach(() => vi.restoreAllMocks());

describe('laws that survive a restart', () => {
    it(`P-LAWKEEP-01..05: restarts, failed writes and config edits (seed ${SEED}, ${RUNS} runs)`, async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        const reached = { failed: 0, superseded: 0, restarts: 0 };
        await fc.assert(
            fc.asyncProperty(fc.array(op, { minLength: 1, maxLength: 24 }), async (ops) => {
                const table = new FakeTable();
                let config = FOUNDING;       // what is on disk
                let running = FOUNDING;      // what this boot started from
                let logos = await boot(table);
                const inForce = new Map<string, Law | undefined>(IDS.map((i) => [i, config.find((l) => l.id === i)]));
                // the change made last to each law, and the founding law it was made over
                const made = new Map<string, { law: Law | undefined; over: string }>();
                const over = (c: Config, i: string) => JSON.stringify(c.find((l) => l.id === i) ?? null);
                const apply = (i: string, next: Law | undefined) => { inForce.set(i, next); made.set(i, { law: next, over: over(running, i) }); };
                for (const o of ops) {
                    if (o.op === 'edit') { config = edit(config, o.id, o.severity); continue; }
                    if (o.op === 'restart') {
                        const before = snapshot(logos);
                        const sameConfig = JSON.stringify(config) === JSON.stringify(running);
                        running = config;
                        logos = await boot(table, running);
                        reached.restarts++;
                        // P-LAWKEEP-01: with the config unchanged, a restart changes nothing.
                        if (sameConfig) expect(snapshot(logos)).toEqual(before);
                        for (const i of IDS) {
                            const m = made.get(i);
                            if (m && m.over !== over(running, i)) { made.delete(i); reached.superseded++; }
                            // P-LAWKEEP-02, 03 and 05: a change made over this founding law holds; an edit made after it wins.
                            const want = made.has(i) ? made.get(i)!.law : running.find((l) => l.id === i);
                            expect(logos.getLaw(i)).toEqual(want);
                            inForce.set(i, want);
                        }
                        continue;
                    }
                    const had = inForce.get(o.id);
                    const noop = o.op !== 'enact' && !had;   // nothing to amend or repeal
                    if (o.fail && !noop) { table.failing = 1; reached.failed++; }
                    const run = o.op === 'enact' ? logos.enact(law(o.id, o.severity))
                        : o.op === 'amend' ? logos.amend(o.id, { severity: o.severity as Law['severity'] })
                            : logos.repeal(o.id);
                    // P-LAWKEEP-04: a change that cannot be stored is refused and nothing changes.
                    if (o.fail && !noop) await expect(run).rejects.toThrow('connection lost');
                    else {
                        await run;
                        if (!noop) apply(o.id, o.op === 'enact' ? law(o.id, o.severity) : o.op === 'amend' ? { ...had!, severity: o.severity as Law['severity'] } : undefined);
                    }
                    expect(snapshot(logos)).toEqual(Object.fromEntries(inForce));
                }
                // P-LAWKEEP-03: a repeal is stored as a mark, and nothing that is not a law is stored.
                for (const r of table.rows.values()) expect(r.removed === 1 ? r.law === null : isLaw(JSON.parse(r.law!))).toBe(true);
            }),
            { numRuns: RUNS, seed: SEED },
        );
        console.log(`[P-LAWKEEP] reached ${JSON.stringify(reached)}`);
        expect(reached.failed).toBeGreaterThan(RUNS / 4);
        expect(reached.superseded).toBeGreaterThan(RUNS / 20);
    }, 600_000);

    it('P-LAWKEEP-02: changes made without waiting are stored in their order', async () => {
        const table = new FakeTable();
        const logos = await boot(table);
        const all = [logos.enact(law('law-1', 'info')), logos.amend('law-1', { severity: 'major' }), logos.repeal('founding-1'), logos.enact(law('founding-1', 'warning'))];
        await Promise.all(all);
        expect(logos.getLaw('law-1')?.severity).toBe('major');
        expect((await boot(table)).getLaw('founding-1')).toEqual(law('founding-1', 'warning'));
        expect(snapshot(await boot(table))).toEqual(snapshot(logos));
    });

    it('P-LAWKEEP-05: a config edit wins for good, also after the edit is undone', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        const table = new FakeTable();
        await (await boot(table)).amend('founding-1', { severity: 'major' });
        const edited = edit(FOUNDING, 'founding-1', 'warning');
        expect((await boot(table, edited)).getLaw('founding-1')?.severity).toBe('warning');
        expect((await boot(table, FOUNDING)).getLaw('founding-1')?.severity).toBe('info');   // not 'major' again
        const logos = await boot(table, edited);
        await logos.amend('founding-1', { severity: 'major' });                              // a later change holds
        expect((await boot(table, edited)).getLaw('founding-1')?.severity).toBe('major');
    });

    it('a vote is not counted until its law is stored; the next tick tries again', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const table = new FakeTable();
        const logos = await boot(table);
        const audit = new AuditChain();
        const votes = createInMemoryStore(GRID);
        const engine = new GovernanceEngine(audit, votes, { count: 1 } as unknown as NousRegistry, logos);
        await votes.insertProposal({ proposal_id: 'p1', proposer_did: 'did:noesis:ada', title_hash: 'h'.repeat(32), body_text: JSON.stringify(law('law-2', 'major')), quorum_pct: 50, supermajority_pct: 67, deadline_tick: 1, opened_at_tick: 0 });
        await votes.insertBallotCommit({ proposal_id: 'p1', voter_did: 'did:noesis:ada', commit_hash: 'c'.repeat(64), committed_tick: 0 });
        await votes.updateBallotReveal({ proposal_id: 'p1', voter_did: 'did:noesis:ada', choice: 'yes', nonce: 'ab'.repeat(16), revealed_tick: 2 });

        table.failing = 1;
        await engine.onTickClosed(2);
        expect((await votes.getProposal('p1'))!.status).toBe('open');
        expect(logos.getLaw('law-2')).toBeUndefined();
        expect(audit.query({ eventType: 'proposal.tallied' })).toHaveLength(0);

        await engine.onTickClosed(3);
        expect((await votes.getProposal('p1'))!.status).toBe('tallied');
        expect(audit.query({ eventType: 'proposal.tallied' })).toHaveLength(1);
        expect(audit.query({ eventType: 'law.triggered' })).toHaveLength(1);
        expect((await boot(table)).getLaw('law-2')).toEqual(law('law-2', 'major'));
    });

    it(`P-LAWKEEP-06: a voted constant takes effect only once stored, and is in force after a restart (seed ${SEED}, ${RUNS} runs)`, async () => {
        const key = fc.constantFrom('UPKEEP_RATE_BPS', 'IMPORTANT_JOB_BUDGET_WEI', 'ZONE_TAX_BPS.business', 'ZONE_TAX_BPS.new_zone', 'NOT_A_KEY', 'ZONE_TAX_BPS.BAD');
        const value = fc.oneof(fc.nat(10_000), fc.constantFrom(0, -1, 1.5, Number.MAX_SAFE_INTEGER, 1e21, Number.NaN));
        const step = fc.oneof(
            { weight: 4, arbitrary: fc.record({ key, value, fails: fc.boolean() }) },
            { weight: 2, arbitrary: fc.constant('restart' as const) },
        );
        const inForce = () => [getUpkeepRateBps(), String(getImportantJobBudgetWei()), getZoneTaxBps('business'), getZoneTaxBps('new_zone')];
        const processStart = async (table: FakeTable) => {
            _resetPolisOverrides();
            const store = new LawStore(table.db(), GRID, FOUNDING);
            for (const [k, v] of await store.loadConstants()) recordPolisOverride(k, v);
            subscribePolisOverrides((k, v) => store.saveConstant(k, v));
        };
        await fc.assert(
            fc.asyncProperty(fc.array(step, { minLength: 1, maxLength: 16 }), async (steps) => {
                const table = new FakeTable();
                await processStart(table);
                for (const s of [...steps, 'restart' as const]) {
                    const before = inForce();
                    if (s === 'restart') {
                        await processStart(table);
                        expect(inForce()).toEqual(before);
                        continue;
                    }
                    const accepted = Number.isInteger(s.value) && s.value >= 0 && !['NOT_A_KEY', 'ZONE_TAX_BPS.BAD'].includes(s.key);
                    table.failing = accepted && s.fails ? 1 : 0;
                    if (table.failing) {
                        await expect(enactPolisOverride(s.key, s.value)).rejects.toThrow('connection lost');
                        expect(inForce()).toEqual(before);
                    } else {
                        await enactPolisOverride(s.key, s.value);
                        if (accepted) expect(table.constants.get(`${GRID}|${s.key}`)).toBe(String(s.value));
                        else expect(inForce()).toEqual(before);
                    }
                }
                _resetPolisOverrides();
            }),
            { numRuns: RUNS, seed: SEED },
        );
    }, 600_000);

    it('P-LAWKEEP-06: a vote that amends a rate is not counted until the rate is stored', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        _resetPolisOverrides();
        const table = new FakeTable();
        const store = new LawStore(table.db(), GRID, FOUNDING);
        subscribePolisOverrides((k, v) => store.saveConstant(k, v));
        const audit = new AuditChain();
        const votes = createInMemoryStore(GRID);
        const engine = new GovernanceEngine(audit, votes, { count: 1 } as unknown as NousRegistry, await boot(table));
        engine.attachRingExpansion({ amendConstant: (k, v) => recordPolisOverride(k, v) });
        await votes.insertProposal({ proposal_id: 'p1', proposer_did: 'did:noesis:ada', title_hash: 'h'.repeat(32), body_text: JSON.stringify({ action: 'amend_law', key: 'UPKEEP_RATE_BPS', value: 321 }), quorum_pct: 50, supermajority_pct: 67, deadline_tick: 1, opened_at_tick: 0 });
        await votes.insertBallotCommit({ proposal_id: 'p1', voter_did: 'did:noesis:ada', commit_hash: 'c'.repeat(64), committed_tick: 0 });
        await votes.updateBallotReveal({ proposal_id: 'p1', voter_did: 'did:noesis:ada', choice: 'yes', nonce: 'ab'.repeat(16), revealed_tick: 2 });
        const before = getUpkeepRateBps();

        table.failing = 1;
        await engine.onTickClosed(2);
        expect((await votes.getProposal('p1'))!.status).toBe('open');
        expect(getUpkeepRateBps()).toBe(before);

        await engine.onTickClosed(3);
        expect((await votes.getProposal('p1'))!.status).toBe('tallied');
        expect(getUpkeepRateBps()).toBe(321);
        expect(table.constants.get(`${GRID}|UPKEEP_RATE_BPS`)).toBe('321');
        expect(audit.query({ eventType: 'law.triggered' })[0]!.actorDid).toBe('p1');   // a bill with no id
        _resetPolisOverrides();
    });

    it('appendLawTriggered stores the law before it records the enactment', async () => {
        const table = new FakeTable();
        const logos = await boot(table);
        const audit = new AuditChain();
        table.failing = 1;
        await expect(appendLawTriggered(audit, { law: law('law-2', 'major'), enacted_by: 'collective', currentTick: 1, logos, proposalId: 'p1' })).rejects.toThrow();
        expect(audit.query({ eventType: 'law.triggered' })).toHaveLength(0);
        await appendLawTriggered(audit, { law: law('law-2', 'major'), enacted_by: 'collective', currentTick: 2, logos, proposalId: 'p1' });
        expect((await boot(table)).getLaw('law-2')).toEqual(law('law-2', 'major'));
    });

    it('a law the table could never hold is not a law (it would keep its vote open for ever)', () => {
        const ok = law('x'.repeat(255), 'info');
        expect(isLaw(ok)).toBe(true);
        expect(isLaw({ ...ok, id: 'x'.repeat(256) })).toBe(false);
        expect(isLaw({ ...ok, title: 'half a pair \ud800' })).toBe(false);
        expect(isLaw({ ...ok, title: 'a whole pair 🌍' })).toBe(true);
        let deep: unknown = 1;
        for (let i = 0; i < 80; i++) deep = [deep];
        expect(isLaw({ ...ok, ruleLogic: { ...ok.ruleLogic, condition: { type: 'compare', field: 'a', op: '==', value: deep } } })).toBe(false);
    });
});

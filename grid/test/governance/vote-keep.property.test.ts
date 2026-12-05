/**
 * Votes that survive a restart (P-VOTEKEEP-01..04). Models: verification/tla/VoteKeep.tla,
 * verification/lean/Verification/VoteKeep.lean.
 *
 * The real GovernanceStore, ballot box, engine and sole producers run over a fake database that
 * keeps its tables across "restarts", answers each statement a macrotask later (so operations can
 * interleave), refuses a duplicate key and an out-of-range tick as MySQL does, and can fail. What
 * the SQL does on a real server is checked by scripts/check-governance-real-mysql.ts.
 *
 * PBT_SEED replays a run; PBT_RUNS changes the case count.
 */
import { describe, it, expect, vi, afterAll } from 'vitest';
import fc from 'fast-check';
import { AuditChain } from '../../src/audit/chain.js';
import { GovernanceStore, MAX_STORED_TICK, type GovernanceDb } from '../../src/governance/store.js';
import { GovernanceEngine } from '../../src/governance/engine.js';
import { openProposal, commitBallot, revealBallot, type BallotBoxDeps } from '../../src/governance/ballot-box.js';
import { computeCommitHash } from '../../src/governance/commit-reveal.js';
import { GOVERNANCE_CONFIG } from '../../src/governance/config.js';
import { ticksRecorded } from '../../src/civic/upkeep-scanner.js';
import type { NousRegistry } from '../../src/registry/registry.js';
import type { LogosEngine } from '../../src/logos/engine.js';

const SEED = Number(process.env['PBT_SEED'] ?? Date.now() % 2147483647);
const RUNS = Number(process.env['PBT_RUNS'] ?? 10_000);
console.log(`[P-VOTEKEEP] seed=${SEED} runs=${RUNS}`);
const W = GOVERNANCE_CONFIG.revealWindowTicks;
const NONCE = 'cd'.repeat(16);
const VOTERS = ['did:noesis:ada', 'did:noesis:Ada', 'did:noesis:bo'];

type Row = Record<string, unknown>;

/** The two tables, with the statements GovernanceStore sends. They outlive every "boot". */
class FakeTables {
    proposals = new Map<string, Row>();
    ballots = new Map<string, Row>();
    /** Statements left to fail. */
    failing = 0;
    /** Statements yield to other work, so operations can overlap (off where overlap is not the subject). */
    latency = true;

    db(): GovernanceDb {
        const later = () => (this.latency ? new Promise<void>((r) => setImmediate(r)) : Promise.resolve());
        const hit = async () => {
            await later();
            if (this.failing > 0) { this.failing--; throw new Error('connection lost'); }
        };
        const tick = (v: unknown) => {
            if (!Number.isInteger(v) || (v as number) < 0 || (v as number) > MAX_STORED_TICK) {
                throw new Error(`ER_WARN_DATA_OUT_OF_RANGE: ${String(v)}`);
            }
            return v as number;
        };
        return {
            execute: async (sql, v = []) => {
                await hit();
                if (sql.includes('INSERT INTO governance_proposals')) {
                    this.proposals.set(`${v[0]}|${v[1]}`, {
                        grid_name: v[0], proposal_id: v[1], proposer_did: v[2], title_hash: v[3], body_text: v[4],
                        quorum_pct: v[5], supermajority_pct: v[6], deadline_tick: tick(v[7]), status: 'open',
                        outcome: null, opened_at_tick: tick(v[8]), tallied_at_tick: null,
                    });
                } else if (sql.includes('INSERT INTO governance_ballots')) {
                    const key = `${v[0]}|${v[1]}|${v[2]}`;
                    if (this.ballots.has(key)) throw Object.assign(new Error('dup'), { code: 'ER_DUP_ENTRY' });
                    this.ballots.set(key, {
                        grid_name: v[0], proposal_id: v[1], voter_did: v[2], commit_hash: v[3], revealed: 0,
                        choice: null, nonce: null, committed_tick: tick(v[4]), revealed_tick: null,
                    });
                } else if (sql.includes('UPDATE governance_ballots')) {
                    const row = this.ballots.get(`${v[3]}|${v[4]}|${v[5]}`);
                    if (row) Object.assign(row, { revealed: 1, choice: v[0], nonce: v[1], revealed_tick: tick(v[2]) });
                } else if (sql.includes('UPDATE governance_proposals')) {
                    const row = this.proposals.get(`${v[2]}|${v[3]}`);
                    if (row) Object.assign(row, { status: 'tallied', outcome: v[0], tallied_at_tick: tick(v[1]) });
                } else throw new Error(`unknown statement: ${sql}`);
            },
            query: async <T>(sql: string, v: unknown[] = []) => {
                await hit();
                const copy = (rows: Row[]) => rows.map((r) => ({ ...r })) as T[];
                const of = (m: Map<string, Row>) => [...m.values()].filter((r) => r['grid_name'] === v[0]);
                if (sql.includes('FROM governance_proposals')) {
                    return sql.includes("status = 'open'")
                        ? copy(of(this.proposals).filter((r) => r['status'] === 'open'))
                        : copy(of(this.proposals).filter((r) => r['proposal_id'] === v[1]));
                }
                let rows = of(this.ballots).filter((r) => r['proposal_id'] === v[1]);
                if (sql.includes('voter_did = ?')) rows = rows.filter((r) => r['voter_did'] === v[2]);
                if (sql.includes('revealed = 1')) rows = rows.filter((r) => r['revealed'] === 1);
                if (sql.includes('COUNT(*)')) return [{ cnt: rows.length }] as T[];
                return copy(rows);
            },
        };
    }
}

/** One Grid: its tables and audit chain persist; a boot has its own clock, store and engine. */
class Grid {
    readonly tables = new FakeTables();
    readonly audit = new AuditChain();
    tick = 0;
    base = 0;
    store!: GovernanceStore;
    engine!: GovernanceEngine;
    box!: BallotBoxDeps;

    constructor() { this.boot(); }

    /** What main.ts does at boot: the lifetime tick from the restored chain, a fresh store. */
    boot(): void {
        this.tick = 0;
        this.base = ticksRecorded(this.audit.all());
        const base = this.base;
        this.store = new GovernanceStore(this.tables.db(), 'g', () => base);
        // registry.count is far above the voters, so no vote passes: the tally's counts are the subject.
        const registry = { count: 1000, isTombstoned: () => false, get: () => ({ did: 'x' }) } as unknown as NousRegistry;
        this.engine = new GovernanceEngine(this.audit, this.store, registry, {} as LogosEngine);
        this.box = { audit: this.audit, store: this.store, registry: registry as never, currentTick: () => this.tick };
    }

    /** The launcher's tick: the clock advances, 'tick' is recorded, the sweep is started. */
    advance(by: number): void {
        for (let i = 0; i < by; i++) { this.tick++; this.audit.append('tick', 'system', { tick: this.tick }); }
    }

    sweep(): Promise<void> { return this.engine.onTickClosed(this.tick); }

    events(type: string, pid: string) {
        return this.audit.all().filter((e) => e.eventType === type && e.payload['proposal_id'] === pid);
    }
}

interface Model { id: string; opened: number; span: number; ballots: Map<string, number>; revealed: Set<string> }

type Act =
    | { t: 'open'; span: number }
    | { t: 'commit'; p: number; v: number }
    | { t: 'reveal'; p: number; v: number }
    | { t: 'sweep' };
type Step =
    | { t: 'batch'; acts: Act[] }
    | { t: 'tick'; by: number }
    | { t: 'restart' }
    | { t: 'fail'; after: number }
    /** run the clock to just past a proposal's deadline, then reveal and sweep at once */
    | { t: 'close'; p: number; voters: number[] };

const span = fc.constantFrom(1, 2, 5, W);
const act: fc.Arbitrary<Act> = fc.oneof(
    { weight: 2, arbitrary: fc.record({ t: fc.constant('open' as const), span }) },
    { weight: 4, arbitrary: fc.record({ t: fc.constant('commit' as const), p: fc.nat(2), v: fc.nat(2) }) },
    { weight: 4, arbitrary: fc.record({ t: fc.constant('reveal' as const), p: fc.nat(2), v: fc.nat(2) }) },
    { weight: 3, arbitrary: fc.constant({ t: 'sweep' as const }) },
);
const step: fc.Arbitrary<Step> = fc.oneof(
    { weight: 8, arbitrary: fc.record({ t: fc.constant('batch' as const), acts: fc.array(act, { minLength: 1, maxLength: 5 }) }) },
    { weight: 4, arbitrary: fc.record({ t: fc.constant('tick' as const), by: fc.constantFrom(1, 2, 4, W - 1, W, W + 1) }) },
    { weight: 2, arbitrary: fc.constant({ t: 'restart' as const }) },
    { weight: 1, arbitrary: fc.record({ t: fc.constant('fail' as const), after: fc.integer({ min: 1, max: 4 }) }) },
    { weight: 3, arbitrary: fc.record({ t: fc.constant('close' as const), p: fc.nat(2), voters: fc.array(fc.nat(2), { maxLength: 4 }) }) },
);

const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
afterAll(() => quiet.mockRestore());

describe('P-VOTEKEEP — votes survive a restart', () => {
    const seen = { restartsWithOpen: 0, tallies: 0, talliedAfterRestart: 0, overlapped: 0, failures: 0, reveals: 0 };

    it('keeps every vote, tallies on lifetime time, once, counting what was accepted', async () => {
        await fc.assert(fc.asyncProperty(fc.array(step, { minLength: 1, maxLength: 25 }), async (steps) => {
            const g = new Grid();
            const model: Model[] = [];
            let bootOfLast = 0;
            let boots = 0;
            const openedBoot = new Map<string, number>();
            const talliedSeen = new Set<string>();
            const life = () => g.base + g.tick;

            const run = async (a: Act): Promise<void> => {
                if (a.t === 'sweep') return g.sweep();
                try {
                    if (a.t === 'open') {
                        const opened = life();
                        const r = await openProposal(g.box, VOTERS[0]!, { body_text: 'a plan', deadline_tick: g.tick + a.span });
                        model.push({ id: r.proposal_id, opened, span: a.span, ballots: new Map(), revealed: new Set() });
                        openedBoot.set(r.proposal_id, boots);
                        return;
                    }
                    const m = model[a.p % Math.max(1, model.length)];
                    if (!m) return;
                    const voter = VOTERS[a.v]!;
                    if (a.t === 'commit') {
                        await commitBallot(g.box, voter, m.id, computeCommitHash('yes', NONCE, voter));
                        expect(m.ballots.has(voter), 'a second ballot was accepted').toBe(false);
                        m.ballots.set(voter, life());
                    } else {
                        await revealBallot(g.box, voter, m.id, 'yes', NONCE);
                        expect(m.revealed.has(voter), 'a second reveal was accepted').toBe(false);
                        m.revealed.add(voter);
                        seen.reveals++;
                    }
                } catch (e) {
                    // a refusal or a lost connection; anything accepted is recorded only on success
                    if ((e as Error).name === 'AssertionError') throw e;
                }
            };

            for (const s of steps) {
                if (s.t === 'tick') g.advance(s.by);
                else if (s.t === 'close') {
                    const m = model[s.p % Math.max(1, model.length)];
                    if (m) g.advance(Math.max(0, m.opened + m.span + 1 - life()));
                    await Promise.all([...s.voters.map((v) => run({ t: 'reveal', p: s.p, v })), run({ t: 'sweep' })]);
                }
                else if (s.t === 'fail') { g.tables.failing = s.after; seen.failures++; }
                else if (s.t === 'restart') {
                    if (model.some((m) => !g.events('proposal.tallied', m.id).length)) seen.restartsWithOpen++;
                    g.boot();
                    boots++;
                } else {
                    if (s.acts.length > 1) seen.overlapped++;
                    // a sweep never rejects, whatever the database does
                    await Promise.all(s.acts.map(run));
                }
                // injected failures last until one batch has met them
                if (s.t === 'batch') g.tables.failing = 0;

                // every step: what was accepted is there, reads in this boot's ticks, and agrees
                if (g.tables.failing > 0) continue;
                for (const m of model) {
                    const row = await g.store.getProposal(m.id);
                    expect(row, 'a proposal was lost').not.toBeNull();
                    // P-VOTEKEEP-02: the deadline is the same lifetime tick in every boot
                    expect(g.base + row!.deadline_tick).toBe(m.opened + m.span);
                    expect(g.base + row!.opened_at_tick).toBe(m.opened);
                    const committed = await g.store.getCommittedDidsForProposal(m.id);
                    expect(committed.sort()).toEqual([...m.ballots.keys()].sort());
                    const reveals = await g.store.getRevealsForProposal(m.id);
                    expect(reveals.map((r) => r.voter_did).sort()).toEqual([...m.revealed].sort());
                    for (const [v, at] of m.ballots) {
                        expect(g.base + (await g.store.getBallot(m.id, v))!.committed_tick).toBe(at);
                    }
                    // P-VOTEKEEP-03
                    const tallies = g.events('proposal.tallied', m.id);
                    expect(tallies.length).toBeLessThanOrEqual(1);
                    expect(tallies.length === 1).toBe(row!.status === 'tallied');
                    if (tallies.length === 1) {
                        const p = tallies[0]!.payload as { yes_count: number };
                        expect(p.yes_count).toBe(m.revealed.size);
                        const late = g.audit.all().filter((e) => e.id! > tallies[0]!.id! && e.eventType.startsWith('ballot.') && e.payload['proposal_id'] === m.id);
                        expect(late, 'a ballot event after the tally').toEqual([]);
                        // P-VOTEKEEP-02: never before the voting window has run
                        expect(g.base + row!.tallied_at_tick!).toBeGreaterThan(m.opened + m.span);
                        if (!talliedSeen.has(m.id)) {
                            talliedSeen.add(m.id);
                            seen.tallies++;
                            if (openedBoot.get(m.id)! < boots) seen.talliedAfterRestart++;
                        }
                    }
                }
                bootOfLast = boots;
            }

            // P-VOTEKEEP-02, P-VOTEKEEP-04: once the database answers and the time has run, a sweep tallies all
            g.tables.failing = 0;
            g.advance(2 * W + 1);
            await g.sweep();
            for (const m of model) {
                expect(g.events('proposal.tallied', m.id).length, `not tallied (boot ${bootOfLast})`).toBe(1);
            }
        }), { numRuns: RUNS, seed: SEED });

        // the run really reached the states the properties are about
        for (const [what, n] of Object.entries(seen)) expect(n, what).toBeGreaterThan(0);
        console.log('[P-VOTEKEEP] reached', JSON.stringify(seen));
    }, 900_000);

    it('keeps the voting window whole across any number of restarts', async () => {
        await fc.assert(fc.asyncProperty(
            fc.integer({ min: 1, max: 40 }),
            fc.array(fc.integer({ min: 0, max: 60 }), { maxLength: 6 }),
            async (span, boots) => {
                const g = new Grid();
                g.tables.latency = false;
                const { proposal_id: id } = await openProposal(g.box, VOTERS[0]!, { body_text: 'x', deadline_tick: span });
                await commitBallot(g.box, VOTERS[0]!, id, computeCommitHash('yes', NONCE, VOTERS[0]!));
                // `boots` are ticks run before each restart; then tick one by one until tallied
                let talliedAt: number | null = null;
                const one = async () => {
                    g.advance(1);
                    await g.sweep();
                    if (talliedAt === null && g.events('proposal.tallied', id).length) talliedAt = g.base + g.tick;
                };
                for (const ran of boots) { for (let i = 0; i < ran; i++) await one(); g.boot(); }
                while (talliedAt === null) await one();
                // unrevealed ballot: tallied at the first tick after deadline + window, in lifetime ticks
                expect(talliedAt).toBe(span + W + 1);
            },
        ), { numRuns: RUNS, seed: SEED });
    }, 900_000);

    it('accepts a deadline only if the table can hold its lifetime tick', async () => {
        await fc.assert(fc.asyncProperty(
            fc.nat(1_000_000),
            fc.oneof(
                fc.integer({ min: 1, max: 10_000 }),
                fc.integer({ min: MAX_STORED_TICK - 1_000_005, max: MAX_STORED_TICK + 5 }),
                fc.constantFrom(MAX_STORED_TICK, Number.MAX_SAFE_INTEGER),
            ),
            async (before, deadline) => {
                const g = new Grid();
                g.store = new GovernanceStore(g.tables.db(), 'g', () => before);
                const box = { ...g.box, store: g.store };
                const result = openProposal(box, VOTERS[0]!, { body_text: 'x', deadline_tick: deadline });
                if (before + deadline <= MAX_STORED_TICK) {
                    const { proposal_id } = await result;
                    expect((await g.store.getProposal(proposal_id))!.deadline_tick).toBe(deadline);
                } else {
                    await expect(result).rejects.toMatchObject({ code: 'invalid_deadline_tick', httpStatus: 400 });
                    expect(g.tables.proposals.size).toBe(0);
                    expect(g.audit.all()).toEqual([]);
                }
            },
        ), { numRuns: RUNS, seed: SEED });
    }, 900_000);

    it('keeps one ballot when two arrive at once, even past the store\'s own check', async () => {
        const g = new Grid();
        await g.store.insertProposal({
            proposal_id: 'p', proposer_did: VOTERS[0]!, title_hash: 'h', body_text: 'x',
            quorum_pct: 50, supermajority_pct: 67, deadline_tick: 5, opened_at_tick: 0,
        });
        const ballot = { proposal_id: 'p', voter_did: VOTERS[0]!, commit_hash: 'a'.repeat(64), committed_tick: 1 };
        const both = await Promise.allSettled([g.store.insertBallotCommit(ballot), g.store.insertBallotCommit(ballot)]);
        expect(both.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
        expect((both.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason)
            .toMatchObject({ code: 'duplicate_ballot', httpStatus: 409 });
    });
});

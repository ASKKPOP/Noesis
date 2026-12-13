/**
 * P-COURT-09, P-COURT-10, P-COURT-11 — atomic verdict tally faithfulness, cross-grid SQL
 * isolation, and SQL vote_deadline enforcement.
 *
 * Exercises the REAL CourtService + CourtStore over makePoliceDb() (with per-case FOR UPDATE
 * row-lock serialization and macrotask interleaving between SQL statements).
 *
 * Correctness-critical (Class A): 1,000 sequences × 10 seeds (FC_SEED printed; FC_RUNS to change).
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { createHash } from 'node:crypto';
import { AuditChain } from '../../src/audit/chain.js';
import { CourtService } from '../../src/court/court-service.js';
import { verdict, VOTE_WINDOW_TICKS, type CaseKind, type Vote } from '../../src/court/court-logic.js';
import type { CaseRow } from '../../src/court/court-store.js';
import { makePoliceDb, type PoliceDb } from '../helpers/police-db.js';

const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : 20261213;
const RUNS = Number(process.env.FC_RUNS ?? 1_000);
console.log(`[P-COURT-09..11] seed=${SEED} runs=${RUNS}`);

const sha = (s: string): string => createHash('sha256').update(s).digest('hex');
const NOUS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l'].map((x) => `did:civic:noesis:${x}`);
const CHG_ID = '55555550-5555-4555-8555-555555555555';
const APP_ID = '66666660-6666-4666-8666-666666666666';
const SAN_ID = '77777770-7777-4777-8777-777777777777';

interface CourtFixture {
    db: PoliceDb;
    audit: AuditChain;
    court: CourtService;
    foreignCourt: CourtService;
    clock: { t: number };
    caseId: string;
    caseRow: CaseRow;
    jurors: string[];
    deadline: number;
}

async function setupCase(kind: CaseKind, juryPoolCount = 7): Promise<CourtFixture> {
    const db = makePoliceDb();
    const citizens = NOUS.slice(0, Math.max(juryPoolCount, 5));
    for (const d of citizens) {
        db.seedCitizen(d, { grid: 'genesis' });
        db.existence.set(d, d.replace('did:civic:noesis:', 'did:noesis:nous:'));
    }
    const cmp = '22222220-2222-4222-8222-222222222222';
    const inv = '44444440-4444-4444-8444-444444444444';
    db.complaints.set(cmp, {
        complaint_id: cmp, grid_name: 'genesis',
        complainant_civic_did: NOUS[1], accused_civic_did: NOUS[0], status: 'investigating',
    });
    db.seedInvestigation({ investigation_id: inv, source_type: 'complaint', source_ref: cmp, grid: 'genesis' });
    db.seedCharge({
        charge_id: CHG_ID, accused: NOUS[0], sanction: 'freeze',
        status: kind === 'trial' ? 'filed' : 'executed', investigation_id: inv, grid: 'genesis',
    });
    if (kind === 'appeal') {
        db.sanctions.set(SAN_ID, {
            sanction_id: SAN_ID, grid_name: 'genesis', charge_id: CHG_ID,
            accused_civic_did: NOUS[0], sanction_type: 'freeze',
        });
        db.appeals.set(APP_ID, {
            appeal_id: APP_ID, grid_name: 'genesis', sanction_id: SAN_ID,
            appellant_civic_did: NOUS[0], status: 'pending',
        });
    }

    const audit = new AuditChain();
    const foreignAudit = new AuditChain();
    const clock = { t: 100 };
    let nonceN = 0;
    const court = new CourtService({
        pool: db.pool, audit, gridName: 'genesis', nowTick: () => clock.t,
        nonce: () => sha(`nonce-${nonceN++}`),
    });
    const foreignCourt = new CourtService({
        pool: db.pool, audit: foreignAudit, gridName: 'other-grid', nowTick: () => clock.t,
        nonce: () => sha(`foreign-nonce-${nonceN++}`),
    });

    const caseId = kind === 'trial'
        ? await court.openTrial(CHG_ID)
        : await court.openAppeal(APP_ID, CHG_ID);
    const caseRow = await court.store.getCase('genesis', caseId);
    if (!caseRow || caseRow.status !== 'voting' || caseRow.vote_deadline === null) {
        throw new Error('setupCase: expected voting case with deadline');
    }
    const jurors = (await court.store.jurors(caseId)).map((j) => j.juror_civic_did);
    return { db, audit, court, foreignCourt, clock, caseId, caseRow, jurors, deadline: Number(caseRow.vote_deadline) };
}

function committedVotes(db: PoliceDb, caseId: string): Vote[] {
    return [...db.jurors.values()]
        .filter((j) => j.case_id === caseId && j.vote !== null)
        .map((j) => j.vote as Vote);
}

describe('P-COURT-09..11 — atomic tally, cross-grid, deadline, and concurrency regressions', () => {
    it('P-COURT-09: concurrent juror vote and maybeDecide never drop an accepted vote from verdict tally', async () => {
        const f = await setupCase('trial', 5); // accused + complainant + 3 jurors
        expect(f.jurors).toHaveLength(3);

        // Two jurors vote: 1 guilty, 1 not_guilty
        expect(await f.court.vote(f.caseId, f.jurors[0], 'guilty')).toBe('accepted');
        expect(await f.court.vote(f.caseId, f.jurors[1], 'not_guilty')).toBe('accepted');

        // Race: third juror casts deciding 'guilty' vote at tick = deadline - 1 while
        // maybeDecide() races concurrently (with another maybeDecide() right behind it).
        f.clock.t = f.deadline - 1;
        const voteP = f.court.vote(f.caseId, f.jurors[2], 'guilty');
        const decide1P = f.court.maybeDecide(f.caseRow);
        const decide2P = f.court.maybeDecide(f.caseRow);
        const [voteRes, d1, d2] = await Promise.all([voteP, decide1P, decide2P]);

        expect(voteRes).toBe('accepted');
        // Ensure decided if both maybeDecide ran before vote committed
        if (!d1 && !d2) {
            expect(await f.court.maybeDecide(f.caseRow)).toBe(true);
        } else {
            expect(Number(d1) + Number(d2)).toBe(1);
        }

        const c = f.db.cases.get(f.caseId);
        expect(c?.status).toBe('decided');
        expect(c?.votes_cast).toBe(3);
        expect(c?.votes_for).toBe(2);
        expect(c?.outcome).toBe('convicted');

        const verdictEvents = f.audit.query({ eventType: 'court.verdict' });
        expect(verdictEvents).toHaveLength(1);
        expect(verdictEvents[0].payload).toMatchObject({
            case_id: f.caseId, cast: 3, votes_for: 2, outcome: 'convicted',
        });

        // Terminal immutability: subsequent decide() returns null and leaves row unchanged
        expect(await f.court.store.decide({ caseId: f.caseId, gridName: 'genesis', tick: f.deadline + 10 })).toBeNull();
        expect(f.db.cases.get(f.caseId)?.outcome).toBe('convicted');
        expect(f.db.cases.get(f.caseId)?.votes_cast).toBe(3);
    });

    it('P-COURT-09: racing castVote before deadline against decide at deadline serializes cleanly with zero lost votes', async () => {
        const f = await setupCase('trial', 5);
        expect(await f.court.vote(f.caseId, f.jurors[0], 'guilty')).toBe('accepted');
        expect(await f.court.vote(f.caseId, f.jurors[1], 'not_guilty')).toBe('accepted');

        // Start decide at deadline and castVote at deadline - 1 concurrently
        const [voteRes, decided] = await Promise.all([
            f.court.store.castVote('genesis', f.caseId, f.jurors[2], 'guilty', f.deadline - 1),
            f.court.store.decide({ caseId: f.caseId, gridName: 'genesis', tick: f.deadline }),
        ]);

        expect(decided).not.toBeNull();
        const votes = committedVotes(f.db, f.caseId);
        const expected = verdict('trial', votes);
        const c = f.db.cases.get(f.caseId);

        if (voteRes === 'accepted') {
            expect(votes).toHaveLength(3);
            expect(c?.votes_cast).toBe(3);
            expect(c?.votes_for).toBe(2);
            expect(c?.outcome).toBe('convicted');
        } else {
            expect(voteRes).toBe('not_voting');
            expect(votes).toHaveLength(2);
            expect(c?.votes_cast).toBe(2);
            expect(c?.votes_for).toBe(1);
            expect(c?.outcome).toBe('acquitted');
        }
        expect(c?.votes_cast).toBe(expected.cast);
        expect(c?.votes_for).toBe(expected.votesFor);
        expect(c?.outcome).toBe(expected.outcome);
    });

    it('P-COURT-10: cross-grid castVote and decide are rejected in SQL and leave target case untouched', async () => {
        const f = await setupCase('trial', 5);

        // Direct store calls with wrong gridName
        expect(await f.court.store.castVote('other-grid', f.caseId, f.jurors[0], 'guilty', f.clock.t)).toBe('unknown_case');
        expect(await f.court.store.decide({ caseId: f.caseId, gridName: 'other-grid', tick: f.deadline + 1 })).toBeNull();

        // Via foreign CourtService sharing the same pool
        expect(await f.foreignCourt.vote(f.caseId, f.jurors[0], 'guilty')).toBe('unknown_case');
        expect(await f.foreignCourt.maybeDecide(f.caseRow)).toBe(false);

        // Target case and juror are completely untouched
        expect(f.db.cases.get(f.caseId)?.status).toBe('voting');
        expect(f.db.jurors.get(`${f.caseId}|${f.jurors[0]}`)?.vote).toBeNull();
    });

    it('P-COURT-11: castVote rejects votes at or past vote_deadline in SQL', async () => {
        const f = await setupCase('trial', 5);

        // Exactly at deadline → rejected
        expect(await f.court.store.castVote('genesis', f.caseId, f.jurors[0], 'guilty', f.deadline)).toBe('not_voting');
        // After deadline → rejected
        expect(await f.court.store.castVote('genesis', f.caseId, f.jurors[0], 'guilty', f.deadline + 5)).toBe('not_voting');
        expect(f.db.jurors.get(`${f.caseId}|${f.jurors[0]}`)?.vote).toBeNull();

        // Strictly before deadline → accepted
        expect(await f.court.store.castVote('genesis', f.caseId, f.jurors[0], 'guilty', f.deadline - 1)).toBe('accepted');
        expect(f.db.jurors.get(`${f.caseId}|${f.jurors[0]}`)?.vote).toBe('guilty');
    });

    it('preserves quorum, supermajority, and appeal tie semantics inside transactional decide()', async () => {
        // Trial: below quorum (2 of 3 voted guilty, deadline elapsed) → acquitted
        const t1 = await setupCase('trial', 5);
        expect(await t1.court.vote(t1.caseId, t1.jurors[0], 'guilty')).toBe('accepted');
        expect(await t1.court.vote(t1.caseId, t1.jurors[1], 'guilty')).toBe('accepted');
        t1.clock.t = t1.deadline;
        expect(await t1.court.maybeDecide(t1.caseRow)).toBe(true);
        expect(t1.db.cases.get(t1.caseId)).toMatchObject({ status: 'decided', outcome: 'acquitted', votes_cast: 2, votes_for: 2 });

        // Appeal: 4 votes, 2 overturn / 2 uphold (exact 1/2 tie) → overturned
        const a1 = await setupCase('appeal', 9); // 7 jurors
        expect(a1.jurors).toHaveLength(7);
        expect(await a1.court.vote(a1.caseId, a1.jurors[0], 'overturn')).toBe('accepted');
        expect(await a1.court.vote(a1.caseId, a1.jurors[1], 'overturn')).toBe('accepted');
        expect(await a1.court.vote(a1.caseId, a1.jurors[2], 'uphold')).toBe('accepted');
        expect(await a1.court.vote(a1.caseId, a1.jurors[3], 'uphold')).toBe('accepted');
        a1.clock.t = a1.deadline;
        expect(await a1.court.maybeDecide(a1.caseRow)).toBe(true);
        expect(a1.db.cases.get(a1.caseId)).toMatchObject({ status: 'decided', outcome: 'overturned', votes_cast: 4, votes_for: 2 });
    });
});

type Step =
    | { t: 'vote'; jurorIdx: number; forSide: boolean; foreign: boolean }
    | { t: 'race'; jurorIndices: number[]; forSides: boolean[]; jumpToDeadline: boolean; foreignDecide: boolean; decideFirst: boolean }
    | { t: 'tick'; delta: number }
    | { t: 'decide'; foreign: boolean }
    | { t: 'late_vote'; jurorIdx: number; forSide: boolean; atOffset: number };

const stepArb: fc.Arbitrary<Step> = fc.oneof(
    {
        arbitrary: fc.record({
            t: fc.constant('vote' as const),
            jurorIdx: fc.integer({ min: 0, max: 7 }),
            forSide: fc.boolean(),
            foreign: fc.oneof({ arbitrary: fc.constant(false), weight: 5 }, { arbitrary: fc.constant(true), weight: 1 }),
        }),
        weight: 5,
    },
    {
        arbitrary: fc.record({
            t: fc.constant('race' as const),
            jurorIndices: fc.array(fc.integer({ min: 0, max: 6 }), { minLength: 1, maxLength: 3 }),
            forSides: fc.array(fc.boolean(), { minLength: 3, maxLength: 3 }),
            jumpToDeadline: fc.boolean(),
            foreignDecide: fc.boolean(),
            decideFirst: fc.boolean(),
        }),
        weight: 6,
    },
    {
        arbitrary: fc.record({
            t: fc.constant('tick' as const),
            delta: fc.integer({ min: 1, max: VOTE_WINDOW_TICKS }),
        }),
        weight: 2,
    },
    {
        arbitrary: fc.record({
            t: fc.constant('decide' as const),
            foreign: fc.oneof({ arbitrary: fc.constant(false), weight: 4 }, { arbitrary: fc.constant(true), weight: 1 }),
        }),
        weight: 3,
    },
    {
        arbitrary: fc.record({
            t: fc.constant('late_vote' as const),
            jurorIdx: fc.integer({ min: 0, max: 6 }),
            forSide: fc.boolean(),
            atOffset: fc.integer({ min: 0, max: 10 }),
        }),
        weight: 2,
    },
);

describe('P-COURT-09..11 — stateful concurrent verdict tally PBT', () => {
    it('no accepted vote is ever lost, verdicts match locked tallies, terminal verdicts are immutable, and SQL guards hold', async () => {
        const seen = {
            accepted: 0,
            rejectedDeadline: 0,
            rejectedDecided: 0,
            rejectedCrossGrid: 0,
            decidedEarly: 0,
            decidedAtDeadline: 0,
            convicted: 0,
            acquitted: 0,
            overturned: 0,
            upheld: 0,
            racedVoteWon: 0,
            racedDecideWon: 0,
        };

        await fc.assert(
            fc.asyncProperty(
                fc.constantFrom<CaseKind>('trial', 'appeal'),
                fc.integer({ min: 5, max: 9 }),
                fc.array(stepArb, { minLength: 3, maxLength: 12 }),
                async (kind, poolSize, steps) => {
                    const f = await setupCase(kind, poolSize);
                    const voteOf = (forSide: boolean): Vote =>
                        kind === 'trial' ? (forSide ? 'guilty' : 'not_guilty') : (forSide ? 'overturn' : 'uphold');

                    const acceptedByJuror = new Map<string, Vote>();
                    let frozenDecided: {
                        outcome: unknown;
                        votes_cast: unknown;
                        votes_for: unknown;
                        decided_tick: unknown;
                        jurorVotes: [string, unknown][];
                    } | null = null;

                    const checkInvariants = () => {
                        const c = f.db.cases.get(f.caseId);
                        expect(c).toBeDefined();
                        const jurorRows = [...f.db.jurors.values()]
                            .filter((j) => j.case_id === f.caseId)
                            .sort((a, b) => String(a.juror_civic_did).localeCompare(String(b.juror_civic_did)));

                        // P-COURT-09b: every accepted vote is stored faithfully in court_jurors
                        for (const [did, v] of acceptedByJuror) {
                            const row = f.db.jurors.get(`${f.caseId}|${did}`);
                            expect(row?.vote).toBe(v);
                            // P-COURT-11: every accepted vote was cast strictly before vote_deadline
                            expect(Number(row?.voted_tick)).toBeLessThan(f.deadline);
                        }

                        // Every stored juror vote must have been accepted
                        const storedVotes = jurorRows.filter((j) => j.vote !== null);
                        expect(storedVotes).toHaveLength(acceptedByJuror.size);

                        const verdictEvents = f.audit.query({ eventType: 'court.verdict' });
                        if (c?.status === 'decided') {
                            // P-COURT-09a: verdict tally & outcome match locked juror rows 1-to-1
                            const votes = storedVotes.map((j) => j.vote as Vote);
                            const expected = verdict(kind, votes);
                            expect(c.votes_cast).toBe(expected.cast);
                            expect(c.votes_for).toBe(expected.votesFor);
                            expect(c.outcome).toBe(expected.outcome);
                            expect(verdictEvents).toHaveLength(1);
                            expect(verdictEvents[0].payload).toMatchObject({
                                case_id: f.caseId,
                                cast: expected.cast,
                                votes_for: expected.votesFor,
                                outcome: expected.outcome,
                                jury_size: f.jurors.length,
                            });

                            const snap = {
                                outcome: c.outcome,
                                votes_cast: c.votes_cast,
                                votes_for: c.votes_for,
                                decided_tick: c.decided_tick,
                                jurorVotes: jurorRows.map((j): [string, unknown] => [String(j.juror_civic_did), j.vote]),
                            };
                            if (frozenDecided === null) {
                                frozenDecided = snap;
                                if (Number(c.decided_tick) < f.deadline) seen.decidedEarly++;
                                else seen.decidedAtDeadline++;
                                if (c.outcome === 'convicted') seen.convicted++;
                                else if (c.outcome === 'acquitted') seen.acquitted++;
                                else if (c.outcome === 'overturned') seen.overturned++;
                                else if (c.outcome === 'upheld') seen.upheld++;
                            } else {
                                // P-COURT-09c: terminal immutability
                                expect(snap).toEqual(frozenDecided);
                            }
                        } else {
                            expect(verdictEvents).toHaveLength(0);
                        }
                    };

                    for (const s of steps) {
                        if (s.t === 'vote') {
                            const did = f.jurors[s.jurorIdx % f.jurors.length];
                            const v = voteOf(s.forSide);
                            if (s.foreign) {
                                const res = await f.court.store.castVote('other-grid', f.caseId, did, v, f.clock.t);
                                expect(res).toBe('unknown_case');
                                seen.rejectedCrossGrid++;
                            } else {
                                const wasDecided = f.db.cases.get(f.caseId)?.status === 'decided';
                                const res = await f.court.vote(f.caseId, did, v);
                                if (res === 'accepted') {
                                    expect(wasDecided).toBe(false);
                                    expect(f.clock.t).toBeLessThan(f.deadline);
                                    acceptedByJuror.set(did, v);
                                    seen.accepted++;
                                } else if (wasDecided && res === 'not_voting') {
                                    seen.rejectedDecided++;
                                } else if (f.clock.t >= f.deadline && res === 'not_voting') {
                                    seen.rejectedDeadline++;
                                }
                            }
                        } else if (s.t === 'race') {
                            const voteTick = f.clock.t;
                            if (s.jumpToDeadline && f.clock.t < f.deadline) {
                                f.clock.t = f.deadline;
                            }
                            const uniqueJurors = [...new Set(s.jurorIndices.map((idx) => f.jurors[idx % f.jurors.length]))];
                            const makeVotes = () => uniqueJurors.map((did, i) => {
                                const v = voteOf(s.forSides[i % s.forSides.length]);
                                // Cast at voteTick (possibly before deadline) racing against decide at f.clock.t (possibly at deadline)
                                return f.court.store.castVote('genesis', f.caseId, did, v, voteTick).then((res) => ({ did, v, res }));
                            });
                            const makeDecides = () => [
                                f.court.maybeDecide(f.caseRow),
                                f.court.maybeDecide(f.caseRow),
                                ...(s.foreignDecide ? [f.foreignCourt.maybeDecide(f.caseRow)] : []),
                            ];
                            let voteResults: { did: string; v: Vote; res: string }[];
                            let decideResults: boolean[];
                            if (s.decideFirst) {
                                const dP = Promise.all(makeDecides());
                                const vP = Promise.all(makeVotes());
                                [decideResults, voteResults] = await Promise.all([dP, vP]);
                            } else {
                                const vP = Promise.all(makeVotes());
                                const dP = Promise.all(makeDecides());
                                [voteResults, decideResults] = await Promise.all([vP, dP]);
                            }
                            if (s.foreignDecide) {
                                expect(decideResults[2]).toBe(false);
                                seen.rejectedCrossGrid++;
                            }
                            const decideWon = decideResults[0] || decideResults[1];
                            expect(Number(decideResults[0]) + Number(decideResults[1])).toBeLessThanOrEqual(1);
                            for (const { did, v, res } of voteResults) {
                                if (res === 'accepted') {
                                    expect(voteTick).toBeLessThan(f.deadline);
                                    acceptedByJuror.set(did, v);
                                    seen.accepted++;
                                    if (decideWon) seen.racedVoteWon++;
                                } else if (res === 'not_voting') {
                                    if (decideWon && voteTick < f.deadline) seen.racedDecideWon++;
                                    if (voteTick >= f.deadline) seen.rejectedDeadline++;
                                    else seen.rejectedDecided++;
                                }
                            }
                        } else if (s.t === 'tick') {
                            f.clock.t += s.delta;
                        } else if (s.t === 'decide') {
                            if (s.foreign) {
                                expect(await f.court.store.decide({ caseId: f.caseId, gridName: 'other-grid', tick: f.clock.t })).toBeNull();
                                seen.rejectedCrossGrid++;
                            } else {
                                await f.court.maybeDecide(f.caseRow);
                            }
                        } else if (s.t === 'late_vote') {
                            const did = f.jurors[s.jurorIdx % f.jurors.length];
                            const v = voteOf(s.forSide);
                            const res = await f.court.store.castVote('genesis', f.caseId, did, v, f.deadline + s.atOffset);
                            expect(res).toBe('not_voting');
                            seen.rejectedDeadline++;
                        }
                        checkInvariants();
                    }
                },
            ),
            { seed: SEED, numRuns: RUNS },
        );

        console.log(`[P-COURT-09..11] reached: ${JSON.stringify(seen)}`);
        for (const [k, n] of Object.entries(seen)) {
            expect(n, `coverage counter ${k} never reached`).toBeGreaterThan(0);
        }
    }, 120_000);
});

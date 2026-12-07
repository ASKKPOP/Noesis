/**
 * Real-MySQL gate for votes that survive a restart (P-VOTEKEEP-01..04).
 *
 * The property tests run GovernanceStore over a fake database. Only a real server shows what its
 * statements do (a second ballot refused by the key, ids compared byte for byte, lifetime ticks in
 * INT UNSIGNED columns) — and only the real app shows that a Grid which stops and starts again
 * still holds the open vote and tallies it on time.
 * Run after the migration chain (check-migrations-real-mysql.ts; same env variables).
 *
 * Usage (CI: .github/workflows/real-mysql-migrations.yml):
 *   cd grid && npx tsx scripts/check-governance-real-mysql.ts
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseConnection } from '../src/db/connection.js';
import { GovernanceStore, MAX_STORED_TICK } from '../src/governance/store.js';
import { openProposal, commitBallot, revealBallot, type BallotBoxDeps } from '../src/governance/ballot-box.js';
import { computeCommitHash } from '../src/governance/commit-reveal.js';
import { Reviewer } from '../src/review/Reviewer.js';
import { createGridApp, type GridApp } from '../src/main.js';
import { GENESIS_CONFIG } from '../src/genesis/presets.js';
import { _resetPolisOverrides, getUpkeepRateBps } from '../src/civic/founding-law.js';
import { appendLawTriggered } from '../src/governance/appendLawTriggered.js';
import type { Law } from '../src/logos/types.js';

const TAG = '[check-governance-real-mysql]';
const NONCE = 'ab'.repeat(16);
const dbConfig = {
    host:     process.env['MYSQL_HOST']     ?? '127.0.0.1',
    port:     parseInt(process.env['MYSQL_PORT'] ?? '3306', 10),
    user:     process.env['MYSQL_USER']     ?? 'root',
    password: process.env['MYSQL_PASSWORD'] ?? 'root',
    database: process.env['MYSQL_DATABASE'] ?? 'noesis_grid',
};

async function until(what: string, ok: () => Promise<boolean>): Promise<void> {
    for (let i = 0; i < 200; i++) {
        if (await ok()) return;
        await new Promise((r) => setTimeout(r, 50));
    }
    assert.fail(`timed out waiting for ${what}`);
}

async function storeChecks(db: DatabaseConnection): Promise<void> {
    const G = `votes_${Date.now().toString(36)}`;   // a Grid of its own: a re-run starts clean
    let before = 1000;
    const store = new GovernanceStore(db, G, () => before);
    const proposal = (id: string, deadline: number, opened = 5) => ({
        proposal_id: id, proposer_did: 'did:noesis:ada', title_hash: 'h'.repeat(32), body_text: 'a plan 🌍 "quoted"',
        quorum_pct: 50, supermajority_pct: 67, deadline_tick: deadline, opened_at_tick: opened,
    });
    const id = randomUUID();
    await store.insertProposal(proposal(id, 20));
    const [raw] = await db.query<{ deadline_tick: number; opened_at_tick: number }>(
        'SELECT deadline_tick, opened_at_tick FROM governance_proposals WHERE grid_name = ? AND proposal_id = ?', [G, id]);
    assert.deepEqual([raw!.deadline_tick, raw!.opened_at_tick], [1020, 1005]);
    before = 1012;                                     // a later boot
    const read = (await store.getProposal(id))!;
    assert.deepEqual([read.deadline_tick, read.opened_at_tick, read.body_text, read.status], [8, -7, 'a plan 🌍 "quoted"', 'open']);
    console.log(`${TAG} 1/5 ticks are stored as lifetime ticks and read in this boot's ticks`);

    const ballot = { proposal_id: id, voter_did: 'did:noesis:ada', commit_hash: 'a'.repeat(64), committed_tick: 2 };
    const both = await Promise.allSettled([store.insertBallotCommit(ballot), store.insertBallotCommit(ballot)]);
    assert.deepEqual(both.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
    assert.equal((both.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason.code, 'duplicate_ballot');
    console.log(`${TAG} 2/5 of two ballots sent at once one is kept, the other is duplicate_ballot`);

    await store.insertBallotCommit({ ...ballot, voter_did: 'did:noesis:Ada' });
    assert.equal((await store.getCommittedDidsForProposal(id)).length, 2);
    assert.equal(await store.getProposal(id.toUpperCase()), null);
    assert.equal(await store.ballotExists(id, 'did:noesis:ADA'), false);
    console.log(`${TAG} 3/5 ids and DIDs compare byte for byte`);

    await assert.rejects(store.insertProposal(proposal(randomUUID(), MAX_STORED_TICK - before + 1)), { code: 'invalid_deadline_tick' });
    const edge = randomUUID();
    await store.insertProposal(proposal(edge, MAX_STORED_TICK - before));
    assert.equal((await store.getProposal(edge))!.deadline_tick, MAX_STORED_TICK - before);
    console.log(`${TAG} 4/5 the largest tick the column holds is stored; one more is refused`);

    await store.updateBallotReveal({ proposal_id: id, voter_did: 'did:noesis:ada', choice: 'yes', nonce: NONCE, revealed_tick: 9 });
    const [reveal] = await store.getRevealsForProposal(id);
    assert.deepEqual([reveal!.voter_did, reveal!.choice, reveal!.nonce, reveal!.revealed_tick, reveal!.revealed], ['did:noesis:ada', 'yes', NONCE, 9, 1]);
    await store.updateProposalTallied({ proposal_id: id, outcome: 'rejected', tallied_at_tick: 10 });
    const done = (await store.getProposal(id))!;
    assert.deepEqual([done.status, done.outcome, done.tallied_at_tick], ['tallied', 'rejected', 10]);
    assert.deepEqual((await store.getOpenProposals()).map((p) => p.proposal_id), [edge]);
    console.log(`${TAG} 5/5 a reveal and a tally are written and read back`);
}

/** The real app, stopped and started twice in the middle of one vote. */
async function restartChecks(db: DatabaseConnection): Promise<void> {
    const gridName = `restart_${Date.now().toString(36)}`;
    // three boots in one process stand in for three processes: the reviewer is one per process
    const boot = () => {
        Reviewer.resetForTesting();
        return createGridApp({ genesisConfig: { ...GENESIS_CONFIG, gridName }, port: 0, db: dbConfig });
    };
    const box = (app: GridApp): BallotBoxDeps => ({
        audit: app.launcher.audit, store: app.launcher.governanceStore, registry: app.launcher.registry,
        currentTick: () => app.launcher.clock.state.tick,
    });
    const advance = (app: GridApp, n: number) => { for (let i = 0; i < n; i++) app.launcher.clock.advance(); };
    // the audit chain is written behind the caller's back: wait for it before stopping
    const stop = async (app: GridApp) => {
        const length = app.launcher.audit.all().length;
        await until('the audit chain to be written', async () => {
            const [row] = await db.query<{ n: number }>('SELECT COUNT(*) AS n FROM audit_trail WHERE grid_name = ?', [gridName]);
            return Number(row!.n) >= length;
        });
        await app.stop();
    };

    const first = await boot();
    const [ada, bo] = [...first.launcher.registry.active()].map((r) => r.did);
    assert.ok(ada && bo, 'the Grid seeds at least two Nous');
    advance(first, 3);
    const { proposal_id: id } = await openProposal(box(first), ada, { body_text: 'Open a second library.', deadline_tick: 13 });
    await commitBallot(box(first), ada, id, computeCommitHash('yes', NONCE, ada));
    await stop(first);

    const second = await boot();
    assert.equal(second.launcher.clock.state.tick, 0, 'the Grid clock restarts from 0');
    const open = await second.launcher.governanceStore.getOpenProposals();
    assert.deepEqual(open.map((p) => [p.proposal_id, p.deadline_tick, p.opened_at_tick]), [[id, 10, 0]]);
    assert.deepEqual(await second.launcher.governanceStore.getCommittedDidsForProposal(id), [ada]);
    console.log(`${TAG} restart 1: the open proposal and its ballot are there; 10 ticks remain, as before`);

    advance(second, 10);                                   // the deadline tick itself still takes ballots
    await commitBallot(box(second), bo, id, computeCommitHash('no', NONCE, bo));
    advance(second, 1);
    await revealBallot(box(second), ada, id, 'yes', NONCE);
    await assert.rejects(commitBallot(box(second), bo, id, 'a'.repeat(64)), { code: 'deadline_passed' });
    await stop(second);

    const third = await boot();
    await revealBallot(box(third), bo, id, 'no', NONCE);
    advance(third, 1);                                     // every ballot revealed: the sweep tallies
    await until('the tally', async () => (await third.launcher.governanceStore.getProposal(id))!.status === 'tallied');
    const tallied = third.launcher.audit.all().filter((e) => e.eventType === 'proposal.tallied');
    assert.equal(tallied.length, 1);
    assert.deepEqual([tallied[0]!.payload['yes_count'], tallied[0]!.payload['no_count']], [1, 1]);
    assert.deepEqual(await third.launcher.governanceStore.getOpenProposals(), []);
    console.log(`${TAG} restart 2: both ballots (cast in two earlier boots) are counted once, on time`);
    await stop(third);
}

/** D-LAW-01 / P-LAWKEEP: a law enacted, amended or repealed is the same law after the Grid stops and starts. */
async function lawChecks(db: DatabaseConnection): Promise<void> {
    const gridName = `laws_${Date.now().toString(36)}`;
    const boot = (laws = GENESIS_CONFIG.laws) => {
        Reviewer.resetForTesting();
        return createGridApp({ genesisConfig: { ...GENESIS_CONFIG, gridName, laws }, port: 0, db: dbConfig });
    };
    const voted: Law = {
        id: 'Library-Hours', title: 'Open late "🌍"', description: 'The library opens until 22:00.', severity: 'info', status: 'active',
        ruleLogic: { condition: { type: 'true' }, action: 'warn', sanction_on_violation: 'none' },
    } as Law;

    const first = await boot();
    const founding = first.launcher.logos.activeLaws().map((l) => l.id);
    assert.ok(founding.length >= 2, 'the Grid has founding laws');
    await appendLawTriggered(first.launcher.audit, { law: voted, proposalId: randomUUID(), enacted_by: 'collective', currentTick: 1, logos: first.launcher.logos });
    await first.launcher.logos.amend(founding[0]!, { severity: 'major' });
    await first.launcher.logos.repeal(founding[1]!);
    await first.stop();

    const second = await boot();
    assert.deepEqual(second.launcher.logos.getLaw('Library-Hours'), voted, 'the law passed by vote is back, byte for byte');
    assert.equal(second.launcher.logos.getLaw('library-hours'), undefined, 'ids are compared byte for byte');
    assert.equal(second.launcher.logos.getLaw(founding[0]!)?.severity, 'major', 'the amendment is kept');
    assert.equal(second.launcher.logos.getLaw(founding[1]!), undefined, 'a repealed founding law is not brought back by the config');
    // enact it again after the restart: the row is updated, not duplicated
    await second.launcher.logos.enact({ ...voted, title: 'Open later' });
    await second.stop();
    const [row] = await db.query<{ n: number }>('SELECT COUNT(*) AS n FROM grid_laws WHERE grid_name = ?', [gridName]);
    assert.equal(Number(row!.n), 3, 'one row per law changed: voted, amended, repealed');

    const third = await boot();
    assert.equal(third.launcher.logos.getLaw('Library-Hours')?.title, 'Open later');
    // a law the database cannot take is not made: the table is gone for a moment
    await db.execute('RENAME TABLE grid_laws TO grid_laws_away');
    try {
        await assert.rejects(third.launcher.logos.enact({ ...voted, id: 'Not-Stored' }));
        assert.equal(third.launcher.logos.getLaw('Not-Stored'), undefined, 'a law that was not stored is not in force');
    } finally {
        await db.execute('RENAME TABLE grid_laws_away TO grid_laws');
    }
    await third.stop();
    console.log(`${TAG} laws: enacted, amended and repealed laws are the same after two restarts; an unsaved law is refused`);

    // D-LAW-02: the config is edited after the amendment and the repeal: the edit wins, and stays
    const edited = GENESIS_CONFIG.laws.map((l) => ({ ...l, description: `${l.description} (edited)` }));
    const fourth = await boot(edited);
    for (const id of [founding[0]!, founding[1]!]) {
        assert.deepEqual(fourth.launcher.logos.getLaw(id), edited.find((l) => l.id === id), `the edited ${id} is in force`);
    }
    assert.equal(fourth.launcher.logos.getLaw('Library-Hours')?.title, 'Open later', 'a voted law is not touched by a config edit');
    await fourth.stop();
    const fifth = await boot();
    assert.equal(fifth.launcher.logos.getLaw(founding[0]!)?.severity, GENESIS_CONFIG.laws.find((l) => l.id === founding[0])!.severity, 'undoing the edit does not bring the old amendment back');
    await fifth.launcher.logos.amend(founding[0]!, { severity: 'major' });
    await fifth.stop();
    const sixth = await boot();
    assert.equal(sixth.launcher.logos.getLaw(founding[0]!)?.severity, 'major', 'a change made after the edit is kept');
    await sixth.stop();
    console.log(`${TAG} laws: a config edit wins over earlier stored changes, and later changes are kept`);
}

/** A rate set by a real vote is in force after a restart, and the vote's record is stored. */
async function constantChecks(db: DatabaseConnection): Promise<void> {
    const gridName = `rates_${Date.now().toString(36)}`;
    const boot = () => {
        Reviewer.resetForTesting();
        _resetPolisOverrides();
        return createGridApp({ genesisConfig: { ...GENESIS_CONFIG, gridName }, port: 0, db: dbConfig });
    };
    const first = await boot();
    const box: BallotBoxDeps = {
        audit: first.launcher.audit, store: first.launcher.governanceStore, registry: first.launcher.registry,
        currentTick: () => first.launcher.clock.state.tick,
    };
    const voters = [...first.launcher.registry.active()].map((r) => r.did);
    const { proposal_id } = await openProposal(box, voters[0]!, {
        body_text: JSON.stringify({ action: 'amend_law', key: 'UPKEEP_RATE_BPS', value: 321 }), deadline_tick: 3,
    });
    for (const did of voters) await commitBallot(box, did, proposal_id, computeCommitHash('yes', NONCE, did));
    for (let i = 0; i < 4; i++) first.launcher.clock.advance();
    for (const did of voters) await revealBallot(box, did, proposal_id, 'yes', NONCE);
    first.launcher.clock.advance();
    await until('the voted rate to be stored', async () => {
        const [row] = await db.query<{ n: number }>('SELECT COUNT(*) AS n FROM grid_polis_constants WHERE grid_name = ?', [gridName]);
        return Number(row!.n) === 1;
    });
    await until('the whole audit chain to be stored', async () => {
        const [row] = await db.query<{ n: number }>('SELECT COUNT(*) AS n FROM audit_trail WHERE grid_name = ?', [gridName]);
        return Number(row!.n) >= first.launcher.audit.all().length;
    });
    await first.stop();

    const second = await boot();
    assert.equal(getUpkeepRateBps(), 321, 'the voted rate is in force');
    assert.equal(second.launcher.audit.verify().valid, true, 'the stored audit chain has no hole');
    const record = second.launcher.audit.all().find((e) => e.eventType === 'law.triggered');
    assert.equal(record?.actorDid, proposal_id, 'a bill with no id is recorded under its proposal');
    await second.stop();
    console.log(`${TAG} constants: a voted rate is in force after a restart and the audit chain verifies`);
}

async function main(): Promise<void> {
    process.env['GRID_KEYS_DIR'] ??= join(mkdtempSync(join(tmpdir(), 'votekeep-keys-')), 'keys');
    const db = new DatabaseConnection(dbConfig);
    try {
        await storeChecks(db);
        await restartChecks(db);
        await lawChecks(db);
        await constantChecks(db);
        console.log(`${TAG} OK`);
    } finally {
        await db.close();
    }
}

main().then(() => process.exit(0), (err) => { console.error(`${TAG} FAILED`, err); process.exit(1); });

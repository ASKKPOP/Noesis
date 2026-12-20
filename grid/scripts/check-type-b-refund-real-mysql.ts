/** P-GOALBOND-01/02 — verify Type B eligibility and atomic settlement on real InnoDB. */
import { duringPendingExile } from './check-configured-exile-fixture.js';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import mysql from 'mysql2/promise';
import { AuditChain } from '../src/audit/chain.js';
import { MIGRATIONS } from '../src/db/schema.js';
import { REFUND_ELIGIBLE_TICKS } from '../src/typeb/registry-types.js';
import { DUE_PERIOD_TICKS } from '../src/economy/civic-due-driver.js';
import { authoritativeCivicMinimums } from '../src/typeb/bond-eligibility.js';
import { MessageQueueStore } from '../src/civic-presence/message-queue-store.js';
import { TypeBRegistryStore } from '../src/typeb/type-b-registry-store.js';

const cfg = {
    host: process.env.MYSQL_HOST ?? '127.0.0.1',
    port: Number(process.env.MYSQL_PORT ?? 3306),
    user: process.env.MYSQL_USER ?? 'root',
    password: process.env.MYSQL_PASSWORD ?? '',
};
const db = `noesis_bond_it_${process.pid}_${Date.now()}`;
const grid = 'genesis';
const sponsor = 'did:civic:noesis:bond-it-sponsor';
const tick = REFUND_ELIGIBLE_TICKS + 10;

async function main(): Promise<void> {
    const admin = await mysql.createConnection(cfg);
    try {
        await admin.query(`CREATE DATABASE \`${db}\``);
        const pool = mysql.createPool({ ...cfg, database: db, connectionLimit: 8 });
        try {
            // Use the actual production table definitions; v35's grid_config seed is unrelated.
            const ddl35 = MIGRATIONS.find((m) => m.version === 35)!.up.split(';')[0]!;
            await pool.query(ddl35);
            for (const version of [23, 30, 31, 45, 46, 49, 58, 59, 66, 70, 82, 90, 120, 124]) {
                for (const statement of MIGRATIONS.find((m) => m.version === version)!.up.split(';').map((s) => s.trim()).filter(Boolean)) await pool.query(statement);
            }
            // Migration 83's production schema/index; its legacy police backfill
            // is irrelevant to a fresh isolated bond fixture with no sanctions.
            const standingDdl=MIGRATIONS.find(m=>m.version===83)!.up.split(';').slice(0,2);
            for(const statement of standingDdl)await pool.query(statement.trim());
            await pool.query(`INSERT INTO civic_treasury (grid_name, balance_wei) VALUES (?, 2000)`, [grid]);
            await pool.query(`INSERT INTO nous_accounts (grid_name, civic_did, balance_wei, created_at, updated_at) VALUES (?, ?, 100, 0, 0)`, [grid, sponsor]);
            const seed = (id: string, bond: number, existence = `did:noesis:nous:typeb:${id}`) => pool.query(
                `INSERT INTO type_b_registry (grid_name, request_id, ceremony, status, type_b_did, sponsor_did, purpose, bond_amount, filed_tick, eligible_tick)
                 VALUES (?, ?, 'beta', 'issued', ?, ?, 'test', ?, 0, 1)`,
                [grid, id, existence, sponsor, bond]);
            const state = async (id: string) => {
                const [rows] = await pool.query<mysql.RowDataPacket[]>(
                    `SELECT r.bond_amount, t.balance_wei AS treasury, a.balance_wei AS sponsor
                       FROM type_b_registry r JOIN civic_treasury t USING (grid_name)
                       JOIN nous_accounts a ON a.grid_name = r.grid_name AND a.civic_did = r.sponsor_did
                      WHERE r.grid_name = ? AND r.request_id = ?`, [grid, id]);
                return [BigInt(rows[0]!.bond_amount), BigInt(rows[0]!.treasury), BigInt(rows[0]!.sponsor)];
            };
            const args = (requestId: string) => ({ gridName: grid, requestId, tick, callerDid: sponsor, callerTier: 'civic_member' });
            const audit = new AuditChain();
            const noEvidence = new TypeBRegistryStore(pool, audit);
            const trustedFixture = new TypeBRegistryStore(pool, audit, async () => 'met');
            await seed('unknown', 1000);
            const legacyArgs = { ...args('unknown'), meetsMinimums: true, settleTreasury: false };
            assert.deepEqual(await noEvidence.refundBond(legacyArgs), { ok: false, reason: 'eligibility_unverified' });
            assert.deepEqual(await state('unknown'), [1000n, 2000n, 100n]);
            const results = await Promise.all(Array.from({ length: 12 }, () => trustedFixture.refundBond(args('unknown'))));
            assert.equal(results.filter((result) => result.ok).length, 1);
            assert.deepEqual(await state('unknown'), [0n, 1000n, 1100n]);
            assert.deepEqual(await trustedFixture.slashBond({ gridName: grid, requestId: 'unknown', tick }), { ok: false, reason: 'bad_state' });
            await seed('shortfall', 2000);
            assert.deepEqual(await trustedFixture.refundBond(args('shortfall')), { ok: false, reason: 'insufficient_treasury_wei' });
            assert.deepEqual(await state('shortfall'), [2000n, 1000n, 1100n]);
            assert.equal(audit.query({ eventType: 'registry.sponsorship_bond_refunded' }).length, 1);
            // Actual authoritative eligibility path (real InnoDB and a real hash chain).
            const subject = 'did:civic:noesis:eligible';
            const existence = 'did:noesis:nous:typeb:0123456789abcdef';
            const eligibleId = '0123456789abcdef0123456789abcdef';
            const peerDids = [0, 1, 2].map((i) => `did:civic:noesis:peer-${i}`);
            await seed(eligibleId, 1000, existence);
            await pool.query(`INSERT INTO nous_registrations (request_id,nous_type,registrant_did,nous_did,target_grid,status,filed_tick)
                VALUES (?, 'B', ?, ?, ?, 'approved', 0)`, [randomUUID(), eligibleId, existence, grid]);
            const register = (did: string, existenceDid: string) => pool.query(`INSERT INTO civic_did_registry
                (grid_name,civic_did,existence_did,credential_json,status,issued_at_tick,issued_lifetime_tick)
                VALUES (?,?,?,'{}','active',0,0)`, [grid, did, existenceDid]);
            await register(subject, existence);
            const sponsorExistence='did:noesis:nous:bond-it-sponsor';
            await register(sponsor,sponsorExistence);
            for (const peer of peerDids) await register(peer, `did:noesis:nous:${peer.split(':').at(-1)}`);
            const authenticAudit = new AuditChain();
            authenticAudit.append('registry.civic_did_issued', subject, { grid_name:grid, civic_did:subject, existence_did:existence, issued_at_tick:0 });
            const h = (s: string) => createHash('sha256').update(s).digest('hex');
            let clockTick = 1;
            const queue = new MessageQueueStore(pool, undefined, () => clockTick);
            for (let i=0; i<12; i++) {
                const peer = peerDids[i % 3]!;
                const id = randomUUID();
                const card = JSON.stringify({ work_id:id, grid, builder:subject, stage:'deploy', verified:{by:peer},
                    plan_approved:true, plan:[{done:true}], checks:['criterion'], results:[{passed:true}] });
                const cardHash = h(card);
                await pool.query(`INSERT INTO works (grid_name,work_id,stage,owner_civic_did,builder_civic_did,version,card_json,card_hash,created_tick,updated_tick)
                    VALUES (?,?,'deploy',?,?,7,?,?,0,1)`, [grid,id,sponsor,subject,card,cardHash]);
                authenticAudit.append('work.stage_changed', h(subject), { work_id:id, from_stage:'test', to_stage:'verify', actor_did_hash:h(subject), card_hash:h(id) });
                authenticAudit.append('work.stage_changed', h(peer), { work_id:id, from_stage:'verify', to_stage:'deploy', actor_did_hash:h(peer), card_hash:cardHash });
                const out = await queue.enqueue(grid, peer, subject, { kind:'direct_message', text:'fixture' }, clockTick, true);
                assert.ok(out);
                clockTick++;
                assert.equal(await queue.markDelivered(grid, peer, [out]), 1);
                assert.equal(await queue.markDelivered(grid, peer, [out]), 0);
                const incoming = await queue.enqueue(grid, subject, peer, { kind:'direct_message', text:'fixture response' }, clockTick, true);
                assert.ok(incoming);
                clockTick++;
                assert.equal(await queue.markDelivered(grid, subject, [incoming]), 1);
            }
            const [retained] = await pool.query<mysql.RowDataPacket[]>(
                `SELECT COUNT(*) AS n FROM civic_message_queue WHERE grid_name=? AND status='delivered'
                 AND JSON_LENGTH(message_json)=0 AND peer_sent_lifetime_tick IS NOT NULL AND peer_ack_lifetime_tick IS NOT NULL`, [grid]);
            assert.equal(Number(retained[0]!.n), 24);
            // Assess all periods, including the open one. These are exact durable fixture rows.
            for (let period=0; period<=Math.floor(REFUND_ELIGIBLE_TICKS/DUE_PERIOD_TICKS); period++) {
                await pool.query(`INSERT INTO civic_dues (due_id,grid_name,civic_did,period,amount_wei,amount_credit,status,paid_in,due_tick,created_at,updated_at)
                    VALUES (?,?,?, ?,1,1,'paid','wei',?,0,0)`, [randomUUID(),grid,subject,`p${period}`,(period+1)*DUE_PERIOD_TICKS]);
            }
            for (let i=1; i<=REFUND_ELIGIBLE_TICKS; i++) {
                authenticAudit.append('tick', 'system', {tick:i, epoch:0, tickRateMs:30000, timestamp:i});
            }
            clockTick = REFUND_ELIGIBLE_TICKS;
            const production = new TypeBRegistryStore(pool, authenticAudit, authoritativeCivicMinimums(authenticAudit, () => clockTick));
            assert.deepEqual(await production.ownRefundCandidates(grid,sponsor,clockTick),[{request_id:eligibleId,type_b_did:existence,amount_wei:'1000',issued_lifetime_tick:0}]);
            assert.deepEqual(await production.ownRefundCandidates(grid,subject,clockTick),[]);
            const cas={amountWei:'1000',typeBDid:existence};
            // P-BONDRECEIPT-03: an ordinary inside civic action must lose to a
            // concurrent membership freeze. The payout and receipt remain absent.
            const freeze=await pool.getConnection();
            try{
                await freeze.beginTransaction();
                await freeze.query('UPDATE civic_did_registry SET frozen=1 WHERE grid_name=? AND civic_did=?',[grid,sponsor]);
                const denied=production.refundBond({...args(eligibleId),tick:clockTick,cas});
                await freeze.commit();
                assert.deepEqual(await denied,{ok:false,reason:'not_sponsor'});
            }finally{freeze.release();}
            await pool.query('UPDATE civic_did_registry SET frozen=0 WHERE grid_name=? AND civic_did=?',[grid,sponsor]);
            await duringPendingExile(pool,grid,sponsorExistence,async()=>{
                assert.deepEqual(await production.refundBond({...args(eligibleId),tick:clockTick,cas}),{ok:false,reason:'not_sponsor'});
            });
            assert.equal(await production.ownRefundReceipt(grid,sponsor,eligibleId),null);
            assert.deepEqual(await state(eligibleId),[1000n,1000n,1100n]);

            assert.deepEqual(await production.refundBond({...args(eligibleId),tick:clockTick,cas:{...cas,amountWei:'1001'}}),{ok:false,reason:'bond_binding_changed'});
            const result=await production.refundBond({...args(eligibleId),tick:clockTick,cas});
            const receipt={bond_receipt_version:1,request_id:eligibleId,sponsor_civic_did:sponsor,type_b_did:existence,amount_wei:'1000',refund_lifetime_tick:clockTick,status:'bond_refunded'};
            assert.deepEqual(result,{ok:true,amount:1000,sponsorDid:sponsor,receipt});
            assert.deepEqual(await state(eligibleId), [0n,0n,2100n]);
            assert.deepEqual(await production.ownRefundReceipt(grid,sponsor,eligibleId),receipt);
            assert.equal(await production.ownRefundReceipt(grid,subject,eligibleId),null);
            assert.deepEqual(await production.ownRefundCandidates(grid,sponsor,clockTick),[]);
            assert.deepEqual(await production.refundBond({...args(eligibleId),tick:clockTick,cas}), {ok:false,reason:'bond_binding_changed'});
            console.log('P-BONDRECEIPT-01/02: actual mature civic issuance, exact CAS, atomic credit, immutable scoped refund receipt');
            console.log('Type-B refund real MySQL: unverified hold, one concurrent settlement, rollback and slash exclusion passed');
        } finally {
            await pool.end();
            await admin.query(`DROP DATABASE \`${db}\``);
        }
    } finally {
        await admin.end();
    }
}

void main().catch((error) => { console.error(error); process.exitCode = 1; });

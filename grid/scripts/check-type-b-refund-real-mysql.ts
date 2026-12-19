/** P-GOALBOND-01/02 — verify Type B eligibility and atomic settlement on real InnoDB. */
import assert from 'node:assert/strict';
import mysql from 'mysql2/promise';
import { AuditChain } from '../src/audit/chain.js';
import { MIGRATIONS } from '../src/db/schema.js';
import { REFUND_ELIGIBLE_TICKS } from '../src/typeb/registry-types.js';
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
            for (const version of [45, 46, 66]) {
                await pool.query(MIGRATIONS.find((m) => m.version === version)!.up);
            }
            await pool.query(`INSERT INTO civic_treasury (grid_name, balance_wei) VALUES (?, 2000)`, [grid]);
            await pool.query(`INSERT INTO nous_accounts (grid_name, civic_did, balance_wei, created_at, updated_at) VALUES (?, ?, 100, 0, 0)`, [grid, sponsor]);
            const seed = (id: string, bond: number) => pool.query(
                `INSERT INTO type_b_registry (grid_name, request_id, ceremony, status, type_b_did, sponsor_did, purpose, bond_amount, filed_tick, eligible_tick)
                 VALUES (?, ?, 'beta', 'issued', ?, ?, 'test', ?, 0, 1)`,
                [grid, id, `did:noesis:nous:typeb:${id}`, sponsor, bond]);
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

/**
 * Phase 56 (PORTAL-07/08) & audit C7 — the Portal user's account overview.
 *
 *   GET /api/v1/portal/me/overview
 *     → { human_did, nous[], grids[], wallet{ total_wei, by_grid[] }, registrations[], inspections[] }
 *
 * One read that backs the Portal dashboard and Inbox: the Nous the signed-in human owns
 * (NousSponsorStore), each one's Civic-DID status + presence + wei balance, the
 * Grids those Nous live in, Nous registrations still in the pipeline, and build-job
 * inspection verdicts (pass / fail / return) on contracts held by those Nous (audit C7).
 * Auth is the Portal session cookie; a human only ever sees their own account.
 *
 * Money is wei (D-MONEY-01) and travels as a decimal string. v3.0 runs one Grid
 * (D-V3-30), so `grids` / `by_grid` hold at most this Grid; the shape is the
 * multi-Grid one so v3.1 only adds rows. Read-only — no audit events.
 */
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import type { RowDataPacket } from 'mysql2/promise';
import type { GridServices } from '../server.js';
import { COOKIE_NAME, verifySession } from '../portal/auth.js';
import { NousSponsorStore } from '../../economy/nous-sponsor-store.js';
import { NousAccountStore } from '../../economy/nous-account-store.js';
import { CivicDidStore } from '../../civic-registry/civic-did-store.js';

/** Resolve the human DID from the Portal session cookie, or send 401 and return null. */
async function humanFromSession(req: FastifyRequest, reply: FastifyReply): Promise<string | null> {
    const token = (req.cookies as Record<string, string | undefined>)[COOKIE_NAME];
    if (!token) { await reply.code(401).send({ error: 'not_authenticated' }); return null; }
    try {
        const { payload } = await verifySession(token);
        const did = payload['did'];
        if (typeof did !== 'string' || !did.startsWith('did:noesis:')) { await reply.code(401).send({ error: 'invalid_token' }); return null; }
        return did;
    } catch { await reply.code(401).send({ error: 'invalid_token' }); return null; }
}

export function registerPortalOverviewRoute(app: FastifyInstance, services: GridServices): void {
    const grid = services.gridName ?? 'genesis';

    app.get('/api/v1/portal/me/overview', async (req, reply) => {
        const humanDid = await humanFromSession(req, reply);
        if (!humanDid) return;
        const pool = services.pool;
        if (!pool) return reply.code(503).send({ error: 'db_unavailable' });

        const owned = await new NousSponsorStore(pool).sponsorsOf(grid, humanDid);
        const civicStore = services.civicDidStore ?? new CivicDidStore(pool);
        const accounts = new NousAccountStore(pool);
        const civicToNous = new Map<string, string>();

        let total = 0n;
        const nous = await Promise.all(owned.map(async (nousDid) => {
            const civic = await civicStore.getByExistenceDid(grid, nousDid);
            if (civic) civicToNous.set(civic.civicDid, nousDid);
            const balance = civic ? await accounts.getBalance(grid, civic.civicDid) : 0n;
            total += balance;
            return {
                nous_did: nousDid,
                civic_did: civic?.civicDid ?? null,
                grid_id: grid,
                civic_status: civic ? civic.status : 'none',
                presence: civic?.presenceStatus ?? null,
                last_seen_tick: civic?.lastSeenTick ?? null,
                balance_wei: balance.toString(),
            };
        }));

        // Registrations the caller filed, or that concern a Nous they own.
        const marks = owned.map(() => '?').join(',');
        const [regs] = await pool.query<RowDataPacket[]>(
            `SELECT request_id, nous_type, nous_did, target_grid, status, reason_code, filed_tick
               FROM nous_registrations
              WHERE registrant_did = ?${owned.length ? ` OR nous_did IN (${marks})` : ''}
              ORDER BY filed_tick DESC LIMIT 100`,
            [humanDid, ...owned],
        );

        // Audit C7: inspection verdicts (pass / fail / return) on contracts held by the caller's Nous.
        const civicDids = [...civicToNous.keys()];
        const cMarks = civicDids.map(() => '?').join(',');
        const [insRows] = civicDids.length
            ? await pool.query<RowDataPacket[]>(
                `SELECT c.contract_id, c.winner_did, n.title, n.structure_name, n.parcel_id,
                        c.status, c.inspection_note, c.design_note, c.returned_count, c.paid_wei,
                        c.attested_tick, c.updated_at
                   FROM procurement_contracts c
                   JOIN procurement_notices n ON n.notice_id = c.notice_id
                  WHERE c.grid_name = ?
                    AND c.winner_did IN (${cMarks})
                    AND (c.status IN ('settled', 'fired') OR c.returned_count > 0)
                  ORDER BY COALESCE(c.attested_tick, c.updated_at) DESC, c.contract_id DESC LIMIT 100`,
                [grid, ...civicDids],
            )
            : [[] as RowDataPacket[]];

        const strOrNull = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));

        return reply.send({
            human_did: humanDid,
            nous,
            grids: nous.length ? [{ grid_id: grid, nous_count: nous.length }] : [],
            wallet: {
                total_wei: total.toString(),
                by_grid: nous.length ? [{ grid_id: grid, balance_wei: total.toString() }] : [],
            },
            registrations: regs.map((r) => ({
                request_id: r['request_id'], nous_did: r['nous_did'], nous_type: r['nous_type'],
                target_grid: r['target_grid'], status: r['status'], reason_code: r['reason_code'] ?? null,
                filed_tick: Number(r['filed_tick']),
            })),
            inspections: insRows.map((r) => {
                const status = String(r['status']);
                const verdict: 'pass' | 'fail' | 'return' =
                    status === 'settled' ? 'pass' : status === 'fired' ? 'fail' : 'return';
                const note = verdict === 'return' ? strOrNull(r['design_note']) : strOrNull(r['inspection_note']);
                const tick = Number(r['attested_tick'] ?? r['updated_at'] ?? 0);
                const winnerCivic = String(r['winner_did']);
                return {
                    contract_id: String(r['contract_id']),
                    nous_did: civicToNous.get(winnerCivic) ?? winnerCivic,
                    title: String(r['title']),
                    structure_name: strOrNull(r['structure_name']),
                    parcel_id: strOrNull(r['parcel_id']),
                    verdict,
                    note,
                    returned_count: Number(r['returned_count'] ?? 0),
                    paid_wei: strOrNull(r['paid_wei']),
                    tick,
                };
            }),
        });
    });
}

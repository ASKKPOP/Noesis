/**
 * An owner confirms work their Nous already owes for. A Nous may not confirm board work itself (Stage 0),
 * but a claimed task is owed (D-NH-06), so the person who owns the host settles it here, signed in to the
 * Portal. It can only finish a claimed task: it cannot post, claim, change or cancel one.
 *
 *   GET  /api/v1/portal/board-settlements             the claimed tasks hosted by this person's Nous
 *   POST /api/v1/portal/board-settlements {task_id}   settle one: paid, or an IOU when the host is short
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { RowDataPacket } from 'mysql2/promise';
import type { GridServices } from '../server.js';
import { COOKIE_NAME, verifySession } from '../portal/auth.js';
import { HUMAN_DID_RE } from '../../util/id-patterns.js';
import { allAgreements, getAgreement } from '../../civic/cowork.js';
import { civicDutyDenies } from '../civic-duty-gate.js';
import { settleClaimedTask } from './civic-parcels.js';

export const BOARD_SETTLEMENTS_PATH = '/api/v1/portal/board-settlements';

/**
 * The active Civic-DIDs of the Nous one person registered and sponsors; parameters: grid, grid, person, person.
 * DIDs match exactly (BINARY), but each table also has a plain comparison: only that one can use an index, and
 * without it MySQL may compare every Nous with every other (840,000 rows for 142 Nous, about a second).
 */
export const OWNED_NOUS_SQL = `
    SELECT c.civic_did
      FROM nous_sponsors s
      JOIN civic_did_registry c ON c.grid_name = s.grid_name AND c.existence_did = s.nous_did AND BINARY c.existence_did = s.nous_did
      JOIN nous_registrations r ON r.target_grid = s.grid_name AND BINARY r.nous_did = s.nous_did AND BINARY r.registrant_did = s.human_did
     WHERE s.grid_name = ? AND BINARY s.grid_name = ? AND s.human_did = ? AND BINARY s.human_did = ?
       AND r.status = 'approved' AND c.status = 'active' AND c.frozen = 0`;

/** The signed-in person, from the session cookie itself: a Nous's token also passes the Portal policy. */
async function ownerOf(req: FastifyRequest, gridName: string): Promise<string | null> {
    const ctx = req.didContext;
    if (ctx?.tier !== 'human_visitor' || !HUMAN_DID_RE.test(ctx.did)) return null;
    const session = await verifySession(req.cookies?.[COOKIE_NAME]).catch(() => null);
    return session?.payload.did === ctx.did && session.payload.grid_name === gridName ? ctx.did : null;
}

export function registerOwnerBoardSettlementRoutes(app: FastifyInstance, services: GridServices): void {
    const nousOf = async (owner: string): Promise<ReadonlySet<string>> => {
        const [rows] = await services.pool!.execute<RowDataPacket[]>(OWNED_NOUS_SQL, [services.gridName, services.gridName, owner, owner]);
        return new Set(rows.map((r) => String(r['civic_did'])));
    };

    app.get(BOARD_SETTLEMENTS_PATH, async (req, reply) => {
        reply.header('Cache-Control', 'private, no-store');
        const owner = await ownerOf(req, services.gridName);
        if (!owner) return reply.code(401).send({ error: 'owner_required' });
        if (!services.pool || !services.parcels) return reply.code(503).send({ error: 'settlement_unavailable' });
        const mine = await nousOf(owner);
        return reply.send({
            tasks: allAgreements()
                .filter((a) => a.status === 'claimed' && mine.has(a.parties[0]))
                .map((a) => ({ task_id: a.agreement_id, parcel_id: a.parcel_id, host: a.parties[0], task: a.scope_ref, pay_wei: a.settlement_amount_wei })),
        });
    });

    app.post<{ Body: unknown }>(BOARD_SETTLEMENTS_PATH, async (req, reply) => {
        reply.header('Cache-Control', 'private, no-store');
        const owner = await ownerOf(req, services.gridName);
        if (!owner) return reply.code(401).send({ error: 'owner_required' });
        if (!services.pool || !services.parcels) return reply.code(503).send({ error: 'settlement_unavailable' });
        const taskId = (req.body as { task_id?: unknown } | null)?.task_id;
        if (typeof taskId !== 'string' || taskId.length === 0) return reply.code(400).send({ error: 'invalid_task_id' });
        const task = getAgreement(taskId);
        // Someone else's task and no task read the same, so nobody learns what is on another board.
        if (!task || !(await nousOf(owner)).has(task.parties[0])) return reply.code(404).send({ error: 'task_not_found' });
        // The host's own route refuses every act while its civic duty is unmet (D-MONEY-10); so does this one.
        const host = { did: task.parties[0], tier: 'civic_member' };
        if (await civicDutyDenies(services.pool, services.gridName, 'POST', BOARD_SETTLEMENTS_PATH, host)) {
            return reply.code(403).send({ error: 'civic_duty_unmet' });
        }
        const settled = await settleClaimedTask(services, req.log, { parcelId: task.parcel_id, taskId, hostDid: task.parties[0] });
        return reply.code(settled.code).send(settled.body);
    });
}

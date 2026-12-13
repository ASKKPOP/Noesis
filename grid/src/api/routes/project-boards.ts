import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import type { GridServices } from '../server.js';
import { COOKIE_NAME, verifySession } from '../portal/auth.js';
import { HUMAN_DID_RE, NOUS_EXISTENCE_DID_RE } from '../../util/id-patterns.js';
import { verifyJwtWith } from '../../crypto/suite.js';
import { brainBearerKeyring } from '../brain-bearer-key.js';
import { decideEiaRun, eiaSeries, isEiaSource, parseEiaSubmission } from '../../project-eia.js';
import { review } from '../../project-review.js';
import { changeSchedule, lockSchedule, openReviewSlot } from '../../project-schedule.js';
import {
    type Board,
    MAX_BOARD_REVISIONS,
    buildRevision,
    canRead,
    changeReaders,
    makeRevision,
    normalizeReaders,
    parseRevisionRow,
    parseSave,
} from '../../project-boards.js';

// A claim alone is self-service. A private board needs the approved sponsor, a live
// pairing and the registered Brain key. Recheck all three on every Brain read.
async function pairs(db: PoolConnection, grid: string, did: string, brain: boolean, lock?: Board, forShare = false) {
    const withKeys = Boolean(lock || (brain && forShare));
    const lockClause = lock
        ? 'AND BINARY r.registrant_did = ? AND BINARY r.nous_did = ? FOR SHARE'
        : forShare
            ? 'FOR SHARE'
            : '';
    const [rows] = await db.execute<RowDataPacket[]>(`
        SELECT ${withKeys ? '' : 'DISTINCT'} r.registrant_did AS ownerDid, r.nous_did AS nousDid
        ${withKeys ? ', c.civic_did, t.public_key_jwk, t.pq_public_key_jwk, t.pq_rebind_kid' : ''}
        FROM nous_registrations r
        JOIN nous_sponsors s ON s.grid_name = r.target_grid AND BINARY s.human_did = r.registrant_did
            AND BINARY s.nous_did = r.nous_did
        JOIN civic_did_registry c ON c.grid_name = r.target_grid AND BINARY c.existence_did = r.nous_did
            AND c.status = 'active' AND c.frozen = 0
        JOIN brain_tokens t ON t.grid_name = r.target_grid AND BINARY t.brain_did = r.nous_did
            AND t.revoked = 0 AND t.expires_at > UNIX_TIMESTAMP() AND BINARY t.operator_did = r.registrant_did
            AND BINARY JSON_UNQUOTE(JSON_EXTRACT(t.public_key_jwk, '$.x')) = r.brain_key_x
        JOIN human_users h ON h.grid_name = r.target_grid AND BINARY h.did = r.registrant_did
            AND h.banned = 0 AND h.frozen = 0
        WHERE r.target_grid = ? AND r.status = 'approved' AND r.nous_type = 'A'
            AND BINARY ${brain ? 'r.nous_did' : 'r.registrant_did'} = ?
        ${lockClause}`,
        lock ? [grid, did, lock.ownerDid, lock.nousDid] : [grid, did]);
    return rows.filter(row => NOUS_EXISTENCE_DID_RE.test(row.nousDid));
}

async function verifyLockedBrain(row: RowDataPacket, authorization: string | undefined, board: Board, civicDid: string) {
    if (!authorization?.startsWith('Bearer ') || row.civic_did !== civicDid) return false;
    try {
        const decode = (jwk: unknown) => typeof jwk === 'string' ? JSON.parse(jwk) : jwk;
        const held = await brainBearerKeyring({
            publicKeyJwk: decode(row.public_key_jwk),
            pqPublicKeyJwk: decode(row.pq_public_key_jwk),
            pqRebindKid: row.pq_rebind_kid,
        });
        if (!held) return false;
        const { payload } = await verifyJwtWith(held, authorization.slice('Bearer '.length));
        return payload.iss === board.nousDid && payload.sub === civicDid;
    } catch {
        return false;
    }
}

async function activeHuman(db: PoolConnection, grid: string, did: string, forShare = false): Promise<boolean> {
    const [rows] = await db.execute<RowDataPacket[]>(
        `SELECT did FROM human_users WHERE grid_name = ? AND did = ? AND frozen = 0 AND banned = 0${forShare ? ' FOR SHARE' : ''}`,
        [grid, did]);
    return rows[0]?.did === did;
}

function summary({ id, ownerDid, nousDid, revisionId, savedAt }: Board, did: string) {
    return { id, owner: ownerDid === did, nousDid, revisionId, savedAt };
}

export function registerProjectBoardRoutes(app: FastifyInstance, services: GridServices): void {
    const grid = services.gridName;
    const portal = '/api/v1/portal/project-boards';
    const schedulePath = portal + '/:id/schedule';
    const brainPath = '/api/v1/project-boards';
    const eiaPath = brainPath + '/:id/eia';

    async function handle(req: FastifyRequest, reply: FastifyReply) {
        reply.header('Cache-Control', 'private, no-store');
        const fail = (status: number, error: string) => reply.code(status).send({ error });
        const brain = req.routeOptions.url?.startsWith(brainPath) === true;
        const eiaWrite = req.routeOptions.url === eiaPath;
        if (eiaWrite && grid !== 'genesis') return fail(404, 'board_not_found');
        const ctx = req.didContext;
        const did = brain ? ctx?.operatorDid : ctx?.did;
        if (!did || (brain ? ctx?.tier !== 'civic_member' || !NOUS_EXISTENCE_DID_RE.test(did) || !services.civicDidStore
            : ctx?.tier !== 'human_visitor' || !HUMAN_DID_RE.test(did))) return fail(401, 'not_authenticated');
        if (!brain) {
            const session = await verifySession(req.cookies[COOKIE_NAME]).catch(() => null);
            if (session?.payload.did !== did || session.payload.grid_name !== grid) return fail(401, 'not_authenticated');
        }
        if (!services.pool) return fail(503, 'db_unavailable');
        const db = await services.pool.getConnection().catch(() => null);
        if (!db) return fail(503, 'db_unavailable');
        let committed = false;
        try {
            await db.beginTransaction();
            const isRead = req.method === 'GET' || req.method === 'HEAD';
            if (!brain && !await activeHuman(db, grid, did, !isRead)) return fail(403, 'inactive_account');
            const { id } = req.params as { id?: string };
            if (isRead) {
                const [rows] = await db.execute<(Board & RowDataPacket)[]>(
                    `SELECT b.id, b.ownerDid, b.nousDid, b.readers, b.revisionId, b.savedAt,
                            s.researchMode, s.researchNextRun, s.researchGrantId, s.nextRun, s.endDate, s.scheduleRevision
                     FROM project_boards b
                     LEFT JOIN project_board_schedules s ON s.grid_name = b.grid_name AND s.board_id = b.id
                     WHERE b.grid_name = ? AND ${id !== undefined ? 'b.id = ?' : brain
                        ? 'b.nousDid = ?' : '(b.ownerDid = ? OR JSON_CONTAINS(b.readers, JSON_QUOTE(?)))'}
                     ORDER BY b.savedAt DESC${brain ? ' FOR SHARE' : ''}`,
                    id !== undefined ? [grid, id] : brain ? [grid, did] : [grid, did, did]);
                const verified = await pairs(db, grid, did, brain, undefined, brain);
                const visible: (Board & RowDataPacket)[] = [];
                for (const rawBoard of rows) {
                    const normalized = Object.assign(rawBoard, { readers: normalizeReaders(rawBoard.readers) });
                    let sponsored = false;
                    if (brain && ctx) {
                        for (const p of verified) {
                            if (p.ownerDid === normalized.ownerDid && p.nousDid === normalized.nousDid
                                && await verifyLockedBrain(p, req.headers.authorization, normalized, ctx.did)) {
                                sponsored = true;
                                break;
                            }
                        }
                    }
                    if (canRead(normalized, did, sponsored)) {
                        visible.push(normalized);
                    }
                }
                const now = Date.now();
                const scheduleView = (b: RowDataPacket) => {
                    const mode = b.researchMode ?? 'saved';
                    const endDate = b.endDate ?? null;
                    const nextRun = openReviewSlot((mode === 'nous_eia' ? b.researchNextRun : b.nextRun) ?? null, endDate, now);
                    return { mode, endDate, nextRun };
                };
                if (id === undefined) return {
                    boards: visible.map(b => {
                        const item = summary(b, did);
                        if (!brain) return item;
                        const { mode, endDate, nextRun } = scheduleView(b);
                        const grantId = nextRun === null ? null : b.researchGrantId ?? null;
                        return { ...item, schedule: { mode, endDate, nextRun, grantId } };
                    }),
                    nous: brain ? [] : verified.map(r => r.nousDid),
                };
                const board = visible[0];
                if (!board) return fail(404, 'board_not_found');
                const [history] = await db.execute<RowDataPacket[]>(
                    `SELECT revision FROM project_board_revisions WHERE grid_name = ? AND board_id = ? ORDER BY seq DESC LIMIT ${MAX_BOARD_REVISIONS}`,
                    [grid, id]);
                const [rowsDue] = await db.execute<RowDataPacket[]>(
                    'SELECT lastRun, result FROM project_board_schedules WHERE grid_name = ? AND board_id = ?',
                    [grid, id]);
                const { lastRun = null, result = null } = rowsDue[0] ?? {};
                const schedule = scheduleView(board);
                const revisions = history
                    .map(row => parseRevisionRow(row.revision))
                    .filter((rev): rev is Record<string, unknown> => rev !== null);
                return { schedule: { ...schedule, enabled: schedule.nextRun !== null, lastRun, result,
                    ...(brain ? {} : { scheduleRevision: board.scheduleRevision ?? null }) },
                    board: summary(board, did), revisions,
                    readers: board.ownerDid === did ? board.readers : [] };
            }

            const save = id === undefined ? parseSave(req.body) : null;
            if (id === undefined && !save) return fail(400, 'invalid_input');
            const boardId = id ?? save?.id ?? randomUUID();
            let board: Board | null = null;
            if (id !== undefined || save?.id !== undefined) {
                const [rows] = await db.execute<(Board & RowDataPacket)[]>(
                    'SELECT * FROM project_boards WHERE grid_name = ? AND id = ? FOR UPDATE', [grid, boardId]);
                board = rows[0] ? { ...rows[0], readers: normalizeReaders(rows[0].readers) } : null;
                if (!board || (eiaWrite ? board.nousDid : board.ownerDid) !== did) return fail(404, 'board_not_found');
            }
            if (board && eiaWrite) {
                const input = parseEiaSubmission(req.body, Date.now());
                if (!input) return fail(400, 'invalid_eia_result');
                const schedule = await lockSchedule(db, grid, boardId, board.ownerDid);
                const [pair] = await pairs(db, grid, did, true, board);
                if (!pair || !ctx || !await verifyLockedBrain(pair, req.headers.authorization, board, ctx.did))
                    return fail(404, 'board_not_found');

                const [history] = await db.execute<RowDataPacket[]>(
                    'SELECT revision FROM project_board_revisions WHERE grid_name = ? AND board_id = ? ORDER BY seq DESC LIMIT 1',
                    [grid, boardId]);
                const head = parseRevisionRow(history[0]?.revision) as ReturnType<typeof buildRevision> | null;
                if (!head || head.revisionId !== board.revisionId) throw new Error('Revision mismatch');
                const prior = head.series === eiaSeries && !head.isSimulation && isEiaSource(head.sourceUrl);
                const now = Date.now();
                const plan = decideEiaRun({
                    ...schedule, revisionId: board.revisionId, previousStartUtc: prior ? head.startUtc : undefined,
                }, input, now);
                if (!plan) return fail(409, 'schedule_or_revision_changed');

                const changed = !prior || head.startUtc !== input.startUtc || head.sourceUrl !== input.sourceUrl
                    || input.values.some((value, i) => value !== head.values[i]);
                const revision = changed ? buildRevision(did, {
                    ...input, nousDid: board.nousDid, series: eiaSeries, isSimulation: false, nextQuestion: head.nextQuestion,
                }) : head;
                if (changed) {
                    await db.execute('UPDATE project_boards SET revisionId = ?, savedAt = ? WHERE grid_name = ? AND id = ?',
                        [revision.revisionId, revision.savedAt, grid, boardId]);
                    await db.execute('INSERT INTO project_board_revisions (grid_name, board_id, revision) VALUES (?, ?, ?)',
                        [grid, boardId, JSON.stringify(revision)]);
                }
                await db.execute(
                    'UPDATE project_board_schedules SET researchNextRun = ?, researchGrantId = ?, lastRun = ?, result = ? WHERE grid_name = ? AND board_id = ?',
                    [plan.nextRun, plan.nextRun === null ? null : schedule.grantId,
                        new Date(now).toISOString(), JSON.stringify(review(revision)), grid, boardId]);
                await db.commit();
                committed = true;
                return { id: boardId, revisionId: revision.revisionId, changed };
            }

            if (board && req.routeOptions.url === schedulePath) {
                const body = req.body as { enabled?: unknown; revisionId?: unknown; mode?: unknown;
                    endDate?: unknown; scheduleRevision?: unknown } | null;
                if (typeof body?.enabled !== 'boolean' || typeof body.revisionId !== 'string'
                    || (body.mode !== undefined && body.mode !== 'saved' && body.mode !== 'nous_eia'))
                    return fail(400, 'invalid_schedule');
                const current = await lockSchedule(db, grid, boardId, board.ownerDid);
                const mode = body.enabled ? body.mode ?? 'saved' : current.mode;
                const sameMode = mode === current.mode;
                const now = Date.now();
                const change = changeSchedule(sameMode ? current.nextRun : null, board,
                    { did, active: current.active, revisionId: body.revisionId, enabled: body.enabled,
                        endDate: body.endDate, scheduleRevision: body.scheduleRevision },
                    now, sameMode ? current.endDate : null, current.scheduleRevision);
                if (typeof change === 'string') {
                    const status = change === 'stale_parent' || change === 'stale_schedule' ? 409
                        : change === 'invalid_schedule' ? 400 : change === 'inactive_account' ? 403 : 404;
                    return fail(status, change);
                }
                if (body.enabled && mode === 'nous_eia'
                    && (grid !== 'genesis' || !board.nousDid || !(await pairs(db, grid, did, false, board)).length))
                    return fail(403, 'not_your_nous');
                const priorSlot = sameMode ? openReviewSlot(current.nextRun, current.endDate, now) : null;
                const grant = change.nextRun !== null && mode === 'nous_eia'
                    ? (priorSlot === null ? null : current.grantId) ?? randomUUID() : null;
                const next = mode === 'saved' ? change.nextRun : null;
                const researchNext = mode === 'nous_eia' ? change.nextRun : null;
                const values = [next, mode, grant, researchNext, change.endDate, randomUUID()];
                await db.execute(`
                    INSERT INTO project_board_schedules
                        (grid_name, board_id, nextRun, researchMode, researchGrantId, researchNextRun, endDate, scheduleRevision)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                    ON DUPLICATE KEY UPDATE nextRun = ?, researchMode = ?, researchGrantId = ?, researchNextRun = ?,
                        endDate = ?, scheduleRevision = ?`,
                    [grid, boardId, ...values, ...values]);
                await db.commit();
                committed = true;
                return { ok: true };
            }
            if (!save) {
                const reader = req.body as { did?: unknown; grant?: unknown } | null;
                if (!board || typeof reader?.did !== 'string' || reader.did.length > 255 || typeof reader.grant !== 'boolean')
                    return fail(400, 'invalid_reader');
                const readers = changeReaders(board, did, reader.did, reader.grant);
                if (!readers || (reader.grant && !await activeHuman(db, grid, reader.did, true))) return fail(400, 'invalid_reader');
                await db.execute('UPDATE project_boards SET readers = ? WHERE grid_name = ? AND id = ?',
                    [JSON.stringify(readers), grid, boardId]);
                await db.commit();
                committed = true;
                return { ok: true };
            }

            if (save.nousDid && !(await pairs(db, grid, did, false, undefined, true)).some(p => p.nousDid === save.nousDid))
                return fail(403, 'not_your_nous');
            const revision = makeRevision(board, did, save);
            if (typeof revision === 'string') return fail(revision === 'stale_parent' ? 409 : 404, revision);
            const { revisionId, savedAt } = revision;
            if (board) {
                await db.execute('UPDATE project_boards SET revisionId = ?, savedAt = ? WHERE grid_name = ? AND id = ?',
                    [revisionId, savedAt, grid, boardId]);
            } else {
                await db.execute(`INSERT INTO project_boards (grid_name, id, ownerDid, nousDid, readers, revisionId, savedAt)
                    VALUES (?, ?, ?, ?, JSON_ARRAY(), ?, ?)`, [grid, boardId, did, save.nousDid, revisionId, savedAt]);
            }
            await db.execute('INSERT INTO project_board_revisions (grid_name, board_id, revision) VALUES (?, ?, ?)',
                [grid, boardId, JSON.stringify(revision)]);
            await db.commit();
            committed = true;
            return { id: boardId, revisionId };
        } catch {
            return fail(503, 'db_unavailable');
        } finally {
            try {
                if (!committed) await db.rollback();
                db.release();
            } catch {
                db.destroy();
            }
        }
    }

    app.get(portal, handle);
    app.get(portal + '/:id', handle);
    app.post(portal, handle);
    app.post(portal + '/:id/readers', handle);
    app.post(schedulePath, handle);
    app.get(brainPath, handle);
    app.get(brainPath + '/:id', handle);
    app.post(eiaPath, handle);
}

// Private claims in the simulation. No public disclosure or determination of legal rights.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Pool, RowDataPacket } from 'mysql2/promise';
import { CIVIC_DID_RE } from '../../util/id-patterns.js';
import type { GridServices } from '../server.js';

interface Right { id: string; kind: string; title: string }

const kinds = new Set(['Copyright', 'Software', 'Patent', 'Trademark', 'Design', 'License',
    'Trade secret (metadata only)', 'Other right']);

function valid(value: unknown): value is Right {
    if (!value || typeof value !== 'object' || Object.keys(value).length !== 3) return false;
    const { id, kind, title } = value as Right;
    return typeof id === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id)
        && kinds.has(kind) && typeof title === 'string' && title.length > 0 && title.length <= 400
        && Array.from(title).length <= 200 && !/^\p{White_Space}|\p{White_Space}$|[\p{Cc}\p{Cs}]/u.test(title);
}

function caller(req: FastifyRequest): string | undefined {
    const ctx = req.didContext;
    return ctx?.tier === 'civic_member' && ctx.did && CIVIC_DID_RE.test(ctx.did) ? ctx.did : undefined;
}

export async function listRights(pool: Pool, grid: string, did: string): Promise<Right[]> {
    const [rows] = await pool.query<(Right & RowDataPacket)[]>(
        'SELECT id, kind, title FROM civic_ip_rights WHERE grid_name = ? AND civic_did = ? ORDER BY id',
        [grid, did]);
    return rows;
}

// P-GRIDIP-01. The primary key decides concurrent inserts. A retry can read but never change the winner.
export async function registerRight(pool: Pool, grid: string, did: string, right: Right): Promise<boolean> {
    const key = [grid, did, right.id];
    try {
        await pool.query('INSERT INTO civic_ip_rights (grid_name, civic_did, id, kind, title) VALUES (?, ?, ?, ?, ?)',
            [...key, right.kind, right.title]);
        return true;
    } catch (error) {
        if ((error as { code?: string }).code !== 'ER_DUP_ENTRY') throw error;
        const [rows] = await pool.query<RowDataPacket[]>(
            'SELECT kind, title FROM civic_ip_rights WHERE grid_name = ? AND civic_did = ? AND id = ?', key);
        return rows[0]?.kind === right.kind && rows[0]?.title === right.title;
    }
}

export function registerIpRightsRoutes(app: FastifyInstance, services: GridServices): void {
    const grid = services.gridName ?? 'genesis';
    app.get('/api/v1/civic/ip-rights', async (req, reply) => {
        reply.header('Cache-Control', 'no-store');
        const did = caller(req);
        if (!did) return reply.code(401).send({ error: 'unauthorized' });
        if (!services.pool) return reply.code(503).send({ error: 'db_unavailable' });
        return { civic_did: did, rights: await listRights(services.pool, grid, did) };
    });
    app.post('/api/v1/civic/ip-rights', async (req, reply) => {
        reply.header('Cache-Control', 'no-store');
        const did = caller(req);
        if (!did) return reply.code(401).send({ error: 'unauthorized' });
        if (!services.pool) return reply.code(503).send({ error: 'db_unavailable' });
        if (!valid(req.body)) return reply.code(400).send({ error: 'invalid_right' });
        if (!await registerRight(services.pool, grid, did, req.body)) {
            return reply.code(409).send({ error: 'right_conflict' });
        }
        return { civic_did: did, right: req.body };
    });
}

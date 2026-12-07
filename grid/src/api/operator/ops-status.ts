/**
 * D-SITE-03: GET /api/v1/operator/ops/status — the server status snapshot for the admin site's
 * Releases and Server & backups pages (P-SITEOPS-01..03). operator_only (every system user, tier ≥ 1).
 *
 * The host's cron writes status.json (scripts/ops/status-snapshot.sh) into a folder mounted
 * read-only into this container; OPS_STATUS_FILE names it (default /ops/status.json). The route
 * only reads it and answers the parsed snapshot (operator-services/ops-status.ts), or
 * `{ available: false, reason }` when there is no file or it does not parse. It writes nothing and
 * appends no audit event: reading the server's state governs nothing (D-V3-36).
 */
import { readFile, stat } from 'node:fs/promises';
import type { FastifyInstance } from 'fastify';
import { answerFor, OPS_STATUS_MAX_BYTES, type OpsStatusAnswer } from '../../operator-services/ops-status.js';

export const OPS_STATUS_DEFAULT_FILE = '/ops/status.json';

async function readStatus(file: string): Promise<OpsStatusAnswer> {
    try {
        const st = await stat(file);
        if (!st.isFile() || st.size > OPS_STATUS_MAX_BYTES) return { available: false, reason: 'unreadable' };
        return answerFor(await readFile(file, 'utf8'));
    } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        return code === 'ENOENT' || code === 'ENOTDIR' ? answerFor(null) : { available: false, reason: 'unreadable' };
    }
}

export function registerOpsStatusRoute(app: FastifyInstance): void {
    app.get('/api/v1/operator/ops/status', async (req, reply) => {
        if (!req.didContext?.operatorId) return reply.code(403).send({ error: 'not_operator' });
        return reply.send(await readStatus(process.env.OPS_STATUS_FILE || OPS_STATUS_DEFAULT_FILE));
    });
}

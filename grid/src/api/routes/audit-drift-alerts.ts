/**
 * GET /api/v1/audit/drift-alerts — REST snapshot of the DriftDetector ring buffer.
 *
 * Returns the current list of non-allowlisted events detected at runtime.
 * Uses non-destructive peek() — repeated calls return the same result until
 * new drift events are detected.
 *
 * Response shape:
 *   { alerts: DriftAlert[] }
 *   status 200 always (empty array when no drift detected)
 */

import { createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { GridServices } from '../server.js';
import { resolveOperator } from '../preHandlers/operatorAuth.js';

export function registerDriftAlertsRoute(
    app: FastifyInstance,
    services: GridServices,
): void {
    app.get('/api/v1/audit/drift-alerts', async (req) => {
        if (!services.driftDetector) {
            // Defensive — should never happen once server.ts wires the service.
            return { alerts: [] };
        }
        const raw = services.driftDetector.snapshot();
        const isOperator =
            Boolean(req.didContext?.operatorId && (req.didContext.operatorTier ?? 0) >= 1) ||
            (services.operatorAllowlist !== undefined &&
                resolveOperator(req.didContext?.operatorDid, services.operatorAllowlist) !== null);
        if (isOperator) {
            return { alerts: raw };
        }
        // P-AUDITPRIV-01: hash actor_did for non-operator callers so raw DIDs never leak publicly.
        return {
            alerts: raw.map((alert) => ({
                ...alert,
                actor_did: createHash('sha256').update(alert.actor_did).digest('hex'),
            })),
        };
    });
}

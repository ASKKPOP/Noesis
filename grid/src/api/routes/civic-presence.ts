/**
 * Phase 41 SLEEP-01 + SLEEP-03 — civic presence routes.
 * POST /api/v1/civic/presence    — Brain JWT heartbeat
 * GET  /api/v1/civic/presence    — public Civic Map polling
 * GET  /api/v1/civic/presence/me — Brain JWT fallback
 */

import type { FastifyInstance } from 'fastify';
import type { GridServices } from '../server.js';
import { CIVIC_DID_RE } from '../../util/id-patterns.js';
import { logger } from '../../util/logger.js';

export async function registerCivicPresenceRoutes(
    app: FastifyInstance,
    services: GridServices,
): Promise<void> {
    // P-PULSE-04. One map per Grid server. No persistence or public presence feed.
    const visitors = new Map<string, { room: string; avatar: number; expires: number; timer: NodeJS.Timeout }>();
    app.addHook('onClose', async () => {
        for (const entry of visitors.values()) clearTimeout(entry.timer);
        visitors.clear();
    });
    app.post<{ Body: { room?: unknown; avatar?: unknown } }>('/api/v1/civic/room-avatars', async (req, reply) => {
        reply.header('Cache-Control', 'no-store');
        const did = req.didContext?.did;
        if (!did || !CIVIC_DID_RE.test(did) || req.didContext?.tier !== 'civic_member') {
            return reply.code(401).send({ error: 'unauthorized' });
        }
        const { room, avatar } = req.body ?? {};
        if (typeof room !== 'string' || (room !== '' && !/^[A-Za-z0-9_-]{1,64}$/.test(room))
            || typeof avatar !== 'number' || !Number.isInteger(avatar) || avatar < 0 || avatar > 7) {
            return reply.code(400).send({ error: 'invalid_room_avatar' });
        }
        clearTimeout(visitors.get(did)?.timer);
        if (!room) {
            visitors.delete(did);
            return { visitors: [] };
        }
        const now = Date.now();
        const ttl = 45_000;
        const timer = setTimeout(() => visitors.delete(did), ttl).unref();
        visitors.set(did, { room, avatar, expires: now + ttl, timer });
        const others = [];
        for (const [peer, entry] of visitors) {
            if (peer !== did && entry.room === room && now < entry.expires) {
                others.push({ civic_did: peer, avatar: entry.avatar });
            }
        }
        return { visitors: others };
    });

    app.post('/api/v1/civic/presence', async (req, reply) => {
        const svc = services.presenceService;
        if (!svc) return reply.code(503).send({ error: 'presence_service_unavailable' });
        const tickFn = services.currentTick;
        if (!tickFn) return reply.code(503).send({ error: 'clock_unavailable' });

        const civicDid = req.didContext?.did;
        if (!civicDid || !CIVIC_DID_RE.test(civicDid) || req.didContext?.tier !== 'civic_member') {
            return reply.code(401).send({ error: 'unauthorized' });
        }
        const tick = tickFn();
        const record = await svc.onHeartbeat(civicDid, tick);
        const proof = req.brainRenewalProof;
        if (proof && proof.civicDid === civicDid && proof.brainDid === req.didContext.operatorDid) {
            try {
                if (await services.brainTokenStore?.renewRegistration(proof)) {
                    logger.info({ event: 'brain_registration.renewed' }, 'Brain registration renewed on heartbeat');
                }
            } catch {
                logger.warn({ event: 'brain_registration.renewal_failed' }, 'Could not renew Brain registration on heartbeat');
            }
        }
        return reply.code(200).send({
            status: record?.presenceStatus ?? 'awake',
            grace_timer_active: false,
            last_seen_tick: record?.lastSeenTick ?? tick,
        });
    });

    app.get('/api/v1/civic/presence', async (_req, reply) => {
        const svc = services.presenceService;
        if (!svc) return reply.code(503).send({ error: 'presence_service_unavailable' });
        const records = await svc.listAllPresence();
        return reply.code(200).send({
            nous: records.map(r => ({
                civic_did: r.civicDid,
                presence_status: r.presenceStatus,
                last_seen_at: r.lastSeenAt ? r.lastSeenAt.toISOString() : null,
            })),
        });
    });

    app.get('/api/v1/civic/presence/me', async (req, reply) => {
        const svc = services.presenceService;
        if (!svc) return reply.code(503).send({ error: 'presence_service_unavailable' });
        const civicDid = req.didContext?.did;
        if (!civicDid || !CIVIC_DID_RE.test(civicDid) || req.didContext?.tier !== 'civic_member') {
            return reply.code(401).send({ error: 'unauthorized' });
        }
        const record = await svc.getPresence(civicDid);
        if (!record) return reply.code(404).send({ error: 'civic_did_not_found' });
        return reply.code(200).send({
            civic_did: record.civicDid,
            presence_status: record.presenceStatus,
            last_seen_at: record.lastSeenAt ? record.lastSeenAt.toISOString() : null,
            last_seen_tick: record.lastSeenTick,
            frozen: record.frozen,
        });
    });
}

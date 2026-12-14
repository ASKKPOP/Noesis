import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { decodeJwt } from 'jose';
import { CIVIC_DID_RE } from '../../util/id-patterns.js';
import { readQueueCounts } from '../grid-manager/oversight-sources.js';
import type { DIDContext } from '../preHandlers/types.js';
import type { GridServices } from '../server.js';

type Brain = DIDContext & { expiresMs: number };
type Focus = 'registrations' | 'inspections' | 'support' | 'clock' | 'hold' | 'idle';
type Check = { check_id: string; open_registrations: number; open_inspections: number; open_tickets: number; paused: boolean };
interface Slot {
    name: string;
    did: string;
    pending?: { civic: string; issued: number; check: Check };
    report?: { civic: string; at: number; focus: Focus };
    loading?: Promise<Check | 503>;
}

const fresh = (at: number, now: number) => at <= now && now - at < 180_000;

function allowed(focus: unknown, check: Check): focus is Focus {
    switch (focus) {
        case 'hold': return true;
        case 'registrations': return check.open_registrations > 0;
        case 'inspections': return check.open_inspections > 0;
        case 'support': return check.open_tickets > 0;
        case 'clock': return check.paused;
        case 'idle': return !check.paused && !check.open_registrations && !check.open_inspections && !check.open_tickets;
        default: return false;
    }
}

// One outstanding snapshot and one advisory result per founder, private to this server.
export class GenesisDuty {
    private readonly slots: Slot[] = ['Sophia', 'Hermes', 'Themis'].map(name => ({ name, did: 'did:noesis:' + name.toLowerCase() }));

    constructor(private readonly services: GridServices, private readonly now = Date.now, private readonly id: () => string = randomUUID) {}

    private async current(slot: Slot, civic: string): Promise<boolean> {
        const s = this.services;
        if (s.gridName.toLowerCase() !== 'genesis' || !CIVIC_DID_RE.test(civic)) return false;
        try {
            const [holder, key, revoked, frozen] = await Promise.all([
                s.civicDidStore?.getByExistenceDid(s.gridName, slot.did), s.brainTokenStore?.getByDid(slot.did),
                s.didStore?.isRevoked(civic), s.presenceService?.isFrozen(civic),
            ]);
            return holder?.existenceDid === slot.did && holder.gridName.toLowerCase() === 'genesis'
                && holder.civicDid === civic && holder.status === 'active' && holder.frozen === false
                && key?.brainDid === slot.did && key.revoked === false && !revoked && !frozen;
        } catch {
            return false;
        }
    }

    private async founder(ctx: Brain | undefined) {
        if (ctx?.tier !== 'civic_member') return;
        const slot = this.slots.find(s => s.did === ctx.operatorDid);
        if (slot && await this.current(slot, ctx.did) && this.now() < ctx.expiresMs) return slot;
    }

    async read(ctx: Brain | undefined): Promise<Check | 403 | 503> {
        const slot = await this.founder(ctx);
        if (!slot || !ctx) return 403;
        if (!this.services.pool || !this.services.humanPool) return 503;
        if (slot.pending?.civic === ctx.did && fresh(slot.pending.issued, this.now())) return slot.pending.check;
        // Concurrent GETs share one aggregate read and one assignment.
        slot.loading ??= this.assign(slot, ctx).finally(() => { slot.loading = undefined; });
        return slot.loading;
    }

    private async assign(slot: Slot, ctx: Brain): Promise<Check | 503> {
        const issued = this.now();
        const counts = await readQueueCounts(this.services).catch(() => null);
        if (!counts || !fresh(issued, this.now()) || this.now() >= ctx.expiresMs) return 503;
        const { open_registrations, open_inspections, open_tickets } = counts;
        const paused = this.services.clock.isPaused;
        const valid = (n: number | null): n is number => n !== null && Number.isSafeInteger(n) && n >= 0;
        if (!valid(open_registrations) || !valid(open_inspections) || !valid(open_tickets) || typeof paused !== 'boolean') return 503;
        const check = { check_id: this.id(), open_registrations, open_inspections, open_tickets, paused };
        slot.pending = { civic: ctx.did, issued, check };
        return check;
    }

    async complete(ctx: Brain | undefined, body: unknown): Promise<200 | 400 | 403 | 409> {
        const slot = await this.founder(ctx);
        if (!slot || !ctx) return 403;
        if (!body || typeof body !== 'object' || Object.keys(body).length !== 2 || !('check_id' in body)
            || !('focus' in body) || typeof body.check_id !== 'string') return 400;
        const now = this.now();
        const pending = slot.pending;
        if (!pending || pending.civic !== ctx.did || body.check_id !== pending.check.check_id || !fresh(pending.issued, now)) return 409;
        if (!allowed(body.focus, pending.check)) return 400;
        slot.pending = undefined;
        slot.report = { civic: ctx.did, at: now, focus: body.focus };
        return 200;
    }

    async overview() {
        const rows = await Promise.all(this.slots.map(async slot => {
            const report = slot.report;
            const current = !!report && report.focus !== 'hold' && fresh(report.at, this.now()) && await this.current(slot, report.civic);
            return { slot, report, current };
        }));
        const now = this.now();
        return rows.map(({ slot, report, current }) => ({
            name: slot.name, checked_at_ms: report?.at ?? null, focus: report?.focus ?? null,
            active: current && slot.report === report && !!report && fresh(report.at, now),
        }));
    }
}

// tryDid verified the signature and bound iss to sub. Expiry belongs to this bearer,
// since the first key registration timestamp stays fixed across renewals.
function brain(req: FastifyRequest) {
    const ctx = req.didContext;
    const auth = req.headers.authorization;
    if (ctx?.tier !== 'civic_member' || !ctx.operatorDid || !auth?.startsWith('Bearer ')) return;
    const { exp } = decodeJwt(auth.slice(7));
    if (typeof exp === 'number' && Number.isSafeInteger(exp)) return { ...ctx, expiresMs: exp * 1000 };
}

export function registerGenesisDuty(app: FastifyInstance, duty: GenesisDuty) {
    app.get('/api/v1/civic/operations', async (req, reply) => {
        reply.header('Cache-Control', 'no-store');
        const result = await duty.read(brain(req));
        if (result === 403) return reply.code(403).send({ error: 'founder_required' });
        if (result === 503) return reply.code(503).send({ error: 'operations_unavailable' });
        return result;
    });
    app.post('/api/v1/civic/operations', { bodyLimit: 512 }, async (req, reply) => {
        const status = await duty.complete(brain(req), req.body);
        if (status === 200) return { ok: true };
        return reply.code(status).send({ error: status === 403 ? 'founder_required' : status === 409 ? 'stale_check' : 'invalid_report' });
    });
}

/**
 * Phase 45b Treasury Operations — Plan 1 (TYPE-B-03/04): endowment + donation/revival.
 *
 *   POST /api/v1/treasury/endow-type-b/:typeBDid  — the Polis endows a Type B out of the civic
 *                                                   treasury (government_only; 402 when short)
 *   POST /api/v1/treasury/donate/:typeBDid        — a citizen gives its own wei (may revive a dormant)
 *
 * Treasury exhaustion → dormancy elsewhere; this layer NEVER kills (D-V3-25 / PHILOSOPHY §9).
 */
import type { FastifyInstance } from 'fastify';
import type { GridServices } from '../server.js';
import { TypeBTreasuryStore } from '../../typeb/type-b-treasury-store.js';
import { HUMAN_DID_RE, NOESIS_DID_WITH_COLONS_RE as TYPE_B_DID_RE } from '../../util/id-patterns.js';

export function registerTreasuryTypeBRoutes(app: FastifyInstance, services: GridServices): void {
    const grid = services.gridName ?? 'genesis';
    const tick = (): number => (services.currentTick ? services.currentTick() : 0);

    app.post<{ Params: { typeBDid: string }; Body: { amount?: unknown; runway_months?: unknown } }>(
        '/api/v1/treasury/endow-type-b/:typeBDid',
        async (req, reply) => {
            if (req.didContext?.tier !== 'government') return reply.code(403).send({ error: 'government_required' });
            const pool = services.pool; const audit = services.audit;
            if (!pool || !audit) return reply.code(503).send({ error: 'treasury_unavailable' });
            if (HUMAN_DID_RE.test(req.params.typeBDid)) return reply.code(400).send({ error: 'invalid_type_b_did' });
            if (!TYPE_B_DID_RE.test(req.params.typeBDid)) return reply.code(404).send({ error: 'unknown_nous' });
            const amount = req.body?.amount;
            if (typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount <= 0) return reply.code(400).send({ error: 'invalid_amount' });
            const rawRunway = req.body?.runway_months;
            if (rawRunway !== undefined && (typeof rawRunway !== 'number' || !Number.isSafeInteger(rawRunway) || rawRunway < 1 || rawRunway > 1200)) {
                return reply.code(400).send({ error: 'invalid_runway_months' });
            }
            const runwayMonths = rawRunway;
            let result;
            try {
                result = await new TypeBTreasuryStore(pool, audit).endow({ gridName: grid, typeBDid: req.params.typeBDid, amountWei: BigInt(amount), runwayMonths, tick: tick() });
            } catch (err) {
                if (err instanceof Error && err.message === 'insufficient_treasury_wei') return reply.code(402).send({ error: 'insufficient_treasury_wei', required: amount });
                throw err;
            }
            return reply.code(201).send({
                status: 'endowed', type_b_did: req.params.typeBDid, endowment_amount: amount,
                balance: Number(result.balance), treasury_balance_wei: result.treasuryBalance.toString(),
            });
        },
    );

    // Daily compute stipend, paid from the Type B treasury to the civic treasury (D-MONEY-13: no
    // wei destroyed). Exhaustion → dormancy; runway below the low-power threshold → low-power
    // mode. Never kills (D-V3-25).
    app.post<{ Params: { typeBDid: string }; Body: { stipend_amount?: unknown } }>(
        '/api/v1/treasury/stipend/:typeBDid',
        async (req, reply) => {
            if (req.didContext?.tier !== 'government') return reply.code(403).send({ error: 'government_required' });
            const pool = services.pool; const audit = services.audit;
            if (!pool || !audit) return reply.code(503).send({ error: 'treasury_unavailable' });
            if (HUMAN_DID_RE.test(req.params.typeBDid)) return reply.code(400).send({ error: 'invalid_type_b_did' });
            if (!TYPE_B_DID_RE.test(req.params.typeBDid)) return reply.code(404).send({ error: 'unknown_nous' });
            const amount = req.body?.stipend_amount;
            if (typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount <= 0) return reply.code(400).send({ error: 'invalid_amount' });
            const result = await new TypeBTreasuryStore(pool, audit).payStipend({ gridName: grid, typeBDid: req.params.typeBDid, stipendWei: BigInt(amount), tick: tick() });
            if (!result) return reply.code(404).send({ error: 'no_treasury' });
            return reply.code(200).send({ type_b_did: req.params.typeBDid, balance: Number(result.balance), status: result.status, paid_wei: result.paid.toString() });
        },
    );

    // A donation is the donor's own wei, moved in one transaction: debit the caller's account,
    // credit the Type B treasury (D-MONEY-01 — no internal mint; P-DONATE-01..04). 402 when the
    // caller cannot cover it, and then nothing changes.
    app.post<{ Params: { typeBDid: string }; Body: { amount?: unknown } }>(
        '/api/v1/treasury/donate/:typeBDid',
        async (req, reply) => {
            const donor = req.didContext?.did;
            if (req.didContext?.tier !== 'civic_member' || !donor) return reply.code(401).send({ error: 'civic_did_required' });
            const pool = services.pool; const audit = services.audit;
            if (!pool || !audit) return reply.code(503).send({ error: 'treasury_unavailable' });
            if (HUMAN_DID_RE.test(req.params.typeBDid)) return reply.code(400).send({ error: 'invalid_type_b_did' });
            if (!TYPE_B_DID_RE.test(req.params.typeBDid)) return reply.code(404).send({ error: 'unknown_nous' });
            const amount = req.body?.amount;
            if (typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount <= 0) return reply.code(400).send({ error: 'invalid_amount' });
            let result;
            try {
                result = await new TypeBTreasuryStore(pool, audit).donate({ gridName: grid, donorDid: donor, typeBDid: req.params.typeBDid, amountWei: BigInt(amount), tick: tick() });
            } catch (err) {
                if (err instanceof Error && err.message === 'insufficient_balance') return reply.code(402).send({ error: 'insufficient_wei', required: amount });
                throw err;
            }
            if (!result) return reply.code(404).send({ error: 'no_treasury' });
            return reply.code(201).send({
                status: 'donated', type_b_did: req.params.typeBDid, amount_wei: amount,
                balance: Number(result.balance), revived: result.revived, donor_balance_wei: result.donorBalance.toString(),
            });
        },
    );
}

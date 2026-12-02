/**
 * W — procurement member routes: members see open RFPs + place bids.
 *   GET  /api/v1/procurement/notices?status=open  — list notices (public-readable)
 *   GET  /api/v1/procurement/notices/:noticeId    — one notice + its bids
 *   POST /api/v1/procurement/notices/:noticeId/bids — place a bid (civic_member)
 *
 * Issuance is NOT exposed over HTTP at all: a notice comes only from a passed bill
 * (VOTE-05 / D-V3-21). Award and settlement are Polis-only acts (government_only in
 * ROUTE_DID_POLICY, plus a legislation reference like every treasury act): no member,
 * visitor or operator can reach them.
 *   POST /api/v1/procurement/notices/:noticeId/award        — the Polis awards a bid
 *   POST /api/v1/procurement/contracts/:contractId/settle   — the Polis accepts the work
 * A bid of 0 wei is work offered unpaid; when it is accepted it earns civic-labor credit
 * instead of money (D-MONEY-10 — the civic duty met by building).
 *
 * Build jobs (operator 2026-12-01): the PPS (Public Procurement Service) posts them; a Nous's
 * working time is paid; the crew always inspects, and a failed inspection fires the Nous from the
 * job; the EAIS (building register) keeps every verdict. A debt is paid by paid Grid work.
 * A notice that names a civic parcel needs no Polis to award or accept it:
 *   POST /api/v1/procurement/notices/:noticeId/take          — a Nous takes it at the full budget
 *   POST /api/v1/procurement/contracts/:contractId/built     — the taker says it is built
 *   GET  /api/v1/procurement/jobs/built                      — what waits for the crew
 *   POST /api/v1/procurement/contracts/:contractId/inspect   — the crew's signed verdict
 * A pass pays the worker's debts first from the escrow, then the worker (economy/wage-split.ts).
 * A job a Nous takes, it must finish: there is no giving up (operator 2026-12-01, "it's law, may change").
 */
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { GridServices } from '../server.js';
import { ProcurementStore } from '../../economy/procurement-store.js';
import { verifyDisbursementAuth } from '../../civic-registry/government-session.js';
import { CIVIC_DID_RE, CIVIC_HUMAN_DID_PREFIX_RE as HUMAN_CIVIC_DID_RE } from '../../util/id-patterns.js';
import { isHumanDid } from '../../civic/roles.js';
import { withLedger } from './civic-parcels.js';
import { upsertIou } from '../../civic/credit-ledger.js';
import { checkInspection, crewInspectorKey } from '../../civic/crew-inspector.js';

export function registerProcurementRoutes(app: FastifyInstance, services: GridServices): void {
    // GET /api/v1/procurement/notices?status=open
    // Public-readable: anyone (including visitors) can browse open RFPs.
    app.get<{ Querystring: { status?: string } }>(
        '/api/v1/procurement/notices',
        async (req, reply) => {
            const pool = services.pool;
            if (!pool) return reply.code(503).send({ error: 'db_unavailable' });
            const status = req.query.status ?? 'open';
            const gridName = services.gridName ?? 'genesis';
            const store = new ProcurementStore(pool, services.audit);
            const notices = await store.listNotices(gridName, status);
            return reply.send({ notices, count: notices.length });
        },
    );

    // GET /api/v1/procurement/notices/:noticeId
    // Returns the notice plus its bids. Public-readable.
    app.get<{ Params: { noticeId: string } }>(
        '/api/v1/procurement/notices/:noticeId',
        async (req, reply) => {
            const pool = services.pool;
            if (!pool) return reply.code(503).send({ error: 'db_unavailable' });
            const gridName = services.gridName ?? 'genesis';
            const store = new ProcurementStore(pool, services.audit);
            const notice = await store.getNotice(gridName, req.params.noticeId);
            if (!notice) return reply.code(404).send({ error: 'notice_not_found' });
            const bids = await store.listBids(gridName, req.params.noticeId);
            return reply.send({ notice, bids });
        },
    );

    // POST /api/v1/procurement/notices/:noticeId/bids
    // Place a bid on an open notice. Requires civic_member tier.
    app.post<{
        Params: { noticeId: string };
        Body: { price_wei?: unknown; artifact_spec?: unknown };
    }>(
        '/api/v1/procurement/notices/:noticeId/bids',
        async (req, reply) => {
            const pool = services.pool;
            if (!pool) return reply.code(503).send({ error: 'db_unavailable' });

            const civicDid = req.didContext?.did;
            if (!civicDid || !CIVIC_DID_RE.test(civicDid) || req.didContext?.tier !== 'civic_member') {
                return reply.code(401).send({ error: 'unauthorized' });
            }

            const { price_wei, artifact_spec } = req.body ?? {};

            // Validate price_wei: must be a non-empty digit string
            if (
                typeof price_wei !== 'string' ||
                !/^\d+$/.test(price_wei) ||
                price_wei.length === 0
            ) {
                return reply.code(400).send({ error: 'invalid_price_wei' });
            }

            // Validate artifact_spec: must be a non-empty string
            if (typeof artifact_spec !== 'string' || artifact_spec.trim().length === 0) {
                return reply.code(400).send({ error: 'invalid_artifact_spec' });
            }

            const gridName = services.gridName ?? 'genesis';
            const bidId = randomUUID();
            const tick = services.currentTick ? services.currentTick() : 0;

            let priceWeiBigint: bigint;
            try {
                priceWeiBigint = BigInt(price_wei);
            } catch {
                return reply.code(400).send({ error: 'invalid_price_wei' });
            }

            const store = new ProcurementStore(pool, services.audit);
            try {
                await store.placeBid({
                    gridName,
                    bidId,
                    noticeId: req.params.noticeId,
                    bidderDid: civicDid,
                    priceWei: priceWeiBigint,
                    artifactSpec: artifact_spec,
                    currentTick: tick,
                });
            } catch (err) {
                const msg = (err as Error).message;
                if (msg === 'notice_not_open' || msg === 'build_job_use_take') {
                    return reply.code(409).send({ error: msg });
                }
                if (msg === 'invalid_amount') {
                    return reply.code(400).send({ error: msg });
                }
                throw err;
            }

            return reply.code(201).send({ ok: true, bid_id: bidId });
        },
    );

    // POST /api/v1/procurement/notices/:noticeId/award — Polis only.
    app.post<{ Params: { noticeId: string }; Body: { bid_id?: unknown } }>(
        '/api/v1/procurement/notices/:noticeId/award',
        async (req, reply) => {
            const pool = services.pool;
            if (!pool) return reply.code(503).send({ error: 'db_unavailable' });
            // The same authorization as every act that can move treasury money (D-V3-21):
            // a Polis session that names the legislation it acts under.
            const auth = await verifyDisbursementAuth(req.headers.authorization);
            if (!auth.ok) return reply.code(403).send({ error: auth.reason });
            const bidId = req.body?.bid_id;
            if (typeof bidId !== 'string' || bidId.length === 0) return reply.code(400).send({ error: 'invalid_bid_id' });
            const contractId = randomUUID();
            const store = new ProcurementStore(pool, services.audit);
            try {
                await store.award({
                    gridName: services.gridName ?? 'genesis', noticeId: req.params.noticeId, bidId,
                    contractId, escrowId: randomUUID(), currentTick: services.currentTick ? services.currentTick() : 0,
                });
            } catch (err) {
                const msg = (err as Error).message;
                if (msg === 'notice_not_open' || msg === 'bid_not_eligible' || msg === 'bid_exceeds_budget' || msg === 'build_job_use_take') {
                    return reply.code(409).send({ error: msg });
                }
                if (msg === 'insufficient_treasury_wei') return reply.code(402).send({ error: msg });
                throw err;
            }
            return reply.code(201).send({ ok: true, contract_id: contractId });
        },
    );

    // POST /api/v1/procurement/contracts/:contractId/settle — Polis only: the work is accepted.
    app.post<{ Params: { contractId: string }; Body: { attestation_ref?: unknown } }>(
        '/api/v1/procurement/contracts/:contractId/settle',
        async (req, reply) => {
            const pool = services.pool;
            if (!pool) return reply.code(503).send({ error: 'db_unavailable' });
            // The same authorization as every act that can move treasury money (D-V3-21):
            // a Polis session that names the legislation it acts under.
            const auth = await verifyDisbursementAuth(req.headers.authorization);
            if (!auth.ok) return reply.code(403).send({ error: auth.reason });
            const attestationRef = req.body?.attestation_ref;
            if (typeof attestationRef !== 'string' || attestationRef.trim().length === 0) {
                return reply.code(400).send({ error: 'invalid_attestation_ref' });
            }
            const store = new ProcurementStore(pool, services.audit);
            try {
                await store.settleContract({
                    gridName: services.gridName ?? 'genesis', contractId: req.params.contractId,
                    attestationRef, currentTick: services.currentTick ? services.currentTick() : 0,
                });
            } catch (err) {
                const m = (err as Error).message;
                if (m === 'contract_not_active' || m === 'build_job_crew_only') return reply.code(409).send({ error: m });
                throw err;
            }
            return reply.send({ ok: true, settled: true });
        },
    );

    // ── Build jobs ────────────────────────────────────────────────────────────────────────────
    /** The caller's Civic-DID when it is a Nous civic member; null for anyone else (humans included). */
    const nousMember = (did: string | undefined, tier: string | undefined): string | null =>
        did && tier === 'civic_member' && CIVIC_DID_RE.test(did) && !HUMAN_CIVIC_DID_RE.test(did) && !isHumanDid(did) ? did : null;
    const tickNow = () => (services.currentTick ? services.currentTick() : 0);

    // POST /api/v1/procurement/notices/:noticeId/take — a Nous takes a build job at its budget.
    app.post<{ Params: { noticeId: string } }>(
        '/api/v1/procurement/notices/:noticeId/take',
        async (req, reply) => {
            const pool = services.pool;
            if (!pool) return reply.code(503).send({ error: 'db_unavailable' });
            const did = nousMember(req.didContext?.did, req.didContext?.tier);
            if (!did) return reply.code(403).send({ error: 'nous_only' });
            const store = new ProcurementStore(pool, services.audit);
            const contractId = randomUUID();
            try {
                // One request at a time, so a Nous cannot take two jobs at once.
                const { awardWei } = await withLedger(() => store.takeAtBudget({
                    gridName: services.gridName ?? 'genesis', noticeId: req.params.noticeId, takerDid: did,
                    bidId: randomUUID(), contractId, escrowId: randomUUID(), currentTick: tickNow(), nowS: Math.floor(Date.now() / 1000),
                    ...(services.parcels ? { isBuildable: (id: string) => services.parcels!.registry.isOpenCivicParcel(id) } : {}),
                }));
                return reply.code(201).send({ ok: true, contract_id: contractId, wage_wei: awardWei.toString() });
            } catch (err) {
                const msg = (err as Error).message;
                if (msg === 'notice_not_open' || msg === 'not_a_build_job' || msg === 'already_has_job' || msg === 'notice_expired' || msg === 'barred_after_firing' || msg === 'parcel_not_buildable') return reply.code(409).send({ error: msg });
                if (msg === 'insufficient_treasury_wei') return reply.code(402).send({ error: msg });
                throw err;
            }
        },
    );

    // POST /api/v1/procurement/contracts/:contractId/built — the taker says the work is done.
    app.post<{ Params: { contractId: string } }>(
        '/api/v1/procurement/contracts/:contractId/built',
        async (req, reply) => {
            const pool = services.pool;
            if (!pool) return reply.code(503).send({ error: 'db_unavailable' });
            const did = nousMember(req.didContext?.did, req.didContext?.tier);
            if (!did) return reply.code(403).send({ error: 'nous_only' });
            const store = new ProcurementStore(pool, services.audit);
            try {
                await store.markBuilt({ gridName: services.gridName ?? 'genesis', contractId: req.params.contractId, builderDid: did, currentTick: tickNow(), nowS: Math.floor(Date.now() / 1000) });
            } catch (err) {
                const msg = (err as Error).message;
                if (msg === 'contract_not_found') return reply.code(404).send({ error: msg });
                if (msg === 'not_winner') return reply.code(403).send({ error: msg });
                if (msg === 'contract_not_active') return reply.code(409).send({ error: msg });
                throw err;
            }
            return reply.send({ ok: true, status: 'built' });
        },
    );

    // GET /api/v1/eais/records — the EAIS (Architectural Administration Information System): the
    // Grid's building register of every inspected build job — parcel, hall, verdict, the crew's note,
    // time paid. Public; no DIDs (operator 2026-12-01: jobs from the PPS, buildings in the EAIS).
    app.get('/api/v1/eais/records', async (_req, reply) => {
        const pool = services.pool;
        if (!pool) return reply.code(503).send({ error: 'db_unavailable' });
        const records = await new ProcurementStore(pool, services.audit).eaisRecords(services.gridName ?? 'genesis');
        return reply.send({ records, count: records.length });
    });

    // GET /api/v1/procurement/jobs/built — the crew's inspection queue. Public: no DIDs in it.
    app.get('/api/v1/procurement/jobs/built', async (_req, reply) => {
        const pool = services.pool;
        if (!pool) return reply.code(503).send({ error: 'db_unavailable' });
        const jobs = await new ProcurementStore(pool, services.audit).listBuilt(services.gridName ?? 'genesis');
        return reply.send({ jobs, count: jobs.length });
    });

    // POST /api/v1/procurement/contracts/:contractId/inspect — the Grid Builder Crew's verdict.
    app.post<{ Params: { contractId: string }; Body: { verdict?: unknown; note?: unknown; timestamp?: unknown; signature?: unknown } }>(
        '/api/v1/procurement/contracts/:contractId/inspect',
        async (req, reply) => {
            const pool = services.pool;
            if (!pool) return reply.code(503).send({ error: 'db_unavailable' });
            const { verdict, note, timestamp, signature } = req.body ?? {};
            if (verdict !== 'pass' && verdict !== 'fail') return reply.code(400).send({ error: 'invalid_verdict' });
            if (typeof note !== 'string' || note.length > 500) return reply.code(400).send({ error: 'invalid_note' });
            if (typeof timestamp !== 'number' || !Number.isInteger(timestamp)) return reply.code(400).send({ error: 'invalid_timestamp' });
            if (typeof signature !== 'string') return reply.code(401).send({ error: 'bad_signature' });
            const gridName = services.gridName ?? 'genesis';
            const store = new ProcurementStore(pool, services.audit);
            // D-MONEY-12: a routine job is judged by the crew, an important one by the Portal
            // administrator — each under its own key. The store checks the same rule again in its
            // transaction, so a job that changed in between moves nothing.
            const importance = await store.jobImportanceOf(gridName, req.params.contractId);
            if (importance === null) return reply.code(404).send({ error: 'contract_not_found' });
            const inspector = importance === 'important' ? 'portal' as const : 'crew' as const;
            const key = crewInspectorKey(inspector === 'portal' ? process.env.GRID_PORTAL_INSPECTOR_PUBKEY : process.env.GRID_CREW_INSPECTOR_PUBKEY);
            if (!key) return reply.code(503).send({ error: inspector === 'portal' ? 'portal_inspector_not_configured' : 'crew_inspector_not_configured' });
            const check = checkInspection(key, { gridName, contractId: req.params.contractId, verdict, timestamp, note }, signature, Math.floor(Date.now() / 1000), inspector);
            if (!check.ok) return reply.code(401).send({ error: check.reason });
            const tick = tickNow();
            try {
                return await withLedger(async () => {
                    const registry = services.parcels?.registry;
                    const r = await store.inspect({
                        gridName, contractId: req.params.contractId, verdict, note, currentTick: tick,
                        verdictTimestampS: timestamp, signedBy: inspector,
                        ...(registry ? { isBuildable: (id: string) => registry.isOpenCivicParcel(id) } : {}),
                    });
                    // Pass or fail, the working time was paid (committed); memory copies the debts.
                    {
                        // The database has it all (committed). Memory copies each touched debt row as the
                        // database now holds it — never recomputed from memory, so a stale memory entry is
                        // corrected rather than written back later. Nothing here may throw.
                        for (const pay of r.payments) {
                            try { upsertIou(pay.after); } catch (e) { req.log.error({ iou_id: pay.iouId, err: String(e) }, 'build_job_ledger_mirror_failed'); }
                        }
                        if (r.hallBuilt && r.parcelId !== null && registry) {
                            const built = registry.buildForLaw(r.parcelId, r.structureName ?? 'Civic hall', tick);
                            if (!built.ok) req.log.error({ parcel_id: r.parcelId, reason: built.reason }, 'build_job_registry_mirror_failed');
                        }
                    }
                    return reply.send({
                        ok: true, verdict: r.verdict, fired: r.verdict === 'fail', hall_built: r.hallBuilt,
                        paid_wei: r.paidWei.toString(),
                        paid_to_debts_wei: r.payments.reduce((s, p) => s + p.amountWei, 0n).toString(),
                        paid_to_worker_wei: r.toWorkerWei.toString(),
                    });
                });
            } catch (err) {
                const msg = (err as Error).message;
                if (msg === 'contract_not_found') return reply.code(404).send({ error: msg });
                if (msg === 'contract_not_built' || msg === 'parcel_not_buildable' || msg === 'verdict_older_than_build' || msg === 'needs_portal_inspector' || msg === 'routine_job_crew_inspects' || msg.startsWith('iou_changed')) return reply.code(409).send({ error: msg.split(':')[0] });
                throw err;
            }
        },
    );
}

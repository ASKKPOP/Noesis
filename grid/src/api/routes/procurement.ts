/**
 * W — procurement member routes: members see open RFPs + place bids.
 *   GET  /api/v1/procurement/notices?status=open  — list notices (public-readable)
 *   GET  /api/v1/procurement/notices/:noticeId    — one notice + its bids (bidders as sha256(DID), P-PROCBID-02)
 *   POST /api/v1/procurement/notices/:noticeId/bids — place a bid (civic_member; one live bid per
 *        bidder per notice, artifact_spec ≤ 4000 chars — P-PROCBID-02)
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
 *   POST /api/v1/procurement/contracts/:contractId/design    — the taker sends its hall design (D-MONEY-14)
 *   POST /api/v1/procurement/contracts/:contractId/built     — the taker says it is built (a design first)
 *   GET  /api/v1/procurement/contracts/mine                  — a Nous reads its own contracts
 *   GET  /api/v1/procurement/jobs/built                      — what waits for the crew
 *   POST /api/v1/procurement/contracts/:contractId/inspect   — the crew's signed verdict (pass, fail,
 *                                                              or return: the design goes back to its Nous)
 * A pass pays the worker's debts first from the escrow, then the worker (economy/wage-split.ts).
 * A job a Nous takes, it must finish: there is no giving up (operator 2026-12-01, "it's law, may change").
 */
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { GridServices } from '../server.js';
import { AlreadyHasJobError, MAX_ARTIFACT_SPEC_CHARS, ProcurementStore } from '../../economy/procurement-store.js';
import { lifetimeTickFn } from '../../util/lifetime-tick.js';
import { verifyDisbursementAuth } from '../../civic-registry/government-session.js';
import { CIVIC_DID_RE, CIVIC_HUMAN_DID_PREFIX_RE as HUMAN_CIVIC_DID_RE } from '../../util/id-patterns.js';
import { isHumanDid } from '../../civic/roles.js';
import { withLedger } from './civic-parcels.js';
import { upsertIou } from '../../civic/credit-ledger.js';
import { checkInspection, crewInspectorKeys } from '../../civic/crew-inspector.js';
import { notify } from '../../operator-services/notifications.js';
import { parseHallDesign } from '../../economy/hall-design.js';
import { PROCUREMENT_HASH, PROCUREMENT_KEY, procurementNotice, procurementNoticeHash, procurementNous, readProcurementReceipt, type NoticeCas, type DesignCas, type ProcurementReceipt } from '../../economy/procurement-cas.js';

type CasFields = { procurement_cas_version?: unknown; operation_key?: unknown; expected_notice_sha256?: unknown; expected_design_sha256?: unknown; expected_returned_count?: unknown };
function hasProcurementCas(body: CasFields | undefined): boolean {
    return body?.procurement_cas_version !== undefined || body?.operation_key !== undefined || body?.expected_notice_sha256 !== undefined;
}
function noticeCas(body: CasFields | undefined, currentTick: () => number): NoticeCas | undefined {
    if (body?.procurement_cas_version !== 1 || typeof body.operation_key !== 'string' || !PROCUREMENT_KEY.test(body.operation_key) ||
        typeof body.expected_notice_sha256 !== 'string' || !PROCUREMENT_HASH.test(body.expected_notice_sha256)) return undefined;
    return { operationKey: body.operation_key, noticeHash: body.expected_notice_sha256, currentTick };
}
function designCas(body: CasFields | undefined, building: boolean): DesignCas | undefined {
    if (body?.procurement_cas_version !== 1 || typeof body.operation_key !== 'string' || !PROCUREMENT_KEY.test(body.operation_key) ||
        (typeof body.expected_design_sha256 !== 'string' || !PROCUREMENT_HASH.test(body.expected_design_sha256)) && (building || body.expected_design_sha256 !== null) ||
        typeof body.expected_returned_count !== 'number' || !Number.isSafeInteger(body.expected_returned_count) || body.expected_returned_count < 0) return undefined;
    return { operationKey: body.operation_key, designHash: body.expected_design_sha256 as string | null, returnedCount: body.expected_returned_count };
}
function versionedReceipt(receipt: ProcurementReceipt) {
    return { ok: true, procurement_cas_version: 1, civic_did: receipt.civic_did, receipt };
}
const versionConflict = (message: string) => ['procurement_notice_changed', 'procurement_design_changed', 'procurement_operation_conflict', 'procurement_role_changed'].includes(message);

export function registerProcurementRoutes(app: FastifyInstance, services: GridServices): void {
    // P-LIFETICK-01 (Wave-J2): every tick procurement stores or compares (deadline, created,
    // updated) is a lifetime tick, so a restart (clock back to 0) never reopens an expired notice.
    const tickNow = (): number => procurementTick(services);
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
    app.get<{ Params: { noticeId: string }; Querystring: { procurement_cas?: unknown } }>(
        '/api/v1/procurement/notices/:noticeId',
        async (req, reply) => {
            const pool = services.pool;
            if (!pool) return reply.code(503).send({ error: 'db_unavailable' });
            const gridName = services.gridName ?? 'genesis';
            const store = new ProcurementStore(pool, services.audit);
            const notice = await store.getNotice(gridName, req.params.noticeId);
            if (!notice) return reply.code(404).send({ error: 'notice_not_found' });
            if (req.query.procurement_cas !== undefined) {
                const did = nousMember(req.didContext?.did, req.didContext?.tier);
                if (!did || !await procurementNous(pool,gridName,did)) return reply.code(403).send({ error: 'nous_only' });
                if (req.query.procurement_cas !== '1' || notice.notice_id !== req.params.noticeId) return reply.code(400).send({ error: 'invalid_procurement_version' });
                reply.header('cache-control', 'private, no-store');
                return reply.send({ procurement_cas_version: 1, civic_did: did, lifetime_tick: tickNow(),
                    notice: procurementNotice(notice), notice_sha256: procurementNoticeHash(notice) });
            }
            const bids = await store.listBids(gridName, req.params.noticeId);
            // P-PROCBID-02: bidders appear only as sha256(bidder_did) (store.listBids).
            return reply.send({ notice, bids });
        },
    );

    // POST /api/v1/procurement/notices/:noticeId/bids
    // Place a bid on an open notice. Requires civic_member tier.
    app.post<{
        Params: { noticeId: string };
        Body: { price_wei?: unknown; artifact_spec?: unknown } & CasFields;
    }>(
        '/api/v1/procurement/notices/:noticeId/bids',
        async (req, reply) => {
            const pool = services.pool;
            if (!pool) return reply.code(503).send({ error: 'db_unavailable' });

            const civicDid = req.didContext?.did;
            if (!civicDid || !CIVIC_DID_RE.test(civicDid) || req.didContext?.tier !== 'civic_member') {
                return reply.code(401).send({ error: 'unauthorized' });
            }

            const cas = noticeCas(req.body, tickNow);
            if (hasProcurementCas(req.body) && !cas) return reply.code(400).send({ error: 'invalid_procurement_version' });
            if (cas && (!nousMember(req.didContext?.did, req.didContext?.tier) ||
                !await procurementNous(pool,services.gridName ?? 'genesis',civicDid))) return reply.code(403).send({ error: 'nous_only' });
            const { price_wei, artifact_spec } = req.body ?? {};

            // Validate price_wei: must be a non-empty digit string
            if (
                typeof price_wei !== 'string' ||
                !/^\d+$/.test(price_wei) ||
                price_wei.length === 0
            ) {
                return reply.code(400).send({ error: 'invalid_price_wei' });
            }

            // Validate artifact_spec: a non-empty string of at most MAX_ARTIFACT_SPEC_CHARS (P-PROCBID-02)
            if (typeof artifact_spec !== 'string' || artifact_spec.trim().length === 0 || artifact_spec.length > MAX_ARTIFACT_SPEC_CHARS) {
                return reply.code(400).send({ error: 'invalid_artifact_spec' });
            }

            const gridName = services.gridName ?? 'genesis';
            const bidId = randomUUID();
            const tick = tickNow();

            let priceWeiBigint: bigint;
            try {
                priceWeiBigint = BigInt(price_wei);
            } catch {
                return reply.code(400).send({ error: 'invalid_price_wei' });
            }

            const store = new ProcurementStore(pool, services.audit);
            try {
                const receipt = await store.placeBid({
                    gridName,
                    bidId,
                    noticeId: req.params.noticeId,
                    bidderDid: civicDid,
                    priceWei: priceWeiBigint,
                    artifactSpec: artifact_spec,
                    currentTick: tick,
                    ...(cas ? { cas } : {}),
                });
                if (receipt) return reply.code(201).send(versionedReceipt(receipt));
            } catch (err) {
                const msg = (err as Error).message;
                if (versionConflict(msg) || msg === 'notice_not_open' || msg === 'build_job_use_take' || msg === 'notice_expired' || msg === 'already_bid') {
                    return reply.code(409).send({ error: msg });
                }
                if (msg === 'invalid_amount') {
                    return reply.code(400).send({ error: msg });
                }
                if (msg === 'invalid_artifact_spec') {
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
                    contractId, escrowId: randomUUID(), currentTick: tickNow(),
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
                    attestationRef, currentTick: tickNow(),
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

    // POST /api/v1/procurement/notices/:noticeId/take — a Nous takes a build job at its budget.
    app.post<{ Params: { noticeId: string }; Body: CasFields }>(
        '/api/v1/procurement/notices/:noticeId/take',
        async (req, reply) => {
            const pool = services.pool;
            if (!pool) return reply.code(503).send({ error: 'db_unavailable' });
            const did = nousMember(req.didContext?.did, req.didContext?.tier);
            if (!did) return reply.code(403).send({ error: 'nous_only' });
            const cas = noticeCas(req.body, tickNow);
            if (hasProcurementCas(req.body) && !cas) return reply.code(400).send({ error: 'invalid_procurement_version' });
            if (cas && !await procurementNous(pool,services.gridName ?? 'genesis',did)) return reply.code(403).send({ error: 'nous_only' });
            if (cas && !services.parcels) return reply.code(503).send({ error: 'parcel_registry_unavailable' });
            const store = new ProcurementStore(pool, services.audit);
            const contractId = randomUUID();
            try {
                // One request at a time, so a Nous cannot take two jobs at once.
                const { awardWei, receipt } = await withLedger(() => store.takeAtBudget({
                    gridName: services.gridName ?? 'genesis', noticeId: req.params.noticeId, takerDid: did,
                    bidId: randomUUID(), contractId, escrowId: randomUUID(), currentTick: tickNow(), nowS: Math.floor(Date.now() / 1000),
                    ...(services.parcels ? { isBuildable: (id: string) => services.parcels!.registry.isOpenCivicParcel(id) } : {}),
                    ...(cas ? { cas } : {}),
                }));
                return reply.code(201).send(receipt ? versionedReceipt(receipt) : { ok: true, contract_id: contractId, wage_wei: awardWei.toString() });
            } catch (err) {
                // Name the job it holds, so a Nous that lost the id can still finish it (P-MYJOB-03).
                if (err instanceof AlreadyHasJobError) return reply.code(409).send({ error: 'already_has_job', contract_id: err.contractId, notice_id: err.noticeId });
                const msg = (err as Error).message;
                if (versionConflict(msg) || msg === 'notice_not_open' || msg === 'not_a_build_job' || msg === 'notice_expired' || msg === 'barred_after_firing' || msg === 'parcel_not_buildable') return reply.code(409).send({ error: msg });
                if (msg === 'insufficient_treasury_wei') return reply.code(402).send({ error: msg });
                throw err;
            }
        },
    );

    // GET /api/v1/procurement/contracts/mine — a Nous's own contracts, its live job first (P-MYJOB-01/02).
    app.get<{ Querystring: { first_design_cas?: unknown; procurement_cas?: unknown; receipt_operation_key?: unknown } }>('/api/v1/procurement/contracts/mine', async (req, reply) => {
        const pool = services.pool;
        if (!pool) return reply.code(503).send({ error: 'db_unavailable' });
        const did = nousMember(req.didContext?.did, req.didContext?.tier);
        if (!did) return reply.code(403).send({ error: 'nous_only' });
        const versioned = req.query.procurement_cas === '1';
        if ((req.query.procurement_cas !== undefined && !versioned) || (req.query.receipt_operation_key !== undefined && !versioned)) return reply.code(400).send({ error: 'invalid_procurement_version' });
        const gridName = services.gridName ?? 'genesis';
        if (versioned && !await procurementNous(pool,gridName,did)) return reply.code(403).send({ error: 'nous_only' });
        if (versioned) reply.header('cache-control', 'private, no-store');
        if (req.query.receipt_operation_key !== undefined) {
            const key = req.query.receipt_operation_key;
            if (typeof key !== 'string' || !PROCUREMENT_KEY.test(key)) return reply.code(400).send({ error: 'invalid_procurement_operation_key' });
            const receipt = await readProcurementReceipt(pool, gridName, did, key);
            if (!receipt) return reply.code(404).send({ error: 'procurement_receipt_not_found' });
            return reply.send({ procurement_cas_version: 1, civic_did: did, receipt });
        }
        const contracts = await new ProcurementStore(pool, services.audit).listMine(gridName, did);
        return reply.send({ contracts, count: contracts.length, ...(req.query.first_design_cas === '1' ? { first_design_cas_version: 1 } : {}),
            ...(versioned ? { procurement_cas_version: 1, civic_did: did, lifetime_tick: tickNow() } : {}) });
    });

    // POST /api/v1/procurement/contracts/:contractId/design — D-MONEY-14: the taker sends the hall it
    // designed; it may send it again while the job is active. The crew checks and lands it.
    app.post<{ Params: { contractId: string }; Body: { items?: unknown } & CasFields }>(
        '/api/v1/procurement/contracts/:contractId/design',
        async (req, reply) => {
            const pool = services.pool;
            if (!pool) return reply.code(503).send({ error: 'db_unavailable' });
            const did = nousMember(req.didContext?.did, req.didContext?.tier);
            if (!did) return reply.code(403).send({ error: 'nous_only' });
            const cas = designCas(req.body, false);
            if ((hasProcurementCas(req.body) || req.body?.expected_design_sha256 !== undefined || req.body?.expected_returned_count !== undefined) && !cas) return reply.code(400).send({ error: 'invalid_procurement_version' });
            if (cas && !await procurementNous(pool,services.gridName ?? 'genesis',did)) return reply.code(403).send({ error: 'nous_only' });
            const design = parseHallDesign(req.body?.items);
            if (!design.ok) return reply.code(400).send({ error: 'invalid_design', reason: design.reason });
            try {
                if (cas) {
                    const receipt = await new ProcurementStore(pool, services.audit).changeDesignVersion({
                        gridName: services.gridName ?? 'genesis', contractId: req.params.contractId, holderDid: did, cas,
                        design: { text: design.text, hash: design.sha256, items: design.items.length }, currentTick: tickNow(), nowS: Math.floor(Date.now() / 1000),
                    });
                    return reply.send(versionedReceipt(receipt));
                }
                await new ProcurementStore(pool, services.audit).setDesign({
                    gridName: services.gridName ?? 'genesis', contractId: req.params.contractId, holderDid: did,
                    designText: design.text, designSha256: design.sha256, items: design.items.length,
                    currentTick: tickNow(), nowS: Math.floor(Date.now() / 1000),
                });
            } catch (err) {
                const msg = (err as Error).message;
                if (msg === 'contract_not_found') return reply.code(404).send({ error: msg });
                if (msg === 'not_winner') return reply.code(403).send({ error: msg });
                if (versionConflict(msg) || msg === 'contract_not_active' || msg === 'not_a_build_job') return reply.code(409).send({ error: msg });
                throw err;
            }
            return reply.send({ ok: true, design_sha256: design.sha256, items: design.items.length });
        },
    );

    // POST /api/v1/procurement/contracts/:contractId/built — the taker says the work is done.
    app.post<{ Params: { contractId: string }; Body: CasFields }>(
        '/api/v1/procurement/contracts/:contractId/built',
        async (req, reply) => {
            const pool = services.pool;
            if (!pool) return reply.code(503).send({ error: 'db_unavailable' });
            const did = nousMember(req.didContext?.did, req.didContext?.tier);
            if (!did) return reply.code(403).send({ error: 'nous_only' });
            const store = new ProcurementStore(pool, services.audit);
            if (hasProcurementCas(req.body)) {
                const cas = designCas(req.body, true);
                if (!cas) return reply.code(400).send({ error: 'invalid_procurement_version' });
                if (!await procurementNous(pool,services.gridName ?? 'genesis',did)) return reply.code(403).send({ error: 'nous_only' });
                try {
                    const receipt = await store.changeDesignVersion({ gridName: services.gridName ?? 'genesis', contractId: req.params.contractId, holderDid: did, cas,
                        currentTick: tickNow(), nowS: Math.floor(Date.now() / 1000) });
                    if (await store.jobImportanceOf(services.gridName ?? 'genesis', req.params.contractId) === 'important') void notify(services, 'inspection.requested', { contract_id: req.params.contractId });
                    return reply.send(versionedReceipt(receipt));
                } catch (err) {
                    const msg = (err as Error).message;
                    if (versionConflict(msg) || msg === 'no_design') return reply.code(409).send({ error: msg });
                    throw err;
                }
            }
            const expectedSha = req.body?.expected_design_sha256;
            const expectedReturns = req.body?.expected_returned_count;
            const conditional = expectedSha !== undefined || expectedReturns !== undefined;
            if (conditional) {
                if (typeof expectedSha !== 'string' || !/^[0-9a-f]{64}$/.test(expectedSha) || expectedReturns !== 0) {
                    return reply.code(400).send({ error: 'invalid_first_design_version' });
                }
                const built = await store.markFirstDesignBuilt({ gridName: services.gridName ?? 'genesis', contractId: req.params.contractId, builderDid: did, expectedDesignSha256: expectedSha, currentTick: tickNow(), nowS: Math.floor(Date.now() / 1000) });
                if (!built) return reply.code(409).send({ error: 'first_design_not_current' });
                if (await store.jobImportanceOf(services.gridName ?? 'genesis', req.params.contractId) === 'important') void notify(services, 'inspection.requested', { contract_id: req.params.contractId });
                return reply.send({ ok: true, status: 'built', design_sha256: expectedSha, returned_count: 0 });
            }
            try {
                await store.markBuilt({ gridName: services.gridName ?? 'genesis', contractId: req.params.contractId, builderDid: did, currentTick: tickNow(), nowS: Math.floor(Date.now() / 1000) });
            } catch (err) {
                const msg = (err as Error).message;
                if (msg === 'contract_not_found') return reply.code(404).send({ error: msg });
                if (msg === 'not_winner') return reply.code(403).send({ error: msg });
                if (msg === 'contract_not_active' || msg === 'no_design') return reply.code(409).send({ error: msg });
                throw err;
            }
            if (await store.jobImportanceOf(services.gridName ?? 'genesis', req.params.contractId) === 'important') void notify(services, 'inspection.requested', { contract_id: req.params.contractId });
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

    // POST /api/v1/procurement/contracts/:contractId/inspect — the Grid Builder Crew's verdict on a
    // ROUTINE job (D-MONEY-12). An important job is judged by the Portal administrator through the
    // Portal Manager (portal/inspections.ts); the store refuses a crew verdict on it.
    // D-PQC-03: with GRID_CREW_INSPECTOR_PQ_PUBKEY set, the verdict is the v2 text with both
    // `signature` (Ed25519) and `signature_pq` (ML-DSA-65); without it, v1 with `signature` only.
    app.post<{ Params: { contractId: string }; Body: { verdict?: unknown; note?: unknown; timestamp?: unknown; signature?: unknown; signature_pq?: unknown } }>(
        '/api/v1/procurement/contracts/:contractId/inspect',
        async (req, reply) => {
            if (!services.pool) return reply.code(503).send({ error: 'db_unavailable' });
            const keys = crewInspectorKeys(process.env.GRID_CREW_INSPECTOR_PUBKEY, process.env.GRID_CREW_INSPECTOR_PQ_PUBKEY);
            if (!keys) return reply.code(503).send({ error: 'crew_inspector_not_configured' });
            const { verdict, note, timestamp, signature, signature_pq: signaturePq } = req.body ?? {};
            if (verdict !== 'pass' && verdict !== 'fail' && verdict !== 'return') return reply.code(400).send({ error: 'invalid_verdict' });
            // A return carries the crew checker's reasons, so its note is never empty.
            if (typeof note !== 'string' || note.length > 500 || (verdict === 'return' && note.length === 0)) return reply.code(400).send({ error: 'invalid_note' });
            if (typeof timestamp !== 'number' || !Number.isInteger(timestamp)) return reply.code(400).send({ error: 'invalid_timestamp' });
            if (typeof signature !== 'string') return reply.code(401).send({ error: 'bad_signature' });
            const gridName = services.gridName ?? 'genesis';
            if (signaturePq !== undefined && typeof signaturePq !== 'string') return reply.code(401).send({ error: 'bad_signature' });
            const check = checkInspection(keys, { gridName, contractId: req.params.contractId, verdict, timestamp, note }, { signature, signaturePq }, Math.floor(Date.now() / 1000), 'crew');
            if (!check.ok) return reply.code(check.reason === 'pq_key_not_configured' ? 409 : 401).send({ error: check.reason });
            const out = await applyVerdict(services, {
                contractId: req.params.contractId, verdict, note, timestamp, inspector: 'crew', inspectorRef: 'crew', signature,
                ...(check.version === 2 ? { signaturePq: signaturePq as string } : {}),
            }, req.log);
            return reply.code(out.status).send(out.body);
        },
    );
}

/**
 * P-LIFETICK-01: the lifetime tick procurement stores and compares (0 when no clock is wired,
 * as before). Shared by the member routes and applyVerdict (the crew's and the Portal's verdicts).
 */
function procurementTick(services: GridServices): number {
    const fn = lifetimeTickFn(services);
    return fn ? fn() : 0;
}

/**
 * Apply a verdict whose signature the caller has checked: the store pays the working time (debts
 * first), fires on a fail, builds the hall on a pass, all in one transaction under the ledger lock;
 * then memory copies the touched debt rows and the hall. Shared by the crew's route and the Portal
 * administrator's (D-MONEY-12). Never throws for a refusal: it returns the HTTP answer.
 */
export async function applyVerdict(
    services: GridServices,
    v: { contractId: string; note: string; timestamp: number; inspectorRef: string; signature: string; signaturePq?: string }
        & ({ verdict: 'pass' | 'fail'; inspector: 'crew' | 'portal' } | { verdict: 'return'; inspector: 'crew' }),
    log: { error: (o: object, m: string) => void },
): Promise<{ status: number; body: Record<string, unknown> }> {
    const pool = services.pool;
    if (!pool) return { status: 503, body: { error: 'db_unavailable' } };
    const gridName = services.gridName ?? 'genesis';
    const store = new ProcurementStore(pool, services.audit);
    const tick = procurementTick(services);
    try {
        return await withLedger(async () => {
            const registry = services.parcels?.registry;
            const r = await store.inspect({
                gridName, contractId: v.contractId, verdict: v.verdict, note: v.note, currentTick: tick,
                verdictTimestampS: v.timestamp, signedBy: v.inspector, inspectorRef: v.inspectorRef, signature: v.signature,
                ...(v.signaturePq ? { signaturePq: v.signaturePq } : {}),
                ...(registry ? { isBuildable: (id: string) => registry.isOpenCivicParcel(id) } : {}),
            });
            // The database has it all (committed). Memory copies each touched debt row as the database
            // now holds it — never recomputed from memory. Nothing here may throw.
            for (const pay of r.payments) {
                try { upsertIou(pay.after); } catch (e) { log.error({ iou_id: pay.iouId, err: String(e) }, 'build_job_ledger_mirror_failed'); }
            }
            if (r.hallBuilt && r.parcelId !== null && registry) {
                const built = registry.buildForLaw(r.parcelId, r.structureName ?? 'Civic hall', tick);
                if (!built.ok) log.error({ parcel_id: r.parcelId, reason: built.reason }, 'build_job_registry_mirror_failed');
            }
            if (r.verdict === 'return') return { status: 200, body: { ok: true, verdict: 'return', returned_count: r.returnedCount } };
            return { status: 200, body: {
                ok: true, verdict: r.verdict, fired: r.verdict === 'fail', hall_built: r.hallBuilt,
                paid_wei: r.paidWei.toString(),
                paid_to_debts_wei: r.payments.reduce((s, p) => s + p.amountWei, 0n).toString(),
                paid_to_worker_wei: r.toWorkerWei.toString(),
            } };
        });
    } catch (err) {
        const msg = (err as Error).message;
        if (msg === 'contract_not_found') return { status: 404, body: { error: msg } };
        if (msg === 'contract_not_built' || msg === 'parcel_not_buildable' || msg === 'verdict_older_than_build'
            || msg === 'needs_portal_inspector' || msg === 'routine_job_crew_inspects' || msg === 'return_crew_only'
            || msg === 'not_a_build_job' || msg.startsWith('iou_changed')) {
            return { status: 409, body: { error: msg.split(':')[0] } };
        }
        throw err;
    }
}


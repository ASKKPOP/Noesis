/**
 * Phase 47 Police v3 — Plan 1 (POL-01/02): complaint + investigation.
 *
 *   POST /api/v1/police/complaint                       — a member files a complaint (POL-01)
 *   POST /api/v1/police/complaint/:complaintId/investigate — Police open an investigation (POL-02)
 *   GET  /api/v1/police/complaints                      — list complaints
 *
 * A complaint is open to every citizen. Police acts — opening an investigation, filing a
 * charge, executing a convicted sanction — need an active Police officer, whom the Polis
 * appoints and removes by law (D-POL-01, operator 2026-12-04; overturns D-SEC-07). A complaint
 * and an investigation carry NO punitive power — sanctions require Government conviction
 * (Plan 2). There is no operator-direct or Police-direct sanction path (D-V3-18).
 *
 *   GET  /api/v1/police/officers              — the active officers (civic)
 *
 * D-POL-02/03 (operator 2026-12-04): officers are appointed and removed only by an enacted Polis
 * vote (police-law.ts), and a charge or an appeal is decided only by a jury of Nous (court/).
 * The Government-session routes (appoint, remove, convict, resolve appeal) are removed.
 */
import { CivicEvidenceStore, CivicEvidenceConflict, selection, command } from '../../police/civic-evidence.js';
import { AppealCasStore, appealCommand } from '../../police/appeal-cas.js';
import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { GridServices } from '../server.js';
import { PoliceStore, ChargeNotConvictedError, InvestigationNotOpenError, ComplaintNotOpenError, DuplicateAppealError, disputeAccused } from '../../police/police-store.js';
import { SANCTION_TYPES, type SanctionType } from '../../police/types.js';
import { policeBody, policeCandidates, policeOperationKey, policeReceipt, executePolice, PoliceCasError, type PoliceAction } from '../../police/configured-police.js';
import { lifetimeTickFn } from '../../util/lifetime-tick.js';
import { CIVIC_DID_RE } from '../../util/id-patterns.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const sha256Hex = (s: string): string => createHash('sha256').update(s).digest('hex');
const isSanction = (s: unknown): s is SanctionType => typeof s === 'string' && SANCTION_TYPES.includes(s as SanctionType);

/** D-POL-01 / P-POLICE-01 — the caller must be a Civic-DID bearer who is an ACTIVE Police officer
 *  of this Grid. Returns the officer's Civic-DID, or null after sending 401 / 403. */
export async function requireOfficer(
    req: FastifyRequest, reply: FastifyReply, store: PoliceStore, grid: string,
): Promise<string | null> {
    const caller = req.didContext?.did;
    if (!caller || req.didContext?.tier !== 'civic_member' || !CIVIC_DID_RE.test(caller)) {
        await reply.code(401).send({ error: 'civic_did_required' });
        return null;
    }
    if (!(await store.isActiveOfficer(grid, caller))) {
        await reply.code(403).send({ error: 'police_officer_required' });
        return null;
    }
    return caller;
}

/** The versioned branch accepts only a host-derived CAS, never caller-selected sentencing. */
export async function policeConfiguredWrite(req: FastifyRequest, reply: FastifyReply, services: GridServices, action: PoliceAction, id: string, body: unknown) {
    const pool = services.pool, audit = services.audit, tick = lifetimeTickFn(services);
    if (!pool || !audit || !tick) return reply.code(503).send({ error: 'police_unavailable' });
    const did = req.didContext?.did;
    if (!did || req.didContext?.tier !== 'civic_member' || !CIVIC_DID_RE.test(did)) return reply.code(401).send({ error: 'civic_did_required' });
    if (!policeBody(body)) return reply.code(400).send({ error: 'invalid_police_cas' });
    const now = tick();
    if (!Number.isSafeInteger(now) || now < 0) return reply.code(503).send({ error: 'police_unavailable' });
    try {
        const receipt = await executePolice(pool,audit,services.gridName ?? 'genesis',did,action,id,body,now);
        return reply.code(201).send({ police_cas_version:1,civic_did:did,receipt });
    } catch (err) {
        if (err instanceof PoliceCasError) return reply.code(409).send({ error:'police_cas_conflict' });
        throw err;
    }
}

export function registerPoliceRoutes(app: FastifyInstance, services: GridServices): void {
    const grid = services.gridName ?? 'genesis';
    const tick = (): number => (services.currentTick ? services.currentTick() : 0);

    // POL-01 — file a complaint (any civic member).
    app.post<{ Body: { accused_civic_did?: unknown; cited_law_id?: unknown; evidence_event_ids?: unknown } }>(
        '/api/v1/police/complaint',
        async (req, reply) => {
            const complainant = req.didContext?.did;
            if (!complainant || req.didContext?.tier !== 'civic_member' || !CIVIC_DID_RE.test(complainant)) {
                return reply.code(401).send({ error: 'civic_did_required' });
            }
            const pool = services.pool; const audit = services.audit;
            if (!pool || !audit) return reply.code(503).send({ error: 'police_unavailable' });

            const versioned = req.body as Record<string, unknown>;
            if(versioned&&Object.hasOwn(versioned,'civic_preview_version')){
                const now=lifetimeTickFn(services);
                if(!now||versioned.civic_preview_version!==1||Object.keys(versioned).sort().join(',')!=='civic_preview_version,selection'||!selection(versioned.selection))return reply.code(400).send({error:'invalid_complaint_cas'});
                reply.header('Cache-Control','private, no-store');
                const candidate=await new CivicEvidenceStore(pool,audit).preview(grid,complainant,versioned.selection);
                return candidate?reply.send({civic_cas_version:1,civic_did:complainant,lifetime_tick:now(),candidate}):reply.code(404).send({error:'complaint_source_not_found'});
            }
            if (versioned && Object.hasOwn(versioned, 'civic_cas_version')) {
                const { selection: selected, ...cmd } = versioned;
                const now = lifetimeTickFn(services);
                if (!now || !command(cmd) || !selection(selected)) return reply.code(400).send({ error: 'invalid_complaint_cas' });
                try { const receipt = await new CivicEvidenceStore(pool,audit).fileComplaint(grid,complainant,cmd,selected,now); return reply.code(201).send({ receipt }); }
                catch (err) { if (err instanceof CivicEvidenceConflict) return reply.code(409).send({ error:'complaint_conflict' }); throw err; }
            }
            const accused = typeof req.body?.accused_civic_did === 'string' ? req.body.accused_civic_did.trim() : '';
            const citedLaw = typeof req.body?.cited_law_id === 'string' ? req.body.cited_law_id.trim() : '';
            if (!CIVIC_DID_RE.test(accused)) return reply.code(400).send({ error: 'invalid_accused_civic_did' });
            if (accused === complainant) return reply.code(400).send({ error: 'cannot_accuse_self' });
            if (!UUID_RE.test(citedLaw)) return reply.code(400).send({ error: 'invalid_cited_law_id' });
            const evidence = Array.isArray(req.body?.evidence_event_ids) ? (req.body.evidence_event_ids as unknown[]).map(String) : [];
            const evidenceChainHash = sha256Hex([...evidence].sort().join(','));

            const complaintId = await new PoliceStore(pool, audit).fileComplaint({
                gridName: grid, complainantDid: complainant, accusedDid: accused,
                citedLawId: citedLaw, evidenceChainHash, tick: tick(),
            });
            return reply.code(201).send({ complaint_id: complaintId, status: 'filed' });
        },
    );

    // POL-02 — open an investigation from a filed complaint.
    app.post<{ Params: { complaintId: string }; Body: Record<string, unknown> }>(
        '/api/v1/police/complaint/:complaintId/investigate',
        async (req, reply) => {
            if (req.body && typeof req.body === 'object' && 'police_cas_version' in req.body) return policeConfiguredWrite(req,reply,services,'police_investigate_complaint',req.params.complaintId,req.body);
            const pool = services.pool; const audit = services.audit;
            if (!pool || !audit) return reply.code(503).send({ error: 'police_unavailable' });
            const store = new PoliceStore(pool, audit);
            if (!(await requireOfficer(req, reply, store, grid))) return reply;
            const complaintId = req.params.complaintId;
            if (!UUID_RE.test(complaintId)) return reply.code(400).send({ error: 'invalid_complaint_id' });

            const complaint = await store.getComplaint(grid, complaintId);
            if (!complaint) return reply.code(404).send({ error: 'unknown_complaint' });
            if (complaint.status !== 'filed') return reply.code(409).send({ error: 'complaint_not_open', status: complaint.status });

            // P-POLICE-08: openInvestigation claims the complaint atomically; a losing race gets 409.
            let investigationId: string;
            try {
                investigationId = await store.openInvestigation({ gridName: grid, complaintId, tick: tick() });
            } catch (err) {
                if (err instanceof ComplaintNotOpenError) return reply.code(409).send({ error: 'complaint_not_open' });
                throw err;
            }
            return reply.code(201).send({ investigation_id: investigationId, complaint_id: complaintId, status: 'open' });
        },
    );

    // List complaints (optionally ?accused=<civicDid> or ?status=<status>).
    app.get<{ Querystring: { accused?: string; status?: string; civic_cas?:string; selected?:string; receipt_operation_key?:string } }>(
        '/api/v1/police/complaints',
        async (req, reply) => {
            if (req.didContext?.tier !== 'civic_member') return reply.code(401).send({ error: 'civic_did_required' });
            const pool = services.pool; const audit = services.audit;
            if (!pool || !audit) return reply.code(503).send({ error: 'police_unavailable' });
            if(req.query.civic_cas!==undefined){
                const actor=req.didContext.did;
                if(req.query.civic_cas!=='1')return reply.code(400).send({error:'invalid_complaint_cas'});
                reply.header('Cache-Control','private, no-store');
                const store=new CivicEvidenceStore(pool,audit), key=req.query.receipt_operation_key;
                if(key!==undefined){
                    if(req.query.selected!==undefined)return reply.code(400).send({error:'invalid_complaint_cas'});
                    const receipt=await store.ownReceipt(grid,actor,key);
                    return receipt?.action==='police_complaint'?reply.send({receipt}):reply.code(404).send({error:'complaint_receipt_not_found'});
                }
                return reply.code(400).send({error:'invalid_complaint_cas'});
            }
            const accused = typeof req.query.accused === 'string' && CIVIC_DID_RE.test(req.query.accused) ? req.query.accused : undefined;
            const status = typeof req.query.status === 'string' ? req.query.status : undefined;
            const complaints = await new PoliceStore(pool, audit).listComplaints(grid, { accusedDid: accused, status });
            return reply.send({ complaints, count: complaints.length });
        },
    );

    // POL-03 — a Police officer files formal charges with the Government court (D-POL-01).
    app.post<{ Body: { investigation_id?: unknown; accused_civic_did?: unknown; alleged_law_id?: unknown; evidence_event_ids?: unknown; recommended_sanction?: unknown } }>(
        '/api/v1/police/charge',
        async (req, reply) => {
            const pool = services.pool; const audit = services.audit;
            if (!pool || !audit) return reply.code(503).send({ error: 'police_unavailable' });
            const versioned=req.body as Record<string,unknown>;
            if(versioned&&Object.hasOwn(versioned,'civic_cas_version')){
                const actor=req.didContext?.did,now=lifetimeTickFn(services),{investigation_id:id,...cmd}=versioned;
                if(!actor||req.didContext?.tier!=='civic_member')return reply.code(401).send({error:'civic_did_required'});
                if(!now||typeof id!=='string'||!command(cmd))return reply.code(400).send({error:'invalid_charge_cas'});
                try{const receipt=await new CivicEvidenceStore(pool,audit).fileCharge(grid,actor,cmd,id,now);return reply.code(201).send({receipt});}
                catch(err){if(err instanceof CivicEvidenceConflict)return reply.code(409).send({error:'charge_conflict'});throw err;}
            }
            const store = new PoliceStore(pool, audit);
            if (!(await requireOfficer(req, reply, store, grid))) return reply;
            const investigationId = typeof req.body?.investigation_id === 'string' ? req.body.investigation_id.trim() : '';
            const accused = typeof req.body?.accused_civic_did === 'string' ? req.body.accused_civic_did.trim() : '';
            const allegedLaw = typeof req.body?.alleged_law_id === 'string' ? req.body.alleged_law_id.trim() : '';
            if (!UUID_RE.test(investigationId)) return reply.code(400).send({ error: 'invalid_investigation_id' });
            if (!CIVIC_DID_RE.test(accused)) return reply.code(400).send({ error: 'invalid_accused_civic_did' });
            if (!UUID_RE.test(allegedLaw)) return reply.code(400).send({ error: 'invalid_alleged_law_id' });
            if (!isSanction(req.body?.recommended_sanction)) return reply.code(400).send({ error: 'invalid_recommended_sanction' });
            const evidence = Array.isArray(req.body?.evidence_event_ids) ? (req.body.evidence_event_ids as unknown[]).map(String) : [];
            const evidenceSummaryHash = sha256Hex([...evidence].sort().join(','));

            // P-POLICE-03: a charge cites an OPEN investigation of this Grid whose source names the
            // same accused — the complaint's accused, or the dispute party who did not raise it.
            const inv = await store.getInvestigation(grid, investigationId);
            if (!inv) return reply.code(404).send({ error: 'unknown_investigation' });
            if (inv.status !== 'open') return reply.code(409).send({ error: 'investigation_not_open', status: inv.status });
            let sourceAccused: string | null = null;
            if (inv.source_type === 'complaint') {
                sourceAccused = (await store.getComplaint(grid, inv.source_ref))?.accused_civic_did ?? null;
            } else if (inv.source_type === 'marketplace_dispute') {
                const d = await store.getDispute(grid, inv.source_ref);
                sourceAccused = d ? disputeAccused(d) : null;
            }
            if (sourceAccused !== accused) return reply.code(409).send({ error: 'accused_not_in_investigation' });

            // P-POLICE-07: fileCharges claims the investigation atomically; a losing race gets 409.
            let chargeId: string;
            try {
                chargeId = await store.fileCharges({
                    gridName: grid, investigationId, accusedDid: accused, allegedLawId: allegedLaw,
                    evidenceSummaryHash, recommendedSanction: req.body.recommended_sanction, tick: tick(),
                });
            } catch (err) {
                if (err instanceof InvestigationNotOpenError) return reply.code(409).send({ error: 'investigation_not_open' });
                throw err;
            }
            // D-POL-03: the charge goes to a jury of Nous drawn at random (or waits for one).
            const caseId = services.court ? await services.court.openTrial(chargeId) : null;
            return reply.code(201).send({ charge_id: chargeId, status: 'filed', case_id: caseId });
        },
    );

    // POL-04 — an officer executes a sanction, ONLY against a CONVICTED charge. The
    // conviction (government_only, above) is the constitutional gate; no operator/Police-
    // direct sanction path exists (D-V3-18).
    app.post<{ Params: { chargeId: string }; Body: { sanction_type?: unknown; duration_ticks?: unknown; community_id?: unknown; amount_wei?: unknown; police_cas_version?: unknown } }>(
        '/api/v1/police/charge/:chargeId/execute-sanction',
        async (req, reply) => {
            if (req.body && typeof req.body === 'object' && 'police_cas_version' in req.body) return policeConfiguredWrite(req,reply,services,'police_execute_sanction',req.params.chargeId,req.body);
            const versioned=req.body as Record<string,unknown>;
            if(versioned&&Object.hasOwn(versioned,'civic_cas_version')){
                const actor=req.didContext?.did,now=lifetimeTickFn(services),pool=services.pool,audit=services.audit;
                if(!actor||req.didContext?.tier!=='civic_member')return reply.code(401).send({error:'civic_did_required'});
                if(!now||!pool||!audit||!command(versioned))return reply.code(400).send({error:'invalid_sanction_cas'});
                try{const receipt=await new CivicEvidenceStore(pool,audit).executeSanction(grid,actor,versioned,req.params.chargeId,now);return reply.code(201).send({receipt});}
                catch(err){if(err instanceof CivicEvidenceConflict)return reply.code(409).send({error:'sanction_conflict'});throw err;}
            }
            const pool = services.pool; const audit = services.audit;
            if (!pool || !audit) return reply.code(503).send({ error: 'police_unavailable' });
            const store = new PoliceStore(pool, audit);
            if (!(await requireOfficer(req, reply, store, grid))) return reply;
            const chargeId = req.params.chargeId;
            if (!UUID_RE.test(chargeId)) return reply.code(400).send({ error: 'invalid_charge_id' });

            const charge = await store.getCharge(grid, chargeId);
            if (!charge) return reply.code(404).send({ error: 'unknown_charge' });
            if (charge.status !== 'convicted') return reply.code(403).send({ error: 'no_conviction', status: charge.status });

            // SECURITY 2026-07-10 (D-SEC-07): the executed sanction is BOUND to the charge
            // that the Government convicted — the executor does NOT choose it. Any
            // body-supplied sanction_type / amount_wei / duration_ticks is IGNORED, so a
            // convicted 'warning' can never be executed as a 'freeze'/'exile', nor a 'fine'
            // credited an attacker-chosen amount. Only an active officer reaches here (D-POL-01).
            const sanctionType = charge.recommended_sanction;
            const accused = charge.accused_civic_did;

            // Apply the material effect. recommended_sanction is the sanction KIND only;
            // the exact fine amount / freeze duration are NOT carried on the charge in v3.0
            // and MUST NOT be taken from the untrusted request body. A monetary 'fine' is
            // therefore recorded with amount=null (no arbitrary treasury credit); binding an
            // exact amount is a follow-up that carries it on the charge at conviction time.
            // 'fine' (amount deferred), 'warning', and 'exile' are recorded only.

            // P-POLICE-04: recordSanction claims the charge atomically; a losing race gets 409.
            let sanctionId: string;
            try {
                sanctionId = await store.recordSanction({
                    gridName: grid, chargeId, accusedDid: accused, sanctionType,
                    durationTicks: null, communityId: null, amountWei: null, tick: tick(), applyFreeze: !!services.civicDidStore,
                });
            } catch (err) {
                if (err instanceof ChargeNotConvictedError) return reply.code(409).send({ error: 'charge_not_convicted' });
                throw err;
            }
            return reply.code(201).send({ sanction_id: sanctionId, sanction_type: sanctionType, charge_id: chargeId });
        },
    );

    // POL-04 appeals — the sanctioned party appeals their executed sanction (civic).
    // It routes to the Government; only the accused may appeal their own sanction.
    app.get<{Querystring:{appeal_cas?:unknown;sanction_id?:unknown;receipt_operation_key?:unknown}}>('/api/v1/gov/appeal',async(req,reply)=>{
        const did=req.didContext?.did;
        if(!did||req.didContext?.tier!=='civic_member'||!CIVIC_DID_RE.test(did))return reply.code(401).send({error:'civic_did_required'});
        if(req.query.appeal_cas!=='1')return reply.code(400).send({error:'invalid_appeal_version'});
        const pool=services.pool,lifetime=lifetimeTickFn(services);
        if(!pool||!lifetime)return reply.code(503).send({error:'appeal_unavailable'});
        const store=new AppealCasStore(pool),key=req.query.receipt_operation_key,target=req.query.sanction_id;
        reply.header('cache-control','private, no-store');
        if(key!==undefined){
            if(typeof key!=='string'||!UUID_RE.test(key)||target!==undefined)return reply.code(400).send({error:'invalid_appeal_query'});
            const receipt=await store.receipt(grid,did,key);
            return receipt?reply.send({receipt}):reply.code(404).send({error:'appeal_receipt_not_found'});
        }
        if(target!==undefined&&(typeof target!=='string'||!UUID_RE.test(target)))return reply.code(400).send({error:'invalid_appeal_query'});
        const sanctions=await store.scope(grid,did,target);
        if(!sanctions)return reply.code(403).send({error:'appeal_role_required'});
        if(target!==undefined&&sanctions.length!==1)return reply.code(404).send({error:'unknown_own_sanction'});
        return reply.send({appeal_cas_version:1,civic_did:did,lifetime_tick:lifetime(),sanctions,count:sanctions.length});
    });
    app.post<{ Body: { sanction_id?: unknown; grounds?: unknown; appeal_cas_version?: unknown; operation_key?: unknown; expected_sanction_sha256?: unknown } }>(
        '/api/v1/gov/appeal',
        async (req, reply) => {
            const caller = req.didContext?.did;
            if (!caller || req.didContext?.tier !== 'civic_member' || !CIVIC_DID_RE.test(caller)) {
                return reply.code(401).send({ error: 'civic_did_required' });
            }
            const pool = services.pool; const audit = services.audit;
            if (!pool || !audit) return reply.code(503).send({ error: 'police_unavailable' });
            if(req.body&&['appeal_cas_version','operation_key','expected_sanction_sha256'].some(k=>Object.hasOwn(req.body,k))){
                const command=appealCommand(req.body),lifetime=lifetimeTickFn(services);
                if(!command)return reply.code(400).send({error:'invalid_appeal_command'});
                if(!lifetime||!services.court)return reply.code(503).send({error:'appeal_unavailable'});
                const receipt=await new AppealCasStore(pool).file(grid,caller,command,lifetime);
                return receipt?reply.code(201).send({receipt}):reply.code(409).send({error:'appeal_conflict'});
            }
            const sanctionId = typeof req.body?.sanction_id === 'string' ? req.body.sanction_id.trim() : '';
            const rawGrounds = req.body?.grounds;
            if (!UUID_RE.test(sanctionId)) return reply.code(400).send({ error: 'invalid_sanction_id' });
            if (typeof rawGrounds !== 'string' || rawGrounds.trim().length === 0) {
                return reply.code(400).send({ error: 'empty_grounds' });
            }
            if (rawGrounds.length > 4000) {
                return reply.code(400).send({ error: 'grounds_too_long' });
            }
            const grounds = rawGrounds.trim();

            const store = new PoliceStore(pool, audit);
            const sanction = await store.getSanction(grid, sanctionId);
            if (!sanction) return reply.code(404).send({ error: 'unknown_sanction' });
            if (sanction.accused_civic_did !== caller) return reply.code(403).send({ error: 'not_your_sanction' });

            let appealId: string;
            try {
                appealId = await store.fileAppeal({ gridName: grid, sanctionId, appellantDid: caller, grounds, tick: tick() });
            } catch (err) {
                if (err instanceof DuplicateAppealError) return reply.code(409).send({ error: 'duplicate_appeal' });
                throw err;
            }
            // D-POL-03: an appeal jury of 7, none from the first jury, decides it.
            const caseId = services.court ? await services.court.openAppeal(appealId, sanction.charge_id) : null;
            return reply.code(201).send({ appeal_id: appealId, status: 'pending', case_id: caseId });
        },
    );

    // D-POL-01 — who holds police power in this Grid (any citizen may read it).
    app.get<{ Querystring: { police_cas?: string; receipt_operation_key?: string; civic_cas?:string; investigation_id?:string; charge_id?:string; action?:string } }>('/api/v1/police/officers', async (req, reply) => {
        const pool = services.pool; const audit = services.audit;
        if (!pool || !audit) return reply.code(503).send({ error: 'police_unavailable' });
        if(req.query.civic_cas!==undefined){
            const actor=req.didContext?.did,now=lifetimeTickFn(services);
            if(!actor||req.didContext?.tier!=='civic_member')return reply.code(401).send({error:'civic_did_required'});
            if(req.query.civic_cas!=='1'||!now)return reply.code(400).send({error:'invalid_charge_cas'});
            reply.header('Cache-Control','private, no-store');
            const store=new CivicEvidenceStore(pool,audit),key=req.query.receipt_operation_key,action=req.query.action??'police_charge';
            if(action!=='police_charge'&&action!=='police_execute_sanction')return reply.code(400).send({error:'invalid_civic_action'});
            if(key!==undefined){
                if(req.query.investigation_id!==undefined||req.query.charge_id!==undefined)return reply.code(400).send({error:'invalid_charge_cas'});
                const receipt=await store.ownReceipt(grid,actor,key);
                return receipt?.action===action?reply.send({receipt}):reply.code(404).send({error:'charge_receipt_not_found'});
            }
            const candidates=action==='police_charge'?await store.charges(grid,actor,req.query.investigation_id):await store.sanctions(grid,actor,req.query.charge_id);
            return candidates?reply.send({civic_cas_version:1,civic_did:actor,lifetime_tick:now(),candidates,count:candidates.length}):reply.code(403).send({error:'police_officer_required'});
        }
        if (req.query.police_cas !== undefined) {
            const did = req.didContext?.did;
            if (!did || req.didContext?.tier !== 'civic_member' || !CIVIC_DID_RE.test(did)) return reply.code(401).send({ error:'civic_did_required' });
            if (req.query.police_cas !== '1') return reply.code(400).send({ error:'invalid_police_cas' });
            if (req.query.receipt_operation_key !== undefined) {
                if (!policeOperationKey(req.query.receipt_operation_key)) return reply.code(400).send({ error:'invalid_operation_key' });
                const receipt = await policeReceipt(pool,grid,did,req.query.receipt_operation_key);
                return receipt ? reply.send({ police_cas_version:1,civic_did:did,receipt }) : reply.code(404).send({error:'police_receipt_not_found'});
            }
            const lifetime = lifetimeTickFn(services);
            if (!lifetime) return reply.code(503).send({ error:'police_unavailable' });
            const now = lifetime();
            if (!Number.isSafeInteger(now) || now < 0) return reply.code(503).send({ error:'police_unavailable' });
            const candidates = await policeCandidates(pool,grid,did);
            if (candidates === null) return reply.code(403).send({ error:'police_officer_required' });
            return reply.send({police_cas_version:1,civic_did:did,lifetime_tick:now,candidates,count:candidates.length});
        }
        const officers = await new PoliceStore(pool, audit).listOfficers(grid);
        return reply.send({ officers, count: officers.length });
    });
}

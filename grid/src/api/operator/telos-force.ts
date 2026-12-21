/**
 * Operator telos force: POST /api/v1/operator/nous/:did/telos/force.
 *
 * Phase 6 AGENCY-02 H4 Driver action (D-09). Submits a new Telos to the
 * target Nous's Brain via the InspectorRunner; the Brain rebuilds its
 * active Telos and returns ONLY the SHA-256 hashes before/after. The grid
 * then emits exactly ONE operator.telos_forced audit event via
 * appendOperatorEvent — the sanctioned producer boundary from Plan 01.
 *
 * D-19 HASH-ONLY INVARIANT (T-6-06 closure):
 *   The operator.telos_forced payload is a closed tuple
 *       {tier: 'H4', action: 'force_telos', operator_id, target_did,
 *        telos_hash_before, telos_hash_after}
 *   Plaintext Telos (goal descriptions, priorities, progress) NEVER appears
 *   in the audit payload. The three-way enforcement:
 *     1. Brain side: force_telos returns ONLY hashes (handler.py).
 *     2. Handler side: closed payload literal below — no key spread.
 *     3. Privacy gate: payloadPrivacyCheck catches forbidden keys structurally.
 *
 * AUTH MODEL (D-25b-NEW-1 fix, Phase 25b Wave 0):
 *   tier and operator_id are derived from server-trusted request headers
 *   (x-operator-tier, x-operator-id) — NOT from the request body. Mirrors
 *   the canonical cognitive-snapshot.ts pattern. Body tier/operator_id
 *   are rejected — body-trust GAP closed.
 *
 * ERROR LADDER (no 500s):
 *   400  — malformed operator_id header / DID / new_telos body
 *   401  — tier_missing (x-operator-tier header absent / non-numeric)
 *   403  — tier_too_low (x-operator-tier < 4)
 *   404  — unknown Nous (no runner for DID)
 *   503  — Brain unavailable (bridge.connected === false OR RPC throws);
 *          NO audit event emitted on 503.
 */

import type { FastifyInstance, FastifyReply } from 'fastify';
import type { GridServices } from '../server.js';
import { DID_REGEX } from '../server.js';
import type { ApiError } from '../types.js';
import { appendOperatorEvent } from '../../audit/operator-events.js';
import { tombstoneCheck, TombstonedDidError } from '../../registry/tombstone-check.js';
import { HEX64_RE, NOUS_EXISTENCE_DID_RE } from '../../util/id-patterns.js';
import { h4ClaimRequest, h4Request, h4Receipt, h4Uuid } from './h4-delivery-contract.js';
import { h4DeliveryStore, h4Unavailable, type H4Result } from './h4-delivery-store.js';

interface ForceTelosBody {
    new_telos?: unknown;
    force_telos_version?: unknown;
    request_id?: unknown;
    expected_revision?: unknown;
}

export function registerTelosForceRoute(
    app: FastifyInstance,
    services: GridServices,
): void {
    app.post<{ Params: { did: string }; Body: ForceTelosBody }>(
        '/api/v1/operator/nous/:did/telos/force',
        async (req, reply) => {
            // 1. Tier gate — server-trusted operator context (set by the operator_only gate).
            //    GAP closed: body fields tier/operator_id are NOT trusted.
            const tier = req.didContext?.operatorTier ?? 0;
            if (tier < 4) {
                reply.code(403);
                return { error: 'tier_too_low' } satisfies ApiError;
            }
            const resolvedTier: 'H4' = 'H4';
            const resolvedOperatorId = req.didContext?.operatorId;
            if (!resolvedOperatorId) {
                reply.code(403);
                return { error: 'not_operator' } satisfies ApiError;
            }

            // 2. DID shape gate.
            const targetDid = req.params.did;
            const body = req.body ?? {};
            const versioned = ['force_telos_version','request_id','expected_revision'].some(key=>Object.hasOwn(body,key));
            if (!(versioned?NOUS_EXISTENCE_DID_RE:DID_REGEX).test(targetDid)) {
                reply.code(400);
                return { error: 'invalid_did' } satisfies ApiError;
            }

            // 2a. Tombstone check — 410 if DID already deleted (AGENCY-05 D-28).
            if (services.registry) {
                try {
                    tombstoneCheck(services.registry, targetDid);
                } catch (err) {
                    if (err instanceof TombstonedDidError) {
                        reply.code(410);
                        return { error: 'gone', deleted_at_tick: err.deletedAtTick } as ApiError & { deleted_at_tick: number };
                    }
                    throw err;
                }
            }

            if(versioned){
                reply.header('cache-control','private, no-store');
                const command=h4Request(body);
                if(!command)return reply.code(400).send({error:'invalid_h4_command'});
                return sendH4(await attemptH4(()=>h4DeliveryStore(services)?.enqueue(req.didContext,targetDid,command)),reply);
            }

            // 3. new_telos body validation — must be an object (dict of lists).
            //    We don't validate the interior shape here; TelosManager.from_yaml
            //    on the Python side is tolerant of missing keys + empty lists.
            const newTelosRaw = body.new_telos;
            if (
                newTelosRaw === undefined ||
                newTelosRaw === null ||
                typeof newTelosRaw !== 'object' ||
                Array.isArray(newTelosRaw)
            ) {
                reply.code(400);
                return { error: 'invalid_new_telos' } satisfies ApiError;
            }

            // 4. Runner lookup.
            const runner = services.getRunner ? services.getRunner(targetDid) : undefined;
            if (!runner) {
                reply.code(404);
                return { error: 'unknown_nous' } satisfies ApiError;
            }

            // 5. Bridge health.
            if (!runner.connected) {
                reply.code(503);
                return { error: 'brain_unavailable' } satisfies ApiError;
            }
            if (typeof runner.forceTelos !== 'function') {
                reply.code(503);
                return { error: 'brain_unavailable' } satisfies ApiError;
            }

            // 6. RPC call. Timeout/error → 503 + NO audit event.
            let result: { telos_hash_before: string; telos_hash_after: string };
            try {
                result = await runner.forceTelos(newTelosRaw as Record<string, unknown>);
            } catch {
                req.log.warn({ targetDid }, 'brain forceTelos failed');
                reply.code(503);
                return { error: 'brain_unavailable' } satisfies ApiError;
            }

            // 7. Runtime guard on hash shape — closes contract drift at boundary.
            //    A malformed hash from the Brain MUST NOT enter the audit chain.
            if (
                !result ||
                Object.keys(result).sort().join(',') !== 'telos_hash_after,telos_hash_before' ||
                typeof result.telos_hash_before !== 'string' ||
                typeof result.telos_hash_after !== 'string' ||
                !HEX64_RE.test(result.telos_hash_before) ||
                !HEX64_RE.test(result.telos_hash_after)
            ) {
                req.log.warn(
                    { targetDid },
                    'brain forceTelos returned non-hex64 hash — contract drift',
                );
                reply.code(503);
                return { error: 'brain_unavailable' } satisfies ApiError;
            }

            // 8. Emit operator.telos_forced — closed payload tuple, hashes only.
            //    This literal IS the D-19 enforcement: NO spread, NO plaintext.
            //    D-25b-NEW-1: operator_id sourced from header, never from body.
            appendOperatorEvent(
                services.audit,
                'operator.telos_forced',
                resolvedOperatorId,
                {
                    tier: resolvedTier,
                    action: 'force_telos',
                    operator_id: resolvedOperatorId,
                    target_did: targetDid,
                    telos_hash_before: result.telos_hash_before,
                    telos_hash_after: result.telos_hash_after,
                },
                targetDid,
            );

            return {
                ok: true,
                telos_hash_before: result.telos_hash_before,
                telos_hash_after: result.telos_hash_after,
            };
        },
    );
    app.get<{Params:{did:string};Querystring:{request_id?:unknown}}>('/api/v1/operator/nous/:did/telos/force',async(req,reply)=>{
        reply.header('cache-control','private, no-store');
        const query=req.query??{};
        if(!NOUS_EXISTENCE_DID_RE.test(req.params.did)||Object.keys(query).length!==1||!h4Uuid(query.request_id))
            return reply.code(400).send({error:'invalid_h4_query'});
        const requestId=query.request_id;
        return sendH4(await attemptH4(()=>h4DeliveryStore(services)?.status(req.didContext,req.params.did,requestId)),reply);
    });
    app.post<{Body:unknown}>('/api/v1/brain/h4-delivery/claim',async(req,reply)=>{
        reply.header('cache-control','private, no-store');
        if(!h4ClaimRequest(req.body))return reply.code(400).send({error:'invalid_h4_claim'});
        return sendH4(await attemptH4(()=>h4DeliveryStore(services)?.claim(req.didContext)),reply);
    });
    app.post<{Params:{requestId:string};Body:unknown}>('/api/v1/brain/h4-delivery/:requestId/receipt',async(req,reply)=>{
        reply.header('cache-control','private, no-store');
        const receipt=h4Receipt(req.body);
        if(!receipt||!h4Uuid(req.params.requestId))return reply.code(400).send({error:'invalid_h4_receipt'});
        return sendH4(await attemptH4(()=>h4DeliveryStore(services)?.receipt(req.didContext,req.params.requestId,receipt)),reply);
    });

}


async function attemptH4(run:()=>Promise<H4Result>|undefined):Promise<H4Result>{
    try{return await run()??h4Unavailable();}
    catch{return h4Unavailable();}
}
function sendH4(result:H4Result,reply:FastifyReply){
    return reply.code(result.status).send(result.body);
}

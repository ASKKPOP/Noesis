/**
 * Physics rehearsal API — lets a Nous Brain test a design against the REAL
 * server-side physics gate (economy/object-physics.ts) without building it.
 * The same law that guards orbital_objects referees skill rehearsal, so a
 * rehearsed skill is verified by the world, not by the Nous's own judgement.
 *
 * Legacy rehearsal remains public and stateless. Versioned comparison checks retain
 * a scoped immutable receipt; neither path builds or changes a world object.
 *
 *   GET  /api/v1/physics/environments  → { environments: GridEnvironment[] }
 *   POST /api/v1/physics/check  { spec, env? } → { ok, violations, env }
 */
import type { FastifyInstance } from 'fastify';
import { checkObjectPhysics, type ObjectPhysicsSpec } from '../../economy/object-physics.js';
import type { GridServices } from '../server.js';
import { lifetimeTickFn } from '../../util/lifetime-tick.js';
import { PhysicsComparisonStore, command, operationKey } from '../../economy/physics-comparison.js';
import { GRID_ENVIRONMENTS, EARTH_ORBIT } from '../../registry/grid-environments.js';

interface CheckBody { spec?: unknown; env?: unknown; comparison_cas_version?: unknown; }

export function registerPhysicsRoutes(app: FastifyInstance, services?: GridServices): void {
    app.get<{Querystring:{comparison_cas?:unknown;receipt_operation_key?:unknown}}>('/api/v1/physics/environments', async (req, reply) => {
        if(req.query.comparison_cas!==undefined){
            if(req.query.comparison_cas!=='1')return reply.code(400).send({error:'invalid_comparison_version'});
            const did=req.didContext?.did;
            if(!did||req.didContext?.tier!=='civic_member')return reply.code(401).send({error:'civic_did_required'});
            const tick=services&&lifetimeTickFn(services);
            if(!services?.pool||!tick||(services.stage0ProtectedActivation&&!await services.stage0ProtectedActivation()))return reply.code(503).send({error:'comparison_unavailable'});
            const store=new PhysicsComparisonStore(services.pool);
            reply.header('cache-control','private, no-store');
            const key=req.query.receipt_operation_key;
            if(key!==undefined){if(!operationKey(key))return reply.code(400).send({error:'invalid_operation_key'});const receipt=await store.receipt(services.gridName,did,key);return receipt?reply.send({receipt}):reply.code(404).send({error:'physics_receipt_not_found'});}
            const view=await store.scope(services.gridName,did), now=tick();
            if(!view)return reply.code(403).send({error:'comparison_role_required'});
            if(!Number.isSafeInteger(now)||now<0)return reply.code(503).send({error:'comparison_unavailable'});
            return reply.send({comparison_cas_version:1,grid_name:services.gridName,civic_did:did,lifetime_tick:now,eligible:view.eligible,environments:view.environments,count:view.environments.length});
        }
        return reply.send({ environments: Object.values(GRID_ENVIRONMENTS) });
    });

    app.post<{ Body: CheckBody }>('/api/v1/physics/check', async (req, reply) => {
        if(req.body&&typeof req.body==='object'&&Object.hasOwn(req.body,'comparison_cas_version')){
            const did=req.didContext?.did;if(!did||req.didContext?.tier!=='civic_member')return reply.code(401).send({error:'civic_did_required'});
            const checked=command(req.body),tick=services&&lifetimeTickFn(services);
            if(!checked)return reply.code(400).send({error:'invalid_comparison_command'});
            if(!services?.pool||!tick)return reply.code(503).send({error:'comparison_unavailable'});
            reply.header('cache-control','private, no-store');
            const receipt=await new PhysicsComparisonStore(services.pool).perform(services.gridName,did,checked,tick);
            return receipt?reply.code(201).send({receipt}):reply.code(409).send({error:'comparison_conflict'});
        }
        const { spec, env } = req.body ?? {};
        if (spec === null || typeof spec !== 'object' || Array.isArray(spec)) {
            return reply.code(400).send({ error: 'spec_required' });
        }
        if (env !== undefined && (typeof env !== 'string' || !GRID_ENVIRONMENTS[env])) {
            return reply.code(400).send({ error: 'unknown_env' });
        }
        const environment = typeof env === 'string' ? GRID_ENVIRONMENTS[env] : EARTH_ORBIT;
        return reply.send(checkObjectPhysics(spec as ObjectPhysicsSpec, environment));
    });
}

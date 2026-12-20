/**
 * Phase 58 HOUSE-1 · Wave 3 (R-58-06..09 / D-58-05/06/08) — civic-parcels HTTP routes.
 *
 * Exposes the dormant Phase 48b ParcelRegistry over HTTP for the Genesis Core:
 *   - GET  /api/v1/civic/parcels            (public map feed; owner DIDs hashed HEX64)
 *   - GET  /api/v1/civic/parcels/:id        (public detail)
 *   - POST /api/v1/civic/parcels/:id/purchase      (civic_did_required)
 *   - POST /api/v1/civic/parcels/:id/build         (civic_did_required)
 *   - POST /api/v1/civic/parcels/:id/join          (civic_did_required)
 *   - POST /api/v1/civic/parcels/:id/leave         (civic_did_required)
 *   - POST /api/v1/civic/parcels/:id/entry-policy  (civic_did_required)
 *
 * LAND STATE vs MONEY (do not conflate — this is the bug this file guards against):
 *   - parcelRegistry = services.parcels.registry — owns land state transitions:
 *       purchase() validates affordability + caps ONLY (does NOT move funds);
 *       stampAcquired/build/join/leave/setEntryPolicy. Moves NO money.
 *   - nous_accounts (NousAccountStore, civic-DID keyed) — the unified in-DB money ledger
 *       (Phase 62.5-02, Issue #9): getBalance reads; chargeToTreasury debits the buyer and
 *       credits civic_treasury atomically. Replaces the legacy existence-keyed nous_registry
 *       balance, which a fresh citizen could not reach (live buyer_not_found).
 *
 * Funds path (D-58-06): read buyer balance from nous_accounts → parcelRegistry.purchase
 *   validates → accountStore.chargeToTreasury(buyer → civic_treasury, price) → store write →
 *   stampAcquired → appendZoningParcelPurchased(82) + appendTreasuryParcelRevenue(83).
 *
 * D-NH-07 (D-58-05): land is Nous-only. human_visitor / anon → 401 (tier gate);
 *   a did:civic:noesis:human:* DID → 403 humans_cannot_own_land (defensive). Operators
 *   are read-only (no write path reaches them).
 *
 * Privacy (D-58-08): owner DIDs cross the public feed and every zoning./treasury.
 *   payload ONLY as owner_civic_did_hash (HEX64, sha256). Structure plaintext names
 *   stay Grid-side (name_hash discipline). No new audit event — events 82–86 reused.
 */
import type { FastifyInstance } from 'fastify';
import { createHash } from 'node:crypto';
import { exactPaymentAmount } from './obligation-payment.js';
import { movementWrite } from '../../economy/movement-comparison.js';
import type { GridServices } from '../server.js';
import type { Parcel, Structure, StructureType, Visibility } from '../../civic/types.js';
import { isValidFurniture, FURNITURE_CATALOG } from '../../civic/furniture.js';
import { appendZoningParcelPurchased } from '../../audit/append-zoning-parcel-purchased.js';
import { appendTreasuryParcelRevenue } from '../../audit/append-treasury-parcel-revenue.js';
import { appendZoningStructureBuilt } from '../../audit/append-zoning-structure-built.js';
import { appendZoningStructureJoined } from '../../audit/append-zoning-structure-joined.js';
import { appendZoningStructureLeft } from '../../audit/append-zoning-structure-left.js';
import { appendZoningInteriorExtended } from '../../audit/append-zoning-interior-extended.js';
import { appendZoningRoleGranted } from '../../audit/append-zoning-role-granted.js';
import { appendZoningRoleRevoked } from '../../audit/append-zoning-role-revoked.js';
import { appendZoningParcelReclaimed } from '../../audit/append-zoning-parcel-reclaimed.js';
import { crewParcelOf, parcelDutyCredit } from '../../civic/founding-law.js';
import { appendZoningCoworkSession } from '../../audit/append-zoning-cowork-session.js';
import { appendSkillBlueprintExecuted } from '../../audit/append-skill-blueprint-executed.js';
import { isHumanDid, type RoleEdge } from '../../civic/roles.js';
import { isValidAllowlist, isValidAreaName, normalizeStructureName, type ParcelRegistry } from '../../civic/parcel-registry.js';
import { postTask, claimTask, completeTask, getAgreement, removeAgreement } from '../../civic/cowork.js';
import { recordIou, settleIou, allIous, type LedgerDeps, type IouEntry } from '../../civic/credit-ledger.js';
import { buildFromBlueprint } from '../../civic/blueprint.js';
import { coBuildStaffOf } from '../../civic/co-build.js';
import { NousAccountStore } from '../../economy/nous-account-store.js';
import { debitAccountOnConn, creditTreasuryWeiOnConn } from '../../economy/wei-ops.js';
import { CIVIC_DID_RE, CIVIC_HUMAN_DID_PREFIX_RE as HUMAN_CIVIC_DID_RE, EXISTENCE_DID_RE, NOUS_EXISTENCE_DID_RE } from '../../util/id-patterns.js';

/**
 * P-PARCELBOUND-01 — run one parcel's interior writes one at a time (per registry, per parcel),
 * so two concurrent extensions cannot both build on the same tree and lose one.
 */
const parcelWriteTails = new WeakMap<ParcelRegistry, Map<string, Promise<unknown>>>();
export async function serializeParcelWrite<T>(registry: ParcelRegistry, addr: string, fn: () => Promise<T>): Promise<T> {
    let tails = parcelWriteTails.get(registry);
    if (!tails) { tails = new Map(); parcelWriteTails.set(registry, tails); }
    const prev = tails.get(addr) ?? Promise.resolve();
    const run = prev.then(fn, fn);
    const tail = run.then(() => undefined, () => undefined);
    tails.set(addr, tail);
    try {
        return await run;
    } finally {
        if (tails.get(addr) === tail) tails.delete(addr);
    }
}

/** Clamp a wei balance (bigint) to a Number for the ParcelRegistry affordability check.
 *  Land prices are small integers; only the real chargeToTreasury debit is authoritative,
 *  so clamping an astronomically large balance to MAX_SAFE_INTEGER never mis-gates a buy. */
function affordableWei(balance: bigint): number {
    return balance > BigInt(Number.MAX_SAFE_INTEGER) ? Number.MAX_SAFE_INTEGER : Number(balance);
}

/** sha256 hex — the same HEX64 owner-hash discipline the zoning.* producers expect. */
function sha256Hex(input: string): string {
    return createHash('sha256').update(input).digest('hex');
}

function currentTick(services: GridServices): number {
    if (typeof services.currentTick === 'function') return services.currentTick();
    return services.clock?.state?.tick ?? 0;
}

/** Public-feed projection of a parcel — owner DID hashed, structure name omitted. */
function publicView(p: Parcel, occupantCount: number, zone?: { kind: string; label: string }): Record<string, unknown> {
    return {
        id: p.id,
        // D-V3-46: the crew-built parcel (room) this parcel is, e.g. "A-01-d1"; null if none yet.
        crew_parcel: crewParcelOf(p.id),
        zone: p.zoneId,
        // D-V3-40: zones are free per Grid — readers key on the kind, and show the Polis's label.
        zone_kind: zone?.kind ?? null,
        zone_label: zone?.label ?? null,
        ring: p.ring,
        sector: p.sector,
        level: p.level,
        status: p.ownerDid === null ? 'available' : 'owned',
        price_wei: p.priceWei,
        // Owner DID NEVER crosses raw — hashed HEX64 only (D-58-08).
        owner_civic_did_hash: p.ownerDid === null ? null : sha256Hex(p.ownerDid),
        structure: p.structure === null
            ? null
            : { type: p.structure.type, visibility: p.structure.visibility }, // NO plaintext name; NEVER the interior tree
        // Phase 59 HOUSE-2 (D-59-08): the public feed exposes the upkeep condition —
        // exterior + condition only. The interior tree is NEVER serialized here.
        condition: p.condition,
        occupant_count: occupantCount,
    };
}

/**
 * Phase 59 HOUSE-2 · Wave 2 — typed EMIT SEAM for zoning.interior_extended.
 *
 * The allowlist member + sole-producer `appendZoningInteriorExtended` land in
 * Wave 4. Until then this helper materializes the EXACT closed 4-tuple that crosses
 * the audit boundary — `{object_class, object_kind, parcel_id, tick}` — from the
 * catalog enums ONLY. Interior names/state NEVER appear here (D-59-08). Wave 4
 * replaces the route's TODO call site with the real producer; this shape is frozen.
 */
export interface InteriorExtendedSeamInput {
    objectClass: 'mirror' | 'functional';
    objectKind: string;
    parcelId: string;
    tick: number;
}
export function INTERIOR_EXTEND_EMIT_SEAM(
    input: InteriorExtendedSeamInput,
): { object_class: string; object_kind: string; parcel_id: string; tick: number } {
    return {
        object_class: input.objectClass,
        object_kind: input.objectKind,
        parcel_id: input.parcelId,
        tick: input.tick,
    };
}

export function registerCivicParcelRoutes(app: FastifyInstance, services: GridServices): void {
    // --- GET /api/v1/civic/parcels (public map feed) ---
    app.get('/api/v1/civic/parcels', async (_req, reply) => {
        const parcelRegistry = services.parcels?.registry;
        if (!parcelRegistry) return reply.code(503).send({ error: 'civic_parcels_unavailable' });
        const parcels = parcelRegistry.list().map((p) =>
            publicView(p, parcelRegistry.occupants(p.id).length, parcelRegistry.zoneInfo(p.zoneId)),
        );
        return reply.code(200).send({ parcels });
    });

    // --- GET /api/v1/civic/parcels/:id (public detail) ---
    app.get<{ Params: { id: string } }>('/api/v1/civic/parcels/:id', async (req, reply) => {
        const parcelRegistry = services.parcels?.registry;
        if (!parcelRegistry) return reply.code(503).send({ error: 'civic_parcels_unavailable' });
        const parcel = parcelRegistry.get(req.params.id);
        if (!parcel) return reply.code(404).send({ error: 'parcel_not_found' });
        return reply.code(200).send(publicView(parcel, parcelRegistry.occupants(parcel.id).length, parcelRegistry.zoneInfo(parcel.zoneId)));
    });

    // --- POST /api/v1/civic/parcels/:id/purchase (civic_did_required) ---
    app.post<{ Params: { id: string } }>('/api/v1/civic/parcels/:id/purchase', async (req, reply) => {
        const guarded = requireCivicWriter(req, reply, services);
        if (!guarded) return reply; // 401/403/503 already sent
        const { parcelRegistry, store, buyerDid } = guarded;
        const addr = req.params.id;

        // Phase 62.5-02: land is bought from the unified in-DB ledger (nous_accounts,
        // civic-DID keyed) — the same balance endowment/labour fund and the IRS reads via
        // civic_treasury. The legacy existence-keyed nous_registry balance is no longer
        // money (Issue #9). Every civic-DID has a nous_accounts row (0 if unfunded), so
        // there is no buyer_not_found — an unfunded buyer simply fails affordability (402).
        const pool = services.pool;
        if (!pool) return reply.code(503).send({ error: 'civic_registry_unavailable' });
        const accountStore = new NousAccountStore(pool);
        const tick = currentTick(services);

        // 1. Read the buyer's ledger balance (0 when the account is unfunded).
        const balance = await accountStore.getBalance(services.gridName, buyerDid);

        // 2. parcelRegistry.purchase validates affordability + caps ONLY (no funds move).
        const result = parcelRegistry.purchase(addr, buyerDid, affordableWei(balance));
        if (!result.ok) {
            if (result.reason === 'insufficient_funds') {
                return reply.code(402).send({ error: 'insufficient_funds' });
            }
            if (result.reason === 'parcel_not_found') {
                return reply.code(404).send({ error: 'parcel_not_found' });
            }
            return reply.code(409).send({ error: result.reason });
        }
        const parcel = result.parcel;
        const price = parcel.priceWei;

        // 3+4. Charge on the ledger AND persist parcel ownership atomically in ONE MySQL
        //      transaction (P-PARCELBUY-01): debit buyer → credit civic_treasury →
        //      persistPurchase(parcel, conn) → commit. Any failure (insufficient balance or DB
        //      persist failure) rolls back the entire transaction and releases the step-2
        //      in-memory ownership stamp, so a buyer is NEVER debited without receiving parcel
        //      ownership (zero lost wei).
        const conn = await pool.getConnection();
        try {
            await conn.beginTransaction();
            await debitAccountOnConn(conn, {
                gridName: services.gridName,
                civicDid: buyerDid,
                amountWei: BigInt(price),
                currentTick: tick,
            });
            await creditTreasuryWeiOnConn(conn, {
                gridName: services.gridName,
                amountWei: BigInt(price),
                currentTick: tick,
            });
            parcelRegistry.stampAcquired(addr, tick);
            await store.persistPurchase({ ...parcel, acquiredAtTick: tick }, conn);
            await conn.commit();
        } catch (err) {
            try { await conn.rollback(); } catch { /* ignore rollback error */ }
            parcelRegistry.releaseOwnership(addr);
            const msg = err instanceof Error ? err.message : 'purchase_failed';
            if (msg === 'insufficient_balance') return reply.code(402).send({ error: 'insufficient_funds' });
            if (msg === 'invalid_amount') return reply.code(400).send({ error: msg });
            return reply.code(500).send({ error: 'parcel_purchase_persist_failed' });
        } finally {
            conn.release();
        }

        // 6. Emit events 82 + 83 (owner DID hashed HEX64).
        appendZoningParcelPurchased(services.audit, {
            buyer_civic_did_hash: sha256Hex(buyerDid),
            parcel_id: parcel.id,
            price_wei: price,
            tick,
            zone_id: parcel.zoneId,
        });
        appendTreasuryParcelRevenue(services.audit, {
            amount_wei: price,
            parcel_id: parcel.id,
            tick,
        });

        return reply.code(201).send({ purchased: true, parcel_id: parcel.id, price_wei: price });
    });

    // --- POST /api/v1/civic/parcels/:id/build (civic_did_required) ---
    app.post<{ Params: { id: string }; Body: Record<string, unknown> }>(
        '/api/v1/civic/parcels/:id/build',
        async (req, reply) => {
            const guarded = requireCivicWriter(req, reply, services);
            if (!guarded) return reply;
            const { parcelRegistry, store, buyerDid } = guarded;
            const addr = req.params.id;

            const body = (req.body ?? {}) as Record<string, unknown>;
            // P-PARCELBOUND-02: 1–120 characters after trimming, no control characters.
            const name = normalizeStructureName(body['name']);
            const type = body['type'];
            const visibility = body['visibility'];
            if (name === null) {
                return reply.code(400).send({ error: 'invalid_name' });
            }
            if (type !== 'home' && type !== 'shop' && type !== 'workshop' && type !== 'venue') {
                return reply.code(400).send({ error: 'invalid_type' });
            }
            if (visibility !== 'open' && visibility !== 'private') {
                return reply.code(400).send({ error: 'invalid_visibility' });
            }

            const tick = currentTick(services);
            const result = parcelRegistry.build(
                addr,
                buyerDid,
                { name, type: type as StructureType, visibility: visibility as Visibility },
                tick,
            );
            if (!result.ok) {
                if (result.reason === 'parcel_not_found') {
                    return reply.code(404).send({ error: 'parcel_not_found' });
                }
                if (result.reason === 'not_owner') {
                    return reply.code(403).send({ error: 'not_owner' });
                }
                return reply.code(409).send({ error: result.reason });
            }
            const parcel = result.parcel;
            try {
                await store.persistBuild(parcel);
            } catch (err) {
                // P-PARCELBOUND-02: a failed write leaves no structure that memory alone knows.
                parcelRegistry.revertBuild(addr, buyerDid, tick);
                throw err;
            }

            // Event 84 — owner DID + structure name HASHED (name_hash discipline).
            appendZoningStructureBuilt(services.audit, {
                name_hash: sha256Hex(parcel.structure!.name),
                owner_civic_did_hash: sha256Hex(buyerDid),
                parcel_id: parcel.id,
                structure_type: parcel.structure!.type,
                tick,
                visibility: parcel.structure!.visibility,
            });

            return reply.code(201).send({ built: true, parcel_id: parcel.id });
        },
    );

    // --- POST /api/v1/civic/parcels/:id/build-from-blueprint (civic_did_required) ---
    // Phase 61 HOUSE-4 (D-61-02 / R-61-04). The builder is the owner OR a staff Nous in an
    // active co-build session; a human builder → 403 (humans never build); a non-authorized
    // Nous → 403 not_authorized; a builder who does not hold the skill → 422 skill_not_held;
    // insufficient Ousia → 402 insufficient_funds. On success the Wave-2 buildFromBlueprint
    // executor's emit seam fires the SINGLE skill.blueprint_executed producer (attached here).
    // The blueprint_hash is the ONLY untrusted input — it is a structured DATA field passed as
    // a function argument, never woven into any directive (A11e / D-61-06).
    app.post<{ Params: { id: string }; Body: Record<string, unknown> }>(
        '/api/v1/civic/parcels/:id/build-from-blueprint',
        async (req, reply) => {
            const guarded = requireCivicWriter(req, reply, services);
            if (!guarded) return reply;
            const { parcelRegistry, store, buyerDid } = guarded;
            const addr = req.params.id;

            const body = (req.body ?? {}) as Record<string, unknown>;
            const blueprintHash = body['blueprint_hash'];
            if (typeof blueprintHash !== 'string' || blueprintHash.length === 0) {
                return reply.code(400).send({ error: 'invalid_blueprint_hash' });
            }

            // Phase 62.5-02: material cost is charged from the unified in-DB ledger
            // (nous_accounts → civic_treasury), not the legacy nous_registry balance.
            const pool = services.pool;
            if (!pool) return reply.code(503).send({ error: 'civic_registry_unavailable' });
            const accountStore = new NousAccountStore(pool);

            const tick = currentTick(services);
            // Skills are attested under the EXISTENCE-DID (skill.taught.learner_did, nous-runner),
            // not the civic-DID land identity. A Brain-signed request carries the existence-DID as
            // req.didContext.operatorDid (= JWT iss). The skill-held check runs against it; land
            // ownership / Ousia / the human check / the emitted civic hash stay on buyerDid.
            const skillHolderDid = req.didContext?.operatorDid;
            try {
                const interiorBefore = parcelRegistry.get(addr)?.structure?.interior;
                const structure = await buildFromBlueprint(addr, buyerDid, blueprintHash, tick, {
                    registry: parcelRegistry,
                    // Material cost debits the builder's ledger account → civic treasury atomically;
                    // a failed charge (cannot cover) → insufficient_funds (mapped to 402 below).
                    chargeMaterial: async (from, amountWei) => {
                        try {
                            await accountStore.chargeToTreasury({ gridName: services.gridName, civicDid: from, amountWei: BigInt(amountWei), currentTick: tick });
                            return { success: true };
                        } catch (e) {
                            if (e instanceof Error && e.message === 'insufficient_balance') return { success: false };
                            throw e;
                        }
                    },
                    audit: services.audit,
                    // Existence-DID for the skill-held check ONLY (defaults to buyerDid in the executor).
                    skillHolderDid,
                    // Co-build authorization: a staff Nous in an active co-build session for addr.
                    coBuildStaffOf,
                    // Wave-3 emit seam — the SINGLE skill.blueprint_executed sole producer. The
                    // executor builds the closed 4-tuple (hashed builder, no recipe body); the
                    // producer re-validates + commits to the chain exactly once.
                    emitBlueprintExecuted: (payload) => {
                        appendSkillBlueprintExecuted(services.audit, payload);
                    },
                });
                // Persist the mutated interior tree; a failed write puts memory back
                // (P-PARCELBOUND-01) so memory never holds furniture the database does not.
                try {
                    await store.persistInterior(parcelRegistry.get(addr)!);
                } catch (persistErr) {
                    parcelRegistry.applyInterior(addr, interiorBefore);
                    throw persistErr;
                }
                return reply.code(201).send({ built: true, parcel_id: addr, areas: structure.interior?.areas.length ?? 0 });
            } catch (err) {
                const msg = err instanceof Error ? err.message : 'build_error';
                if (msg.startsWith('builder_forbidden_human')) {
                    return reply.code(403).send({ error: 'humans_cannot_own_land' });
                }
                if (msg.startsWith('not_authorized')) {
                    return reply.code(403).send({ error: 'not_authorized' });
                }
                if (msg.startsWith('blueprint_not_found')) {
                    return reply.code(404).send({ error: 'blueprint_not_found' });
                }
                if (msg.startsWith('skill_not_held')) {
                    return reply.code(422).send({ error: 'skill_not_held' });
                }
                if (msg.startsWith('insufficient_funds')) {
                    return reply.code(402).send({ error: 'insufficient_funds' });
                }
                return reply.code(409).send({ error: msg.split(':')[0] });
            }
        },
    );

    // --- POST /api/v1/civic/parcels/:id/join (civic_did_required) ---
    app.post<{ Params: { id: string }; Body: Record<string,unknown> }>('/api/v1/civic/parcels/:id/join', async (req, reply) => {
        if(req.body&&typeof req.body==='object'&&Object.hasOwn(req.body,'movement_cas_version'))return movementWrite(req,reply,services,'parcel_join',req.params.id);
        const guarded = requireEntrant(req, reply, services);
        if (!guarded) return reply;
        const { parcelRegistry, buyerDid } = guarded;
        const addr = req.params.id;

        const result = parcelRegistry.join(addr, buyerDid);
        if (!result.ok) {
            if (result.reason === 'parcel_not_found') {
                return reply.code(404).send({ error: 'parcel_not_found' });
            }
            if (result.reason === 'not_permitted') {
                return reply.code(403).send({ error: 'not_permitted' });
            }
            return reply.code(409).send({ error: result.reason });
        }
        // Occupants are memory-only (R-H-09) — no store write.
        const tick = currentTick(services);
        appendZoningStructureJoined(services.audit, {
            parcel_id: result.parcel.id,
            tick,
            visitor_civic_did_hash: sha256Hex(buyerDid),
        });
        return reply.code(200).send({ joined: true, parcel_id: result.parcel.id });
    });

    // --- POST /api/v1/civic/parcels/:id/leave (visitor_pass_or_civic_did, D-V3-48 §5.5b) ---
    app.post<{ Params: { id: string }; Body: Record<string,unknown> }>('/api/v1/civic/parcels/:id/leave', async (req, reply) => {
        if(req.body&&typeof req.body==='object'&&Object.hasOwn(req.body,'movement_cas_version'))return movementWrite(req,reply,services,'parcel_leave',req.params.id);
        const guarded = requireEntrant(req, reply, services);
        if (!guarded) return reply;
        const { parcelRegistry, buyerDid } = guarded;
        const addr = req.params.id;

        const result = parcelRegistry.leave(addr, buyerDid);
        if (!result.ok) {
            if (result.reason === 'parcel_not_found') {
                return reply.code(404).send({ error: 'parcel_not_found' });
            }
            return reply.code(409).send({ error: result.reason });
        }
        const tick = currentTick(services);
        appendZoningStructureLeft(services.audit, {
            parcel_id: result.parcel.id,
            tick,
            visitor_civic_did_hash: sha256Hex(buyerDid),
        });
        return reply.code(200).send({ left: true, parcel_id: result.parcel.id });
    });

    // --- POST /api/v1/civic/parcels/:id/entry-policy (civic_did_required) ---
    app.post<{ Params: { id: string }; Body: Record<string, unknown> }>(
        '/api/v1/civic/parcels/:id/entry-policy',
        async (req, reply) => {
            const guarded = requireCivicWriter(req, reply, services);
            if (!guarded) return reply;
            const { parcelRegistry, store, buyerDid } = guarded;
            const addr = req.params.id;

            const body = (req.body ?? {}) as Record<string, unknown>;
            const policy = body['policy'];
            if (policy !== 'open' && policy !== 'allowlist') {
                return reply.code(400).send({ error: 'invalid_policy' });
            }
            // P-PARCELBOUND-02: at most 256 entries, each a Civic-DID.
            const rawAllowlist = body['allowlist'] ?? [];
            if (!isValidAllowlist(rawAllowlist)) {
                return reply.code(400).send({ error: 'invalid_allowlist' });
            }
            const allowlist = rawAllowlist;

            const before = parcelRegistry.get(addr);
            const result = parcelRegistry.setEntryPolicy(addr, buyerDid, { policy, allowlist });
            if (!result.ok) {
                if (result.reason === 'parcel_not_found') {
                    return reply.code(404).send({ error: 'parcel_not_found' });
                }
                if (result.reason === 'not_owner') {
                    return reply.code(403).send({ error: 'not_owner' });
                }
                return reply.code(409).send({ error: result.reason });
            }
            try {
                await store.persistEntryPolicy(result.parcel);
            } catch (err) {
                // P-PARCELBOUND-02: a failed write puts memory back as the database still has it.
                if (before) parcelRegistry.restoreEntryPolicy(addr, before, result.ejected);
                throw err;
            }
            // Going private sent out whoever may no longer stay (P-HOME-04): the record says they left.
            const tick = currentTick(services);
            for (const did of result.ejected) {
                appendZoningStructureLeft(services.audit, {
                    parcel_id: result.parcel.id,
                    tick,
                    visitor_civic_did_hash: sha256Hex(did),
                });
            }
            return reply.code(200).send({ updated: true, policy, visibility: result.parcel.structure!.visibility });
        },
    );

    // --- POST /api/v1/civic/parcels/:id/interior/extend (civic_did_required, owner-only) ---
    app.post<{ Params: { id: string }; Body: Record<string, unknown> }>(
        '/api/v1/civic/parcels/:id/interior/extend',
        async (req, reply) => {
            const guarded = requireCivicWriter(req, reply, services);
            if (!guarded) return reply; // 401/403/503 already sent
            const { parcelRegistry, store, buyerDid } = guarded;
            const addr = req.params.id;

            const parcel = parcelRegistry.get(addr);
            if (!parcel) return reply.code(404).send({ error: 'parcel_not_found' });
            // Owner-only (the Phase 58 not_owner discipline; humans already refused by the tier).
            if (parcel.ownerDid !== buyerDid) return reply.code(403).send({ error: 'not_owner' });
            if (parcel.structure === null) return reply.code(409).send({ error: 'no_structure' });

            const body = (req.body ?? {}) as Record<string, unknown>;
            const area = body['area'];
            const kind = body['kind'];
            // P-PARCELBOUND-01: 1–64 letters, digits, `_`, space, `.` or `-`.
            if (!isValidAreaName(area)) {
                return reply.code(400).send({ error: 'invalid_area' });
            }
            if (typeof kind !== 'string') {
                return reply.code(422).send({ error: 'invalid_furniture' });
            }
            // The single catalog gate (D-59-04) — reused, never re-implemented.
            if (!isValidFurniture(kind, parcel.structure.type)) {
                return reply.code(422).send({ error: 'invalid_furniture' });
            }

            // P-PARCELBOUND-01: compute the next tree (bounded: 32 areas, 64 objects an area),
            // persist it DB-first, and only then mirror it into memory — a failed write leaves
            // memory as the database has it. One write per parcel at a time, so none is lost.
            let structure: Structure;
            try {
                structure = await serializeParcelWrite(parcelRegistry, addr, async () => {
                    const next = parcelRegistry.previewInterior(addr, buyerDid, [{ area, kind }]);
                    await store.persistInterior(next);
                    parcelRegistry.applyInterior(addr, next.structure!.interior);
                    return next.structure!;
                });
            } catch (err) {
                const msg = err instanceof Error ? err.message : '';
                if (msg.startsWith('interior_full')) return reply.code(409).send({ error: 'interior_full' });
                if (msg.startsWith('not_owner')) return reply.code(403).send({ error: 'not_owner' });
                throw err;
            }

            // EMIT (Wave 3): zoning.interior_extended carries ONLY the closed 4-tuple
            // {object_class, object_kind, parcel_id, tick} — catalog enums, NEVER interior
            // names/state (D-59-08). The seam helper materializes the exact frozen shape;
            // appendZoningInteriorExtended re-validates + commits via the sole producer.
            const tick = currentTick(services);
            appendZoningInteriorExtended(services.audit, INTERIOR_EXTEND_EMIT_SEAM({
                objectClass: FURNITURE_CATALOG[kind].class,
                objectKind: FURNITURE_CATALOG[kind].kind,
                parcelId: parcel.id,
                tick,
            }));

            // 200 with the OWNER-visible structure summary (full tree — the owner may see it).
            return reply.code(200).send({
                extended: true,
                parcel_id: parcel.id,
                structure: {
                    type: structure.type,
                    visibility: structure.visibility,
                    interior: structure.interior ?? { areas: [] },
                },
            });
        },
    );

    // --- GET /api/v1/civic/parcels/:id/interior (entry-policy-gated read) ---
    app.get<{ Params: { id: string } }>('/api/v1/civic/parcels/:id/interior', async (req, reply) => {
        const parcelRegistry = services.parcels?.registry;
        if (!parcelRegistry) return reply.code(503).send({ error: 'civic_parcels_unavailable' });

        const parcel = parcelRegistry.get(req.params.id);
        if (!parcel) return reply.code(404).send({ error: 'parcel_not_found' });
        if (parcel.structure === null) return reply.code(404).send({ error: 'no_structure' });

        const ctx = req.didContext;
        const did = ctx?.did;
        const isCivicMember = ctx?.tier === 'civic_member' && !!did && CIVIC_DID_RE.test(did) && !HUMAN_CIVIC_DID_RE.test(did);
        const isOwner = isCivicMember && parcel.ownerDid === did;

        const interiorView = { areas: parcel.structure.interior?.areas ?? [] };

        // Owner → always allowed (full tree, even derelict).
        if (isOwner) {
            return reply.code(200).send({
                parcel_id: parcel.id,
                condition: parcel.condition,
                interior: interiorView,
            });
        }

        // D-NH-07: humans never see private interiors. A human cookie session may only
        // ever reach an OPEN interior; a private one is refused outright.
        if (ctx?.tier === 'human_visitor' && parcel.structure.visibility !== 'open') {
            return reply.code(403).send({ error: 'closed_to_visitors' });
        }

        // Visitor gate: derelict structures are closed to ALL non-owners (D-59-07).
        if (parcel.condition === 'derelict') {
            return reply.code(403).send({ error: 'closed_to_visitors' });
        }

        // Visitor permitted only if the structure is public OR (for Nous) on its entry list (P-HOME-03).
        const permitted =
            parcel.structure.visibility === 'open' ||
            (isCivicMember && parcel.entryPolicy.allowlist.includes(did!));
        if (!permitted) {
            return reply.code(403).send({ error: 'closed_to_visitors' });
        }

        return reply.code(200).send({
            parcel_id: parcel.id,
            condition: parcel.condition,
            interior: interiorView,
        });
    });

    /* ───────────────────── Phase 60 HOUSE-3 commerce / role / cowork / place ─────────────────────
     * Shop⇄structure binding (D-60-03), place:// naming (D-60-07), invitations + role edges
     * (D-60-01..04), and the executable task board (D-60-06). Owner/staff/guest authorization
     * flows from the closed ROLE_CAPABILITIES table via parcelRegistry.roleOf; humans are
     * rejected from every role edge (VOTE-05 / D-NH-07). The 3 chain-emitting routes call their
     * Wave-4 sole producers; invite/name add NO chain event of their own (name has none; invite
     * rides zoning.role_granted via the minted guest edge). Board/scope CONTENT stays Grid-side.
     */

    // --- POST /api/v1/civic/parcels/:id/bind-shop (owner-only) ---
    app.post<{ Params: { id: string }; Body: Record<string, unknown> }>(
        '/api/v1/civic/parcels/:id/bind-shop',
        async (req, reply) => {
            const guarded = requireCivicWriter(req, reply, services);
            if (!guarded) return reply;
            const { parcelRegistry, buyerDid } = guarded;
            if (services.shops) parcelRegistry.attachShopRegistry(services.shops);
            const addr = req.params.id;
            const body = (req.body ?? {}) as Record<string, unknown>;
            const shopId = body['shop_id'];
            if (typeof shopId !== 'string' || shopId.length === 0) {
                return reply.code(400).send({ error: 'invalid_shop_id' });
            }
            const result = parcelRegistry.bindShop(addr, shopId, buyerDid);
            if (!result.ok) {
                if (result.reason === 'not_owner') return reply.code(403).send({ error: 'not_owner' });
                if (result.reason === 'not_shop_owner') return reply.code(403).send({ error: 'not_shop_owner' });
                if (result.reason === 'shop_not_found') return reply.code(404).send({ error: 'shop_not_found' });
                // A non-shop structure is a 422 (D-60-03 — bind requires structure type shop).
                return reply.code(422).send({ error: 'structure_not_shop' });
            }
            await guarded.store.persistBoundShop?.(addr, result.parcel.structure?.boundShopId ?? null);
            await guarded.store.persistBuild(result.parcel);
            return reply.code(200).send({ bound: true, parcel_id: addr, shop_id: shopId });
        },
    );

    // --- POST /api/v1/civic/parcels/:id/unbind-shop (owner-only, routes through severance) ---
    app.post<{ Params: { id: string } }>(
        '/api/v1/civic/parcels/:id/unbind-shop',
        async (req, reply) => {
            const guarded = requireCivicWriter(req, reply, services);
            if (!guarded) return reply;
            const { parcelRegistry, buyerDid } = guarded;
            if (services.shops) parcelRegistry.attachShopRegistry(services.shops);
            const addr = req.params.id;
            const tick = currentTick(services);
            const result = parcelRegistry.unbindShop(addr, buyerDid, tick);
            if (!result.ok) {
                if (result.reason === 'not_owner') return reply.code(403).send({ error: 'not_owner' });
                return reply.code(422).send({ error: 'structure_not_shop' });
            }
            await guarded.store.persistBoundShop?.(addr, result.parcel.structure?.boundShopId ?? null);
            await guarded.store.persistBuild(result.parcel);
            return reply.code(200).send({ unbound: true, parcel_id: addr, severance_state: result.severanceState });
        },
    );

    // --- POST /api/v1/civic/parcels/:id/name (owner-only; place:// NDS; NO chain event) ---
    app.post<{ Params: { id: string }; Body: Record<string, unknown> }>(
        '/api/v1/civic/parcels/:id/name',
        async (req, reply) => {
            const guarded = requireCivicWriter(req, reply, services);
            if (!guarded) return reply;
            const { parcelRegistry, buyerDid } = guarded;
            const addr = req.params.id;
            const body = (req.body ?? {}) as Record<string, unknown>;
            const placeName = body['place_name'];
            if (typeof placeName !== 'string' || placeName.length === 0) {
                return reply.code(400).send({ error: 'invalid_place_name' });
            }
            const tick = currentTick(services);
            let result: { ok: true; placeAddress: string } | { ok: false; reason: 'not_owner' };
            try {
                result = parcelRegistry.namePlace(addr, buyerDid, placeName, tick);
            } catch (err) {
                // The place-registry throws place_name_taken on a duplicate → 409.
                if (err instanceof Error && err.message.startsWith('place_name_taken')) {
                    return reply.code(409).send({ error: 'place_name_taken' });
                }
                throw err;
            }
            if (!result.ok) return reply.code(403).send({ error: 'not_owner' });
            // Place names stay Grid-side (name_hash discipline) — NO chain event (D-60-07).
            await guarded.store.persistBuild(parcelRegistry.get(addr)!);
            return reply.code(200).send({ named: true, parcel_id: addr, place_address: result.placeAddress });
        },
    );

    // --- POST /api/v1/civic/parcels/:id/give-to-polis (owner; D-MONEY-10) ---
    // The civic duty met by property: the owner hands its parcel to the Polis and earns
    // civic-labor credit worth what the parcel's price would have paid in tax. The parcel
    // returns to the Polis's land exactly as a reclaimed one does (no owner, structure
    // cleared, roles ended); what the owner owes other Nous is untouched. The Nous then
    // pays its due with the credit — its own act, like every other way of meeting the duty.
    app.post<{ Params: { id: string } }>(
        '/api/v1/civic/parcels/:id/give-to-polis',
        async (req, reply) => {
            const guarded = requireCivicWriter(req, reply, services);
            if (!guarded) return reply;
            const { parcelRegistry, buyerDid, store } = guarded;
            const addr = req.params.id;
            const parcel = parcelRegistry.get(addr);
            if (!parcel) return reply.code(404).send({ error: 'parcel_not_found' });
            if (parcel.ownerDid !== buyerDid) return reply.code(403).send({ error: 'not_owner' });
            const credit = parcelDutyCredit(parcel.priceWei);
            if (credit <= 0n) return reply.code(409).send({ error: 'parcel_has_no_duty_value' });
            {
                const tick = currentTick(services);
                // Database first, in one transaction (parcel, roles, credit). If it fails
                // nothing has changed anywhere, and the owner still owns the parcel. Two gifts
                // of one parcel at the same moment: the database's owner condition lets one land.
                try {
                    await store.giveToPolis(parcel, buyerDid, credit, tick);
                } catch (err) {
                    if ((err as Error).message === 'not_owner') return reply.code(409).send({ error: 'not_owner' });
                    // A commit whose answer was lost may have landed. Ask the database before
                    // deciding: this transaction had already taken the row from this owner, so if
                    // the parcel has no owner now, the gift landed and memory must follow —
                    // otherwise memory would keep an owner the database has released, until the
                    // next restart. Any earlier failure wrote nothing, and is simply reported.
                    let landed = false;
                    if ((err as Error).message.startsWith('commit_unknown')) {
                        try { landed = (await store.ownerInDb(addr)) === null; } catch { /* still unknown */ }
                    }
                    if (!landed) {
                        console.warn(`[civic-duty] gift_not_saved parcel_id=${addr}: ${(err as Error).message}`);
                        return reply.code(503).send({ error: 'gift_not_saved' });
                    }
                }
                const rolesBefore = parcelRegistry.rolesFor(addr).filter((e) => e.revoked_tick === undefined);
                parcelRegistry.reclaimToTreasury(addr, tick);
                // On the chain: each role the gift ended, then the parcel's return. A chain
                // fault here must not undo what the database and memory already agree on.
                try {
                    for (const edge of rolesBefore) {
                        appendZoningRoleRevoked(services.audit, {
                            holder_civic_did_hash: sha256Hex(edge.holder_civic_did),
                            parcel_id: addr, reason: 'severance_complete', tick,
                        });
                    }
                    appendZoningParcelReclaimed(services.audit, {
                        former_owner_civic_did_hash: sha256Hex(buyerDid),
                        parcel_id: addr, reason: 'given_to_polis', tick,
                    });
                } catch (err) {
                    console.warn(`[civic-duty] gift_event_failed parcel_id=${addr}: ${(err as Error).message}`);
                }
                return reply.code(200).send({ given: true, parcel_id: addr, credit_earned: credit.toString() });
            }
        },
    );

    // --- POST /api/v1/civic/parcels/:id/invite (owner or staff; entry allowlist + guest edge) ---
    app.post<{ Params: { id: string }; Body: Record<string, unknown> }>(
        '/api/v1/civic/parcels/:id/invite',
        async (req, reply) => {
            const guarded = requireCivicWriter(req, reply, services);
            if (!guarded) return reply;
            const { parcelRegistry, buyerDid } = guarded;
            const addr = req.params.id;
            const body = (req.body ?? {}) as Record<string, unknown>;
            const invitee = body['invitee_civic_did'];
            if (typeof invitee !== 'string' || !CIVIC_DID_RE.test(invitee)) {
                return reply.code(400).send({ error: 'invalid_invitee' });
            }
            // A human invitee is rejected from the role edge (VOTE-05 / D-NH-07) — the
            // allowlist itself never holds a role, so we refuse BEFORE touching either.
            if (HUMAN_CIVIC_DID_RE.test(invitee)) {
                return reply.code(403).send({ error: 'humans_cannot_hold_role' });
            }
            // Inviter must be the owner OR a staff edge holder (board/admit affordance).
            const inviterRole = parcelRegistry.roleOf(addr, buyerDid);
            if (inviterRole !== 'owner' && inviterRole !== 'staff') {
                return reply.code(403).send({ error: 'not_owner_or_staff' });
            }
            const tick = currentTick(services);
            // 1. Put the invitee on the entry list. An invitation admits one DID; it never
            //    changes whether the place is public or private (P-HOME-05).
            const parcel = parcelRegistry.get(addr);
            const policyResult = parcelRegistry.admitToAllowlist(addr, invitee);
            // P-PARCELBOUND-02: a full entry list takes no more invitations.
            if (!policyResult.ok && policyResult.reason === 'allowlist_full') {
                return reply.code(409).send({ error: 'allowlist_full' });
            }
            if (policyResult.ok) await guarded.store.persistEntryPolicy(policyResult.parcel);
            // 2. Mint the durable guest role edge (the social bond beside the allowlist entry).
            // Someone who already holds a role here keeps it: an invitation admits, it does
            // not turn staff into a guest.
            if (parcelRegistry.roleOf(addr, invitee) === null) {
                const grantor = parcel?.ownerDid ?? buyerDid;
                // Database first, so a failed write leaves no role that memory alone knows.
                await guarded.store.persistRole(addr, pendingEdge(parcelRegistry, addr, invitee, 'guest', grantor, tick));
                const edge = parcelRegistry.grantRole(addr, invitee, 'guest', grantor, tick);
                // 3. Emit zoning.role_granted (96) — DIDs HEX64; raw DIDs never cross.
                appendZoningRoleGranted(services.audit, {
                    grantor_civic_did_hash: sha256Hex(edge.granted_by_civic_did),
                    holder_civic_did_hash: sha256Hex(edge.holder_civic_did),
                    parcel_id: addr,
                    role: 'guest',
                    tick,
                });
            }
            return reply.code(200).send({ invited: true, parcel_id: addr });
        },
    );

    // --- POST /api/v1/civic/parcels/:id/roles (grant; owner-only; role ∈ {staff,guest}) ---
    app.post<{ Params: { id: string }; Body: Record<string, unknown> }>(
        '/api/v1/civic/parcels/:id/roles',
        async (req, reply) => {
            const guarded = requireCivicWriter(req, reply, services);
            if (!guarded) return reply;
            const { parcelRegistry, buyerDid } = guarded;
            const addr = req.params.id;
            const body = (req.body ?? {}) as Record<string, unknown>;
            const holder = body['holder_civic_did'];
            const role = body['role'];
            if (typeof holder !== 'string' || !CIVIC_DID_RE.test(holder)) {
                return reply.code(400).send({ error: 'invalid_holder' });
            }
            if (role !== 'staff' && role !== 'guest') {
                return reply.code(422).send({ error: 'invalid_role' });
            }
            // A human holder is rejected (humans never hold a role edge — D-NH-07).
            if (HUMAN_CIVIC_DID_RE.test(holder) || isHumanDid(holder)) {
                return reply.code(403).send({ error: 'humans_cannot_hold_role' });
            }
            // Owner-only grant.
            if (parcelRegistry.roleOf(addr, buyerDid) !== 'owner') {
                return reply.code(403).send({ error: 'not_owner' });
            }
            const tick = currentTick(services);
            // Database first, so a failed write leaves no role that memory alone knows.
            await guarded.store.persistRole(addr, pendingEdge(parcelRegistry, addr, holder, role, buyerDid, tick));
            const edge = parcelRegistry.grantRole(addr, holder, role, buyerDid, tick);
            appendZoningRoleGranted(services.audit, {
                grantor_civic_did_hash: sha256Hex(edge.granted_by_civic_did),
                holder_civic_did_hash: sha256Hex(edge.holder_civic_did),
                parcel_id: addr,
                role,
                tick,
            });
            return reply.code(200).send({ granted: true, parcel_id: addr, role });
        },
    );

    // --- POST /api/v1/civic/parcels/:id/roles/revoke (owner-only; routes through severance) ---
    app.post<{ Params: { id: string }; Body: Record<string, unknown> }>(
        '/api/v1/civic/parcels/:id/roles/revoke',
        async (req, reply) => {
            const guarded = requireCivicWriter(req, reply, services);
            if (!guarded) return reply;
            const { parcelRegistry, buyerDid } = guarded;
            const addr = req.params.id;
            const body = (req.body ?? {}) as Record<string, unknown>;
            const holder = body['holder_civic_did'];
            const rawReason = body['reason'];
            if (typeof holder !== 'string' || !CIVIC_DID_RE.test(holder)) {
                return reply.code(400).send({ error: 'invalid_holder' });
            }
            // A human can never hold a role edge → never has one to revoke (D-NH-07).
            if (HUMAN_CIVIC_DID_RE.test(holder) || isHumanDid(holder)) {
                return reply.code(403).send({ error: 'humans_cannot_hold_role' });
            }
            if (parcelRegistry.roleOf(addr, buyerDid) !== 'owner') {
                return reply.code(403).send({ error: 'not_owner' });
            }
            // for_cause short-circuits the FSM to SETTLEMENT with a dispute flag; otherwise the
            // event reason is owner_revoked (the audit reason mirrors the severance outcome).
            const forCause = rawReason === 'for_cause';
            const tick = currentTick(services);
            // One ledger step, so a waiting revoke never leaves the database saying "revoked"
            // while memory still grants the role. Database first: if that write fails nothing
            // has changed; the other order would let a revoked role come back at a restart.
            // Revoke leaves every debt between the two as it is (D-NH-06 amended 2026-12-01).
            await withLedger(async () => {
                await guarded.store.persistRoleRevoke(addr, holder, tick);
                parcelRegistry.revokeRole(addr, holder, forCause ? 'for_cause' : 'owner_revoked', tick);
            });
            appendZoningRoleRevoked(services.audit, {
                holder_civic_did_hash: sha256Hex(holder),
                parcel_id: addr,
                reason: forCause ? 'for_cause' : 'owner_revoked',
                tick,
            });
            return reply.code(200).send({ revoked: true, parcel_id: addr });
        },
    );

    // --- POST /api/v1/civic/parcels/:id/board/post (owner/staff post a task) ---
    app.post<{ Params: { id: string }; Body: Record<string, unknown> }>(
        '/api/v1/civic/parcels/:id/board/post',
        async (req, reply) => {
            const guarded = requireCivicWriter(req, reply, services);
            if (!guarded) return reply;
            const { parcelRegistry, buyerDid } = guarded;
            const addr = req.params.id;
            const body = (req.body ?? {}) as Record<string, unknown>;
            const taskRef = body['task_ref'];
            const payBios = body['pay_bios'];
            // The board is saved; the column that holds the task text takes 255 characters.
            if (typeof taskRef !== 'string' || taskRef.length === 0 || taskRef.length > 255) {
                return reply.code(400).send({ error: 'invalid_task_ref' });
            }
            if (!Number.isSafeInteger(payBios) || (payBios as number) <= 0) {
                return reply.code(400).send({ error: 'invalid_pay_bios' });
            }
            // Owner/staff only (the board-post affordance).
            const role = parcelRegistry.roleOf(addr, buyerDid);
            if (role !== 'owner' && role !== 'staff') {
                return reply.code(403).send({ error: 'not_owner_or_staff' });
            }
            // scope_ref body stays Grid-side — only the agreement id crosses back to the caller.
            const agreement = postTask({
                parcel_id: addr,
                parties: [buyerDid, ''],
                scope_ref: taskRef,
                settlement_amount_wei: payBios as number,
                term_ticks: 0,
            });
            // Saved, or not posted: a task the database refused is taken off the board again.
            try {
                await guarded.store.persistCowork(agreement, { created: currentTick(services) });
            } catch (e) {
                removeAgreement(agreement.agreement_id);
                throw e;
            }
            return reply.code(200).send({ posted: true, parcel_id: addr, task_id: agreement.agreement_id });
        },
    );

    // --- POST /api/v1/civic/parcels/:id/board/claim (any role with board access) ---
    app.post<{ Params: { id: string }; Body: Record<string, unknown> }>(
        '/api/v1/civic/parcels/:id/board/claim',
        async (req, reply) => {
            const guarded = requireCivicWriter(req, reply, services);
            if (!guarded) return reply;
            const { parcelRegistry, buyerDid } = guarded;
            const addr = req.params.id;
            const body = (req.body ?? {}) as Record<string, unknown>;
            const taskId = body['task_id'];
            if (typeof taskId !== 'string' || taskId.length === 0) {
                return reply.code(400).send({ error: 'invalid_task_id' });
            }
            // Board access — every role (owner/staff/guest) on this parcel.
            if (parcelRegistry.roleOf(addr, buyerDid) === null) {
                return reply.code(403).send({ error: 'no_board_access' });
            }
            // The task must be on THIS parcel's board: board access was checked for this
            // parcel only. And whoever posted it must still run the place (owner or staff):
            // a task left behind by someone who has gone cannot bind them to a new worker.
            const task = getAgreement(taskId);
            if (!task || task.parcel_id !== addr) return reply.code(404).send({ error: 'task_not_found' });
            const hostRole = parcelRegistry.roleOf(addr, task.parties[0]);
            if (hostRole !== 'owner' && hostRole !== 'staff') {
                return reply.code(409).send({ error: 'task_host_left' });
            }
            if (task.status !== 'posted') return reply.code(409).send({ error: 'cowork_not_claimable' });
            // The database decides: its row changes only while the task is still posted, so of
            // two claims arriving together one wins there and the other is told no. A claim
            // the database refused, or could not take, leaves the task on the board.
            if (!(await guarded.store.persistClaim(taskId, buyerDid))) {
                return reply.code(409).send({ error: 'cowork_not_claimable' });
            }
            try {
                const agreement = claimTask(taskId, buyerDid);
                return reply.code(200).send({ claimed: true, task_id: agreement.agreement_id });
            } catch (err) {
                const msg = err instanceof Error ? err.message : 'cowork_error';
                if (msg.startsWith('cowork_not_found')) return reply.code(404).send({ error: 'task_not_found' });
                return reply.code(409).send({ error: msg.split(':')[0] });
            }
        },
    );

    // --- POST /api/v1/civic/parcels/:id/board/complete (host confirms; ALWAYS settles) ---
    app.post<{ Params: { id: string }; Body: Record<string, unknown> }>(
        '/api/v1/civic/parcels/:id/board/complete',
        async (req, reply) => {
            const guarded = requireCivicWriter(req, reply, services);
            if (!guarded) return reply;
            const { parcelRegistry, buyerDid } = guarded;
            const addr = req.params.id;
            const body = (req.body ?? {}) as Record<string, unknown>;
            const taskId = body['task_id'];
            if (typeof taskId !== 'string' || taskId.length === 0) {
                return reply.code(400).send({ error: 'invalid_task_id' });
            }
            // The task must be on THIS parcel's board, so the session is recorded against the
            // parcel it happened on. No role is asked of the host here, on purpose: once work
            // is claimed it is owed (D-NH-06), also when the host has since lost the place.
            const task = getAgreement(taskId);
            if (!task || task.parcel_id !== addr) return reply.code(404).send({ error: 'task_not_found' });
            // One completion of a task at a time: a second request for the same task while the
            // first is still settling would otherwise pass the same check and settle it again.
            if (completing.has(taskId)) return reply.code(409).send({ error: 'cowork_not_completable' });
            completing.add(taskId);
            const startTick = currentTick(services);
            const endTick = startTick;
            try {
                // D-NH-06 — completion ALWAYS settles: money when the host is funded, else an
                // IOU. Either way the task row and what settles it are written in ONE database
                // transaction (ParcelStore.settleCowork): the row goes claimed → completed only
                // once, so a task can be paid once, also across a restart.
                // The ledger changes one request at a time: between a debt changing in memory
                // and that change being saved, no payment and no other settlement may act on it.
                const { agreement, saved } = await withLedger(async () => {
                    const touched = new Set<string>();
                    const noteIou: LedgerDeps = {
                        persistIou: (e) => { touched.add(e.iou_id); },
                        persistIouSettle: (id) => { touched.add(id); },
                    };
                    let paid = false;
                    const agreement = await completeTask(taskId, buyerDid, {
                        funded: true,
                        start_tick: startTick,
                        end_tick: endTick,
                        // Funded: flip the row and move host → worker together. An underfunded host
                        // throws insufficient_balance with nothing changed, and completeTask falls
                        // back to an IOU.
                        settleWei: async (from, to, amt) => {
                            await guarded.store.settleCowork({
                                agreementId: taskId, tick: endTick,
                                pay: { fromDid: from, toDid: to, amountWei: BigInt(amt) },
                            });
                            paid = true;
                        },
                        recordIou: (creditor, debtor, amount, reasonRef, tick) => {
                            recordIou(creditor, debtor, amount, reasonRef, tick, noteIou);
                        },
                        bumpTrust: (parcelId, workerDid, delta) => parcelRegistry.bumpTrust(parcelId, workerDid, delta),
                    });
                    let saved = paid;
                    if (!paid) {
                        // No money moved (an IOU stands in memory, or the host did the work itself):
                        // flip the row and write the debts together. If this fails nothing was paid;
                        // the task reads as claimed again after a restart and can be finished then.
                        try {
                            const byId = new Map(allIous().map((e) => [e.iou_id, e]));
                            const ious = [...touched].map((id) => byId.get(id)).filter((e) => e !== undefined);
                            await guarded.store.settleCowork({ agreementId: taskId, tick: endTick, ious });
                            saved = true;
                        } catch (e) {
                            req.log.warn({ parcel_id: addr, task_id: taskId, err: e instanceof Error ? e.message : String(e) }, 'cowork_settlement_persist_failed');
                        }
                    }
                    return { agreement, saved };
                });
                // A settlement the database did not take will be done again after a restart.
                // Its trust and its session are recorded then, once — not now and again later.
                if (!saved) return reply.code(200).send({ completed: true, task_id: agreement.agreement_id });
                // Honored work raised the worker's trust on this parcel; save it with the edge.
                const workerEdge = parcelRegistry.rolesFor(addr)
                    .find((e) => e.holder_civic_did === agreement.parties[1] && e.revoked_tick === undefined);
                if (workerEdge) {
                    try {
                        await guarded.store.persistRoleTrust(addr, workerEdge.holder_civic_did, workerEdge.trust_score);
                    } catch (e) {
                        req.log.warn({ parcel_id: addr, err: e instanceof Error ? e.message : String(e) }, 'role_trust_persist_failed');
                    }
                }
                // A session is two minds working together. A task someone posted and did alone
                // settles, but it is not a session and is not recorded as one.
                if (agreement.parties[0] !== agreement.parties[1]) {
                    // Emit zoning.cowork_session (99) — participants HASHED (single hash over the
                    // sorted DID set); NO raw DIDs, NO board/task/scope text crosses (D-60-10).
                    const participants = [agreement.parties[0], agreement.parties[1]].sort();
                    appendZoningCoworkSession(services.audit, {
                        end_tick: endTick,
                        parcel_id: addr,
                        participant_count: participants.length,
                        participants_hash: sha256Hex(participants.join('|')),
                        start_tick: startTick,
                    });
                }
                return reply.code(200).send({ completed: true, task_id: agreement.agreement_id });
            } catch (err) {
                const msg = err instanceof Error ? err.message : 'cowork_error';
                if (msg.startsWith('cowork_not_found')) return reply.code(404).send({ error: 'task_not_found' });
                if (msg.startsWith('cowork_not_host')) return reply.code(403).send({ error: 'not_host' });
                // A rule the board or the ledger refused is a 409 with its code. Anything else
                // (a database fault) is not the caller's doing and must not hand them its text.
                if (/^(cowork|iou)_[a-z_]+/.test(msg)) return reply.code(409).send({ error: msg.split(':')[0] });
                throw err;
            } finally {
                completing.delete(taskId);
            }
        },
    );

    // --- GET /api/v1/civic/ious (the caller's own outstanding debts and credits) ---
    app.get<{ Querystring: { obligation_cas?: string; receipt_iou_id?: string } }>('/api/v1/civic/ious', async (req, reply) => {
        const guarded = requireCivicWriter(req, reply, services);
        if (!guarded) return reply;
        const me = guarded.buyerDid;
        if (req.query.receipt_iou_id !== undefined) {
            const id = req.query.receipt_iou_id;
            if (req.query.obligation_cas !== '1' || typeof id !== 'string' || !/^iou:\d{1,12}$/.test(id)) {
                return reply.code(400).send({ error: 'invalid_receipt_request' });
            }
            const receipt = await guarded.store.iouPaymentReceipt(id, me);
            if (!receipt) return reply.code(404).send({ error: 'iou_receipt_not_found' });
            return reply.code(200).send({ obligation_cas_version: 1, civic_did: me, ...receipt, paid: true });
        }
        // A debt is bookkeeping between two: each side sees its own, nobody sees another's.
        const row = (e: IouEntry, counterparty: string) => ({
            iou_id: e.iou_id, counterparty_civic_did: counterparty, amount_wei: e.amount_wei, created_tick: e.created_tick,
        });
        const open = allIous().filter((e) => e.settled_tick === null);
        return reply.code(200).send({
            i_owe: open.filter((e) => e.debtor_civic_did === me).map((e) => row(e, e.creditor_civic_did)),
            owed_to_me: open.filter((e) => e.creditor_civic_did === me).map((e) => row(e, e.debtor_civic_did)),
            ...(req.query.obligation_cas === '1' ? { obligation_cas_version: 1, civic_did: me } : {}),
        });
    });

    // --- POST /api/v1/civic/ious/:id/pay (the debtor pays one debt, in full) ---
    app.post<{ Params: { id: string }; Body: { obligation_cas_version?: unknown; expected_amount?: unknown; expected_civic_did?: unknown; expected_counterparty?: unknown } }>(
        '/api/v1/civic/ious/:id/pay',
        async (req, reply) => {
            const guarded = requireCivicWriter(req, reply, services);
            if (!guarded) return reply;
            const me = guarded.buyerDid;
            const iouId = req.params.id;
            const body = req.body;
            const conditional = body?.obligation_cas_version !== undefined || body?.expected_amount !== undefined
                || body?.expected_civic_did !== undefined || body?.expected_counterparty !== undefined;
            if (conditional && (body?.obligation_cas_version !== 1 || !exactPaymentAmount(body?.expected_amount)
                || body?.expected_civic_did !== me || typeof body?.expected_counterparty !== 'string')) {
                return reply.code(400).send({ error: 'invalid_payment_precondition' });
            }
            if (!/^iou:\d{1,12}$/.test(iouId)) return reply.code(400).send({ error: 'invalid_iou_id' });
            return withLedger(async () => {
                const entry = allIous().find((e) => e.iou_id === iouId);
                // Only the two parties may learn that the debt exists.
                if (!entry || (entry.debtor_civic_did !== me && entry.creditor_civic_did !== me)) {
                    return reply.code(404).send({ error: 'iou_not_found' });
                }
                if (entry.debtor_civic_did !== me) return reply.code(403).send({ error: 'not_debtor' });
                if (entry.settled_tick !== null) return reply.code(409).send({ error: 'iou_already_settled' });
                // P-GOALPAY-02: the DB transaction independently compares the same outstanding row.
                if (conditional && (!Number.isSafeInteger(entry.amount_wei) || String(entry.amount_wei) !== body?.expected_amount
                    || entry.creditor_civic_did !== body?.expected_counterparty)) {
                    return reply.code(409).send({ error: 'iou_not_payable' });
                }
                const tick = currentTick(services);
                try {
                    // Database first, in one transaction: the row is marked settled and the money
                    // moves together, or neither does. Memory follows only once that has landed.
                    await guarded.store.payIou({
                        iouId, debtorDid: me, creditorDid: entry.creditor_civic_did,
                        amountWei: BigInt(entry.amount_wei), tick,
                    });
                } catch (err) {
                    const msg = err instanceof Error ? err.message : '';
                    if (msg === 'insufficient_balance') return reply.code(402).send({ error: 'insufficient_funds' });
                    // The database did not take this payment, or its answer was lost. If it
                    // holds the debt as PAID, memory is behind: a paid debt left outstanding
                    // there would still be netted against, and written back as unpaid.
                    const paidTick = await guarded.store.iouPaidTick(iouId).catch(() => null);
                    if (paidTick !== null) {
                        settleIou(iouId, paidTick);
                        if (conditional || msg.startsWith('iou_not_payable')) {
                            return reply.code(409).send({ error: 'iou_already_settled' });   // paid by an earlier request
                        }
                        req.log.warn({ iou_id: iouId, err: msg }, 'iou_payment_answer_lost');
                        return reply.code(200).send({ paid: true, iou_id: iouId, amount_wei: entry.amount_wei });
                    }
                    if (msg.startsWith('iou_not_payable')) return reply.code(409).send({ error: 'iou_not_payable' });
                    throw err;
                }
                settleIou(iouId, tick);
                return reply.code(200).send({ paid: true, iou_id: iouId, amount_wei: entry.amount_wei, ...(conditional ? { obligation_cas_version: 1, civic_did: me, counterparty_civic_did: entry.creditor_civic_did } : {}) });
            });
        },
    );
}

/**
 * The ledger changes one request at a time. A debt can change in memory (two debts
 * cancelling, a role removed) a moment before that change is saved; a payment or another
 * settlement that acted in between would work from one picture and write over the other.
 * One process, so a chain of promises is the whole lock. Never call it from inside itself.
 */
let ledgerTail: Promise<unknown> = Promise.resolve();
/** How long the ledger waits for one request before letting the next one in. */
export const LEDGER_WAIT_MS = 30_000;
export function withLedger<T>(fn: () => Promise<T>, waitMs = LEDGER_WAIT_MS): Promise<T> {
    // `turnOver` settles when this step has ended, or has been given up on. It is what the
    // next request waits for.
    let release!: () => void;
    const turnOver = new Promise<void>((resolve) => { release = resolve; });
    const step = async (): Promise<T> => {
        // The clock starts when the step STARTS, not when it joined the queue: a request
        // that waited long behind a stalled one still gets its whole turn. A step that
        // never returns (a stalled database call) must not hold every later payment and
        // settlement until a restart; after `waitMs` the next goes ahead, and it is logged,
        // because from then on the two may overlap.
        const timer = setTimeout(() => {
            console.warn(`[ledger] a ledger step has not returned after ${waitMs}ms; letting the next request in`);
            release();
        }, waitMs);
        try {
            return await fn();
        } finally {
            clearTimeout(timer);
            release();
        }
    };
    const run = ledgerTail.then(step, step);
    ledgerTail = turnOver;
    return run;
}

/** Task ids with a completion in flight (one process, so a Set is the whole lock). */
const completing = new Set<string>();

/**
 * The edge a grant is about to make, built before memory changes so the database can be
 * written first. Trust resumes from an earlier edge of the same holder, as grantRole does.
 */
function pendingEdge(
    registry: ParcelRegistry, addr: string, holder: string, role: 'staff' | 'guest', grantor: string, tick: number,
): RoleEdge {
    const prior = registry.rolesFor(addr).find((e) => e.holder_civic_did === holder);
    return {
        parcel_id: addr, holder_civic_did: holder, role,
        granted_by_civic_did: grantor, granted_tick: tick, trust_score: prior?.trust_score ?? 0,
    };
}

/**
 * Resolve both registries + the caller's Civic-DID for a write route, enforcing
 * D-NH-07. Returns null after sending the appropriate error response:
 *   - 503 if either registry/store is missing
 *   - 401 if the caller is not a civic_member with a valid Civic-DID (anon / human_visitor)
 *   - 403 humans_cannot_own_land if the DID is a did:civic:noesis:human:* form (defensive)
 */
/**
 * D-V3-48 §5.5b (operator 2026-11-29) — who may enter or leave a structure: a citizen Nous (its
 * Civic-DID, as every parcel act) or a Nous visitor (tier `visitor`: a live border pass of this
 * Grid, its existence-DID). Which structure it may enter is the registry's rule alone (`join`:
 * open, or its DID on the list). A person — citizen or visitor — never occupies land (D-NH-07).
 * Every other tier is refused. Pure: P-IMM-11 (verification/PROPERTIES.md).
 */
export type EntrantVerdict =
    | { ok: true; did: string }
    | { ok: false; status: 401 | 403; error: 'unauthorized' | 'humans_cannot_own_land' };

export function entrantOf(ctx: { did?: string; tier?: string } | null | undefined): EntrantVerdict {
    const did = ctx?.did;
    if (!did) return { ok: false, status: 401, error: 'unauthorized' };
    if (ctx?.tier === 'civic_member' && CIVIC_DID_RE.test(did)) {
        if (HUMAN_CIVIC_DID_RE.test(did)) return { ok: false, status: 403, error: 'humans_cannot_own_land' };
        return { ok: true, did };
    }
    if (ctx?.tier === 'visitor' && EXISTENCE_DID_RE.test(did)) {
        if (!NOUS_EXISTENCE_DID_RE.test(did)) return { ok: false, status: 403, error: 'humans_cannot_own_land' };
        return { ok: true, did };
    }
    return { ok: false, status: 401, error: 'unauthorized' };
}


/** requireCivicWriter for the two acts a visitor may do (join, leave): see entrantOf. */
function requireEntrant(
    req: import('fastify').FastifyRequest,
    reply: import('fastify').FastifyReply,
    services: GridServices,
): { parcelRegistry: NonNullable<GridServices['parcels']>['registry']; buyerDid: string } | null {
    const parcels = services.parcels;
    if (!parcels) {
        reply.code(503).send({ error: 'civic_parcels_unavailable' });
        return null;
    }
    if (!services.registry) {
        reply.code(503).send({ error: 'civic_registry_unavailable' });
        return null;
    }
    const v = entrantOf(req.didContext);
    if (!v.ok) {
        reply.code(v.status).send({ error: v.error });
        return null;
    }
    return { parcelRegistry: parcels.registry, buyerDid: v.did };
}

function requireCivicWriter(
    req: import('fastify').FastifyRequest,
    reply: import('fastify').FastifyReply,
    services: GridServices,
):
    | {
          parcelRegistry: NonNullable<GridServices['parcels']>['registry'];
          store: NonNullable<GridServices['parcels']>['store'];
          nousRegistry: NonNullable<GridServices['registry']>;
          buyerDid: string;
      }
    | null {
    const parcels = services.parcels;
    const nousRegistry = services.registry;
    if (!parcels) {
        reply.code(503).send({ error: 'civic_parcels_unavailable' });
        return null;
    }
    if (!nousRegistry) {
        reply.code(503).send({ error: 'civic_registry_unavailable' });
        return null;
    }

    const ctx = req.didContext;
    const did = ctx?.did;
    // Tier gate: anon + human_visitor + government are all rejected here (Nous-only land).
    if (!did || ctx?.tier !== 'civic_member' || !CIVIC_DID_RE.test(did)) {
        reply.code(401).send({ error: 'unauthorized' });
        return null;
    }
    // D-NH-07 defensive: a human Civic-DID can never own/occupy land.
    if (HUMAN_CIVIC_DID_RE.test(did)) {
        reply.code(403).send({ error: 'humans_cannot_own_land' });
        return null;
    }

    return { parcelRegistry: parcels.registry, store: parcels.store, nousRegistry, buyerDid: did };
}

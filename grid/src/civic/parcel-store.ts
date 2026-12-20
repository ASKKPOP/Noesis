/**
 * Phase 58 HOUSE-1 (NH1-01 / D-58-01 / D-58-02) — write-through ParcelStore.
 *
 * MySQL is the source of truth; the ParcelRegistry is a read cache. Every mutation
 * writes the DB row FIRST, then the route mirrors it into memory. On boot, hydrate()
 * reloads every row for the grid back into the registry.
 *
 * Lesson — HumanRegistry incident (2026-06-11): an in-memory registry not backed by
 * MySQL lost state on restart and diverged from the chain. Don't repeat it.
 *
 * Occupants are NOT persisted: presence is memory-only (R-H-09), so there is no
 * occupants column and no write for it here.
 */
import type { Pool, PoolConnection, RowDataPacket, ResultSetHeader } from 'mysql2/promise';
import type { ParcelRegistry } from './parcel-registry.js';
import type { Parcel, StructureType, Visibility, Interior, ParcelCondition } from './types.js';
import type { Role, RoleEdge } from './roles.js';
import {
    gravityPrice, GENESIS_CORE_SEED_PLAN, PURCHASABLE_RINGS, CREW_BUILT_GRID,
    foundingStructureName, foundingStructureOf, type SeedPlanEntry,
} from './founding-law.js';
import { upsertIou, type IouEntry } from './credit-ledger.js';
import { upsertAgreement, type CoworkAgreement } from './cowork.js';
import { creditAccountOnConn, debitAccountOnConn } from '../economy/wei-ops.js';
import { earnCreditOnConn } from '../economy/credit-ops.js';

/** A civic_parcels DB row (snake_case columns as returned by mysql2). */
export interface ParcelRow extends RowDataPacket {
    parcel_id: string;
    grid_name: string;
    zone_id: string;
    ring: number;
    sector_deg: string | number;   // mysql2 returns DECIMAL as string
    level: number;
    owner_civic_did: string | null;
    price_wei: string | number;   // mysql2 returns BIGINT UNSIGNED as string
    acquired_at_tick: number | null;
    structure_name: string | null;
    structure_type: StructureType | null;
    visibility: Visibility | null;
    built_at_tick: number | null;
    named_address: string | null;
    entry_policy: 'open' | 'allowlist';
    entry_allowlist: string[] | string | null;
    // Phase 59 HOUSE-2 (v39) — interiors + upkeep columns.
    structure_interior: Interior | string | null;
    condition: ParcelCondition;
    last_upkeep_tick: number | null;
    missed_periods: number;
    // Phase 60 HOUSE-3 (v40) — shop⇄structure binding.
    bound_shop_id: string | null;
}

/** A civic_parcel_roles DB row (snake_case columns as returned by mysql2). */
export interface ParcelRoleRow extends RowDataPacket {
    parcel_id: string;
    holder_civic_did: string;
    role: Role;
    granted_by_civic_did: string;
    granted_tick: number;
    trust_score: string | number;   // mysql2 returns FLOAT predictably as number, defensive cast
    revoked_tick: number | null;
}

/** A civic_credit_ledger DB row (snake_case columns as returned by mysql2). */
export interface CreditLedgerRow extends RowDataPacket {
    iou_id: string;
    creditor_civic_did: string;
    debtor_civic_did: string;
    amount_wei: string | number;   // mysql2 returns BIGINT UNSIGNED as string
    reason_ref: string;
    created_tick: number;
    settled_tick: number | null;
}

/** A civic_cowork_agreements DB row (snake_case columns as returned by mysql2). */
export interface CoworkAgreementRow extends RowDataPacket {
    agreement_id: string;
    parcel_id: string;
    host_civic_did: string;
    worker_civic_did: string | null;
    scope_ref: string;
    settlement_amount_wei: string | number;
    term_ticks: number;
    status: 'posted' | 'claimed' | 'completed' | 'cancelled';
    created_tick: number;
    completed_tick: number | null;
}

/** Map a DB row into the in-memory Parcel shape (entry_allowlist may arrive as JSON text). */
function rowToParcel(row: ParcelRow): Parcel {
    const allowlist = Array.isArray(row.entry_allowlist)
        ? row.entry_allowlist
        : typeof row.entry_allowlist === 'string' && row.entry_allowlist.length > 0
            ? (JSON.parse(row.entry_allowlist) as string[])
            : [];
    const interior = parseInterior(row.structure_interior);
    return {
        id: row.parcel_id,
        gridId: row.grid_name,
        zoneId: row.zone_id,
        ring: row.ring,
        sector: Number(row.sector_deg),
        level: row.level,
        ownerDid: row.owner_civic_did,
        priceWei: Number(row.price_wei),
        structure: row.structure_name !== null && row.structure_type !== null
            ? {
                name: row.structure_name,
                type: row.structure_type,
                visibility: row.visibility ?? 'open',
                builtAtTick: row.built_at_tick ?? 0,
                namedAddress: row.named_address,
                ...(interior ? { interior } : {}),
                ...(row.bound_shop_id ? { boundShopId: row.bound_shop_id } : {}),
            }
            : null,
        entryPolicy: { policy: row.entry_policy, allowlist },
        acquiredAtTick: row.acquired_at_tick,
        condition: row.condition ?? 'maintained',
        ...(row.last_upkeep_tick !== null && row.last_upkeep_tick !== undefined
            ? { lastUpkeepTick: row.last_upkeep_tick }
            : {}),
        missedPeriods: row.missed_periods ?? 0,
    };
}

/** Parse the structure_interior JSON column (mysql2 may return it as text). */
function parseInterior(raw: Interior | string | null | undefined): Interior | undefined {
    if (raw === null || raw === undefined) return undefined;
    if (typeof raw === 'string') {
        if (raw.length === 0) return undefined;
        return JSON.parse(raw) as Interior;
    }
    return raw;
}

export class ParcelStore {
    constructor(
        private readonly pool: Pool,
        private readonly gridName: string = 'genesis',
    ) {}

    /**
     * Seed the Genesis Core (D-58-03) idempotently. INSERT IGNORE per
     * GENESIS_CORE_SEED_PLAN — re-running on an already-seeded grid inserts 0 rows.
     * Purchasable parcels are priced via gravityPrice(ring); civic rings get price 0.
     * Mirrors every seeded parcel into the registry. Emits NO audit events.
     * Returns the number of rows seeded.
     */
    async seedGenesisCore(registry: ParcelRegistry): Promise<number> {
        const parcels = buildGenesisCoreParcels(this.gridName);
        const inserted = await this.insertParcels(parcels);
        for (const p of parcels) registry.upsert(p);
        return inserted;
    }

    /**
     * Persist newly seeded land (Genesis Core seed, or land a Polis law opened in a zone).
     * INSERT IGNORE — a parcel that already exists is left untouched. Returns rows inserted.
     */
    async insertParcels(parcels: readonly Parcel[]): Promise<number> {
        let inserted = 0;
        for (const p of parcels) {
            const structure = p.structure;
            const [res] = await this.pool.query<ResultSetHeader>(
                `INSERT IGNORE INTO civic_parcels
                    (parcel_id, grid_name, zone_id, ring, sector_deg, level,
                     owner_civic_did, price_wei, acquired_at_tick,
                     structure_name, structure_type, visibility, built_at_tick,
                     named_address, entry_policy, entry_allowlist)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                    p.id, p.gridId, p.zoneId, p.ring, p.sector, p.level,
                    p.ownerDid, p.priceWei, p.acquiredAtTick,
                    structure?.name ?? null, structure?.type ?? null,
                    structure?.visibility ?? null, structure?.builtAtTick ?? null,
                    structure?.namedAddress ?? null,
                    p.entryPolicy.policy, JSON.stringify(p.entryPolicy.allowlist),
                ],
            );
            if (res.affectedRows > 0) inserted++;
        }
        return inserted;
    }

    /**
     * Hydrate the in-memory registry from the DB on boot (DB is source of truth).
     * Reads every parcel row for this grid and upserts it into the registry.
     * Occupants are never rehydrated (presence is memory-only). Returns row count.
     */
    async hydrate(registry: ParcelRegistry): Promise<number> {
        const [rows] = await this.pool.query<ParcelRow[]>(
            `SELECT * FROM civic_parcels WHERE grid_name = ?`,
            [this.gridName],
        );
        for (const row of rows) {
            registry.upsert(rowToParcel(row));
        }
        // Phase 60 HOUSE-3 (v40 / D-60-01) — rehydrate role edges anchored to Civic-DIDs
        // so two Nous resume at their existing trust level after a restart. Revoked edges
        // (revoked_tick set) are retained as history; the registry resolves them to no role.
        const [roleRows] = await this.pool.query<ParcelRoleRow[]>(
            `SELECT r.* FROM civic_parcel_roles r
                JOIN civic_parcels p ON p.parcel_id = r.parcel_id
              WHERE p.grid_name = ?`,
            [this.gridName],
        );
        for (const r of roleRows) {
            registry.upsertRoleEdge(rowToRoleEdge(r));
        }
        // Phase 60 HOUSE-3 (v40 / D-60-05) — rehydrate the bilateral IOU ledger so
        // outstanding payables + caps survive a restart (DB is source of truth).
        const [iouRows] = await this.pool.query<CreditLedgerRow[]>(
            `SELECT * FROM civic_credit_ledger WHERE grid_name = ?`,
            [this.gridName],
        );
        for (const r of iouRows) {
            upsertIou(rowToIou(r));
        }
        // Phase 60 HOUSE-3 (v40 / D-60-06) — rehydrate the signed dual-DID Cowork
        // Agreements + board tasks. The DB 'completed' enum maps to the in-memory
        // 'settled' status once a completed_tick is stamped (settlement is recorded).
        const [coworkRows] = await this.pool.query<CoworkAgreementRow[]>(
            `SELECT * FROM civic_cowork_agreements WHERE grid_name = ?`,
            [this.gridName],
        );
        for (const r of coworkRows) {
            upsertAgreement(rowToCowork(r));
        }
        return rows.length;
    }

    /**
     * D-V3-46 (2026-11-29) — one-time reconcile at boot, after hydrate: a Grid seeded before the
     * registry recorded the crew's rooms gets them now. Each crew-built parcel (foundingStructureOf)
     * whose structure is empty AND which has no owner is given its founding structure, DB-first
     * exactly as seeding writes one, then mirrored into the registry. The UPDATE re-checks both
     * conditions in the database, so a parcel bought or built meanwhile is never touched.
     * It never changes an owned parcel or an existing structure, and a second run changes nothing
     * (P-CREWBUILT-01/03). Like seeding (world creation) it emits NO audit event.
     * Returns how many parcels it set, and the crew-built parcels it left alone because they are
     * owned with no structure (none on prod at the time of writing).
     */
    async reconcileCrewBuilt(registry: ParcelRegistry): Promise<{ set: number; ownedUnbuilt: string[] }> {
        let set = 0;
        const ownedUnbuilt: string[] = [];
        for (const p of registry.list()) {
            if (p.gridId !== this.gridName || p.structure !== null) continue;
            const founding = foundingStructureOf(p.id);
            if (founding === null) continue;
            if (p.ownerDid !== null) { ownedUnbuilt.push(p.id); continue; }
            const [res] = await this.pool.query<ResultSetHeader>(
                `UPDATE civic_parcels
                    SET structure_name = ?, structure_type = ?, visibility = ?,
                        built_at_tick = ?, named_address = NULL
                  WHERE parcel_id = ? AND grid_name = ? AND owner_civic_did IS NULL
                    AND (structure_name IS NULL OR structure_type IS NULL)`,
                [founding.name, founding.type, founding.visibility, founding.builtAtTick, p.id, this.gridName],
            );
            if (res.affectedRows !== 1) continue; // the database says it was bought or built: leave it
            registry.upsert({ ...p, structure: founding });
            set++;
        }
        return { set, ownedUnbuilt };
    }

    /**
     * Persist a purchase DB-first (owner + acquisition tick). When `conn` is supplied,
     * executes on the caller's transaction so buyer debit + treasury credit + parcel
     * ownership commit or roll back atomically (P-PARCELBUY-01).
     */
    async persistPurchase(parcel: Parcel, conn?: PoolConnection): Promise<void> {
        const executor = conn ?? this.pool;
        // P-ZONE-06: the row must still exist and be unowned. A zone law that retired the lot
        // first (ZoneRegistry.removeZone holds its rows FOR UPDATE) leaves nothing to update:
        // throwing rolls the buyer's debit back instead of charging for land that is gone.
        const [res] = await executor.query<ResultSetHeader>(
            `UPDATE civic_parcels
                SET owner_civic_did = ?, acquired_at_tick = ?
              WHERE parcel_id = ? AND owner_civic_did IS NULL`,
            [parcel.ownerDid, parcel.acquiredAtTick, parcel.id],
        );
        if (res.affectedRows !== 1) throw new Error('parcel_unavailable');
    }

    /** Persist a built structure DB-first (embedded structure columns). */
    async persistBuild(parcel: Parcel): Promise<void> {
        const s = parcel.structure;
        await this.pool.query<ResultSetHeader>(
            `UPDATE civic_parcels
                SET structure_name = ?, structure_type = ?, visibility = ?,
                    built_at_tick = ?, named_address = ?
              WHERE parcel_id = ?`,
            [
                s?.name ?? null, s?.type ?? null, s?.visibility ?? null,
                s?.builtAtTick ?? null, s?.namedAddress ?? null, parcel.id,
            ],
        );
    }

    /** Persist an entry-policy change DB-first (policy + allowlist JSON). */
    async persistEntryPolicy(parcel: Parcel): Promise<void> {
        // The owner's public/private choice moves the structure's visibility with the policy
        // (P-HOME-02), so both are written together; a parcel with no structure keeps NULL.
        await this.pool.query<ResultSetHeader>(
            `UPDATE civic_parcels
                SET entry_policy = ?, entry_allowlist = ?, visibility = ?
              WHERE parcel_id = ?`,
            [
                parcel.entryPolicy.policy, JSON.stringify(parcel.entryPolicy.allowlist),
                parcel.structure?.visibility ?? null, parcel.id,
            ],
        );
    }

    /**
     * Persist a furnished interior DB-first (Phase 59 HOUSE-2). The interior tree is
     * Grid-side JSON — it lives in this column and NEVER crosses the audit chain.
     * The caller mirrors the new tree into memory after this write returns.
     */
    async persistInterior(parcel: Parcel): Promise<void> {
        const interior = parcel.structure?.interior ?? null;
        await this.pool.query<ResultSetHeader>(
            `UPDATE civic_parcels
                SET structure_interior = ?
              WHERE parcel_id = ?`,
            [interior ? JSON.stringify(interior) : null, parcel.id],
        );
    }

    /** Persist a condition-ladder change DB-first (condition + missed_periods). Wave 4. */
    async persistCondition(parcel: Parcel): Promise<void> {
        await this.pool.query<ResultSetHeader>(
            `UPDATE civic_parcels
                SET \`condition\` = ?, missed_periods = ?
              WHERE parcel_id = ?`,
            [parcel.condition, parcel.missedPeriods, parcel.id],
        );
    }

    /**
     * Persist an upkeep assessment DB-first: last_upkeep_tick, missed_periods and the
     * condition they produced. Without the condition a worn or derelict parcel came back
     * from a restart as maintained, and a derelict structure was open to visitors again.
     */
    async persistUpkeep(parcel: Parcel): Promise<void> {
        await this.pool.query<ResultSetHeader>(
            `UPDATE civic_parcels
                SET last_upkeep_tick = ?, missed_periods = ?, \`condition\` = ?
              WHERE parcel_id = ?`,
            [parcel.lastUpkeepTick ?? null, parcel.missedPeriods, parcel.condition, parcel.id],
        );
    }

    /**
     * Persist a reclaim DB-first (Wave 4): the parcel goes back to the pool with no
     * owner, the structure and interior are razed, and the ladder resets to maintained.
     * Everything that belonged to the former owner's structure is cleared with it — the
     * loader rebuilds a structure whenever name and type are set, and would attach a
     * left-over shop binding or allowlist to whatever the next owner builds.
     */
    async persistReclaim(parcel: Parcel, tick: number): Promise<void> {
        // Two writes, one transaction: the roles that end with the reclaim and the parcel
        // row itself land together or not at all. Apart, a stop between them would leave
        // either an owner whose staff have silently gone, or a pool parcel whose former
        // staff still hold a role under the next owner.
        const conn = await this.pool.getConnection();
        try {
            await conn.beginTransaction();
            // Every active edge on the parcel ends at this tick; the rows stay as history
            // (never deleted, D-60-02), exactly like an owner's revoke.
            await conn.query<ResultSetHeader>(
                `UPDATE civic_parcel_roles
                    SET revoked_tick = ?
                  WHERE parcel_id = ? AND revoked_tick IS NULL`,
                [tick, parcel.id],
            );
            const back = returnedStructureSql(parcel.id);
            await conn.query<ResultSetHeader>(
                `UPDATE civic_parcels
                    SET owner_civic_did = NULL,
                        acquired_at_tick = NULL,
                        last_upkeep_tick = NULL,
                        ${back.sql},
                        structure_interior = NULL,
                        bound_shop_id = NULL,
                        entry_policy = 'open',
                        entry_allowlist = NULL,
                        \`condition\` = 'maintained',
                        missed_periods = 0
                  WHERE parcel_id = ?`,
                [...back.params, parcel.id],
            );
            await conn.commit();
        } catch (e) {
            try { await conn.rollback(); } catch { /* the first error is the one to report */ }
            throw e;
        } finally {
            conn.release();
        }
    }

    /**
     * Who the database names as a parcel's owner: a civic identity, null when it has none,
     * undefined when there is no such parcel. Asked when a write's answer was lost.
     */
    async ownerInDb(parcelId: string): Promise<string | null | undefined> {
        const [rows] = await this.pool.query<RowDataPacket[]>(
            `SELECT owner_civic_did FROM civic_parcels WHERE parcel_id = ?`, [parcelId],
        );
        if (rows.length === 0) return undefined;
        const owner = rows[0]!['owner_civic_did'];
        return owner === null || owner === undefined ? null : String(owner);
    }

    /**
     * D-MONEY-10 — an owner hands its parcel to the Polis and earns civic-labor credit for
     * it. One transaction: the roles on the parcel end, the parcel returns to the Polis's
     * land (only while the database still names this owner — two gifts of one parcel at the
     * same moment credit once), and the credit is granted. Throws 'not_owner' when the row
     * no longer names the owner (nothing is written then), and 'commit_unknown: …' when the
     * commit's answer was lost (see ownerInDb).
     */
    async giveToPolis(parcel: Parcel, ownerCivicDid: string, credit: bigint, tick: number): Promise<void> {
        const conn = await this.pool.getConnection();
        try {
            await conn.beginTransaction();
            const back = returnedStructureSql(parcel.id);
            const [res] = await conn.query<ResultSetHeader>(
                `UPDATE civic_parcels
                    SET owner_civic_did = NULL,
                        acquired_at_tick = NULL,
                        last_upkeep_tick = NULL,
                        ${back.sql},
                        structure_interior = NULL,
                        bound_shop_id = NULL,
                        entry_policy = 'open',
                        entry_allowlist = NULL,
                        \`condition\` = 'maintained',
                        missed_periods = 0
                  WHERE parcel_id = ? AND owner_civic_did = ?`,
                [...back.params, parcel.id, ownerCivicDid],
            );
            if (res.affectedRows !== 1) throw new Error('not_owner');
            await conn.query<ResultSetHeader>(
                `UPDATE civic_parcel_roles
                    SET revoked_tick = ?
                  WHERE parcel_id = ? AND revoked_tick IS NULL`,
                [tick, parcel.id],
            );
            await earnCreditOnConn(conn, { gridName: this.gridName, civicDid: ownerCivicDid, amount: credit, currentTick: tick });
            try {
                await conn.commit();
            } catch (e) {
                // The commit's answer was lost: the gift may or may not have landed. Said
                // apart from every other failure, so the caller knows to ask the database.
                throw new Error(`commit_unknown: ${e instanceof Error ? e.message : String(e)}`);
            }
        } catch (e) {
            try { await conn.rollback(); } catch { /* the first error is the one to report */ }
            throw e;
        } finally {
            conn.release();
        }
    }

    /* ───────────────── Shop⇄structure binding + place name (v40 / D-60-03/07) ─────────────────
     * DB-first write-through for the Phase 60 HOUSE-3 land columns. `bound_shop_id` is new
     * in v40; `named_address` is the dormant Phase 58 column wired here. hydrate() already
     * reads both via rowToParcel — these are the writers. The caller mirrors memory after.
     */

    /** Persist the shop⇄structure binding DB-first (bound_shop_id; NULL on unbind). */
    async persistBoundShop(parcelId: string, shopId: string | null): Promise<void> {
        await this.pool.query<ResultSetHeader>(
            `UPDATE civic_parcels SET bound_shop_id = ? WHERE parcel_id = ?`,
            [shopId, parcelId],
        );
    }

    /** Persist a place:// name DB-first onto the dormant Phase 58 named_address column. */
    async persistNamedAddress(parcelId: string, namedAddress: string): Promise<void> {
        await this.pool.query<ResultSetHeader>(
            `UPDATE civic_parcels SET named_address = ? WHERE parcel_id = ?`,
            [namedAddress, parcelId],
        );
    }

    /* ───────────────────── Role edges (v40 / D-60-01 / R-60-02) ─────────────────────
     * DB-first write-through, mirroring the persist* pattern above. The owner edge is
     * NEVER written here (implicit from owner_civic_did). A revoke marks the row as
     * history (revoked_tick) and KEEPS it — trust continuity, never a hard-delete.
     */

    /**
     * Persist a role grant DB-first (UPSERT civic_parcel_roles). On a re-grant the PK
     * (parcel_id, holder_civic_did) collides and we refresh the role/grantor/tick while
     * preserving the existing trust_score and clearing any prior revoked_tick (the edge
     * is active again). The caller mirrors the edge into the registry after this returns.
     */
    async persistRole(parcelId: string, edge: RoleEdge): Promise<void> {
        await this.pool.query<ResultSetHeader>(
            `INSERT INTO civic_parcel_roles
                (parcel_id, holder_civic_did, role, granted_by_civic_did, granted_tick, trust_score, revoked_tick)
             VALUES (?, ?, ?, ?, ?, ?, NULL)
             ON DUPLICATE KEY UPDATE
                role = VALUES(role),
                granted_by_civic_did = VALUES(granted_by_civic_did),
                granted_tick = VALUES(granted_tick),
                revoked_tick = NULL`,
            [parcelId, edge.holder_civic_did, edge.role, edge.granted_by_civic_did, edge.granted_tick, edge.trust_score],
        );
    }

    /**
     * Persist a role revoke DB-first: stamp revoked_tick so the edge becomes retained
     * history. The row is KEPT (do NOT hard-delete) so a later re-grant resumes the
     * holder's trust_score (D-60-02 — severance is never a hard kill).
     */
    async persistRoleRevoke(parcelId: string, holderDid: string, revokedTick: number): Promise<void> {
        await this.pool.query<ResultSetHeader>(
            `UPDATE civic_parcel_roles
                SET revoked_tick = ?
              WHERE parcel_id = ? AND holder_civic_did = ?`,
            [revokedTick, parcelId, holderDid],
        );
    }

    /** Persist the trust an active edge has earned (honored work raises it). */
    async persistRoleTrust(parcelId: string, holderDid: string, trustScore: number): Promise<void> {
        await this.pool.query<ResultSetHeader>(
            `UPDATE civic_parcel_roles
                SET trust_score = ?
              WHERE parcel_id = ? AND holder_civic_did = ?`,
            [trustScore, parcelId, holderDid],
        );
    }

    /* ───────────────── IOU ledger (v40 / D-60-05 / R-60-07) ─────────────────
     * DB-first write-through for the bilateral mutual-credit ledger. Recording an IOU
     * persists the payable; settlement / counter-net stamps settled_tick. Recording
     * emits NOTHING on chain (private bookkeeping); the caller mirrors memory after.
     */

    /**
     * Persist an IOU DB-first (UPSERT civic_credit_ledger). On a counter-net the amount +
     * settled_tick may change, so an existing iou_id refreshes those fields in place.
     */
    async persistIou(entry: IouEntry): Promise<void> {
        await this.pool.query<ResultSetHeader>(IOU_UPSERT_SQL, this.iouParams(entry));
    }

    private iouParams(entry: IouEntry): unknown[] {
        return [
            entry.iou_id, this.gridName, entry.creditor_civic_did, entry.debtor_civic_did,
            entry.amount_wei, entry.reason_ref, entry.created_tick, entry.settled_tick,
        ];
    }

    /**
     * The debtor pays a debt in full. One transaction holds both halves: the row is marked
     * settled, only while it is still this debtor's outstanding debt of exactly this amount,
     * and the money moves from debtor to creditor. All of it lands or none of it, so a debt
     * cannot be paid twice and cannot be marked paid without the money having moved.
     * Throws `iou_not_payable` when the row is not that debt (already settled, changed, or
     * not there) and `insufficient_balance` (nothing changed) when the debtor cannot cover it.
     */
    async payIou(p: {
        iouId: string; debtorDid: string; creditorDid: string; amountWei: bigint; tick: number;
    }): Promise<void> {
        const conn = await this.pool.getConnection();
        try {
            await conn.beginTransaction();
            const [res] = await conn.query<ResultSetHeader>(
                `UPDATE civic_credit_ledger
                    SET settled_tick = ?, paid_tick = ?, paid_amount_wei = ?
                  WHERE grid_name = ? AND iou_id = ? AND debtor_civic_did = ? AND creditor_civic_did = ?
                    AND amount_wei = ? AND settled_tick IS NULL AND paid_tick IS NULL AND paid_amount_wei IS NULL`,
                [p.tick, p.tick, p.amountWei.toString(), this.gridName, p.iouId, p.debtorDid, p.creditorDid, p.amountWei.toString()],
            );
            if (res.affectedRows !== 1) {
                throw new Error(`iou_not_payable: ${p.iouId} is not an outstanding debt of that amount`);
            }
            await debitAccountOnConn(conn, { gridName: this.gridName, civicDid: p.debtorDid, amountWei: p.amountWei, currentTick: p.tick });
            await creditAccountOnConn(conn, { gridName: this.gridName, civicDid: p.creditorDid, amountWei: p.amountWei, currentTick: p.tick });
            await conn.commit();
        } catch (e) {
            try { await conn.rollback(); } catch { /* the first error is the one to report */ }
            throw e;
        } finally {
            conn.release();
        }
    }

    /**
     * The tick at which this debt was PAID (by `payIou`), or null when it was not — still
     * outstanding, unknown, or ended some other way. Read after a payment whose answer
     * was lost, to learn whether it happened.
     */
    async iouPaidTick(iouId: string): Promise<number | null> {
        const [rows] = await this.pool.query<RowDataPacket[]>(
            `SELECT paid_tick FROM civic_credit_ledger WHERE grid_name = ? AND iou_id = ?`,
            [this.gridName, iouId],
        );
        const tick = rows[0]?.paid_tick;
        return tick === null || tick === undefined ? null : Number(tick);
    }

    /** P-IOURECEIPT-01: immutable direct-payment receipt, scoped in SQL to the debtor.
     * Legacy paid ticks, offsets and procurement settlements have no direct paid amount. */
    async iouPaymentReceipt(iouId: string, debtorDid: string): Promise<{
        iou_id: string; counterparty_civic_did: string; amount_wei: string; paid_tick: number;
    } | null> {
        const [rows] = await this.pool.query<RowDataPacket[]>(
            `SELECT iou_id, creditor_civic_did, paid_amount_wei, paid_tick FROM civic_credit_ledger
              WHERE grid_name = ? AND iou_id = ? AND debtor_civic_did = ?
                AND paid_amount_wei IS NOT NULL AND paid_tick IS NOT NULL`,
            [this.gridName, iouId, debtorDid],
        );
        const row = rows[0];
        if (!row || row.iou_id !== iouId || typeof row.creditor_civic_did !== 'string') return null;
        const amount = row.paid_amount_wei;
        const tick = Number(row.paid_tick);
        if ((typeof amount !== 'string' && typeof amount !== 'bigint' && (typeof amount !== 'number' || !Number.isSafeInteger(amount)))
            || !/^[1-9]\d{0,64}$/.test(String(amount)) || row.paid_tick == null
            || !Number.isSafeInteger(tick) || tick < 0) return null;
        return { iou_id: iouId, counterparty_civic_did: row.creditor_civic_did, amount_wei: String(amount), paid_tick: tick };
    }

    /** Persist an IOU settlement DB-first (stamp settled_tick). */
    async persistIouSettle(iouId: string, settledTick: number): Promise<void> {
        await this.pool.query<ResultSetHeader>(
            `UPDATE civic_credit_ledger SET settled_tick = ? WHERE grid_name = ? AND iou_id = ? AND paid_tick IS NULL`,
            [settledTick, this.gridName, iouId],
        );
    }

    /* ─────────────── Cowork Agreements (v40 / D-60-06 / R-60-08) ───────────────
     * DB-first write-through for the signed dual-DID agreements + board tasks. The
     * in-memory 'settled' status maps to the DB 'completed' enum + a completed_tick
     * stamp (the DB enum has no 'settled' member — settlement is recorded as a tick).
     */

    /**
     * Take a posted task. The row changes only while it is still `posted`, so of two claims
     * that arrive together exactly one wins, and the database, not the order of two
     * requests, says which. Returns false when the task was not there to be taken.
     */
    async persistClaim(agreementId: string, workerDid: string): Promise<boolean> {
        const [res] = await this.pool.query<ResultSetHeader>(
            `UPDATE civic_cowork_agreements
                SET worker_civic_did = ?, status = 'claimed'
              WHERE grid_name = ? AND agreement_id = ? AND status = 'posted'`,
            [workerDid, this.gridName, agreementId],
        );
        return res.affectedRows === 1;
    }

    /**
     * Finish a claimed task, exactly once. One transaction holds both halves: the row goes
     * `claimed` → `completed` (only while it is still claimed), and what settles it is
     * written with it — the money from host to worker, or the debts recorded in its place.
     * Either all of it lands or none of it does, so a stop in between can neither leave paid
     * work that reads as unfinished (and is paid again) nor finished work with nothing owed.
     * Throws `cowork_not_completable` when the row is not a claimed task, and
     * `insufficient_balance` (nothing changed) when the host cannot cover `pay`.
     */
    async settleCowork(p: {
        agreementId: string;
        tick: number;
        pay?: { fromDid: string; toDid: string; amountWei: bigint };
        ious?: readonly IouEntry[];
    }): Promise<void> {
        const conn = await this.pool.getConnection();
        try {
            await conn.beginTransaction();
            const [res] = await conn.query<ResultSetHeader>(
                `UPDATE civic_cowork_agreements
                    SET status = 'completed', completed_tick = ?
                  WHERE grid_name = ? AND agreement_id = ? AND status = 'claimed'`,
                [p.tick, this.gridName, p.agreementId],
            );
            if (res.affectedRows !== 1) {
                throw new Error(`cowork_not_completable: ${p.agreementId} is not a claimed task`);
            }
            if (p.pay) {
                await debitAccountOnConn(conn, { gridName: this.gridName, civicDid: p.pay.fromDid, amountWei: p.pay.amountWei, currentTick: p.tick });
                await creditAccountOnConn(conn, { gridName: this.gridName, civicDid: p.pay.toDid, amountWei: p.pay.amountWei, currentTick: p.tick });
            }
            for (const entry of p.ious ?? []) {
                await conn.query<ResultSetHeader>(IOU_UPSERT_SQL, this.iouParams(entry));
            }
            await conn.commit();
        } catch (e) {
            try { await conn.rollback(); } catch { /* the first error is the one to report */ }
            throw e;
        } finally {
            conn.release();
        }
    }

    /** Persist a cowork agreement DB-first (UPSERT civic_cowork_agreements). */
    async persistCowork(agreement: CoworkAgreement, ticks: { created: number; completed?: number }): Promise<void> {
        const worker = agreement.parties[1] || null;
        const dbStatus = agreement.status === 'settled' ? 'completed' : agreement.status;
        const completedTick = agreement.status === 'settled' || agreement.status === 'completed'
            ? ticks.completed ?? null
            : null;
        await this.pool.query<ResultSetHeader>(
            `INSERT INTO civic_cowork_agreements
                (agreement_id, grid_name, parcel_id, host_civic_did, worker_civic_did,
                 scope_ref, settlement_amount_wei, term_ticks, status, created_tick, completed_tick)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE
                worker_civic_did = VALUES(worker_civic_did),
                status = VALUES(status),
                completed_tick = VALUES(completed_tick)`,
            [
                agreement.agreement_id, this.gridName, agreement.parcel_id, agreement.parties[0], worker,
                agreement.scope_ref, agreement.settlement_amount_wei, agreement.term_ticks,
                dbStatus, ticks.created, completedTick,
            ],
        );
    }
}

/** UPSERT of one ledger entry. On a net or a settle the amount and settled_tick change in place. */
const IOU_UPSERT_SQL = `INSERT INTO civic_credit_ledger
                (iou_id, grid_name, creditor_civic_did, debtor_civic_did,
                 amount_wei, reason_ref, created_tick, settled_tick)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE
                amount_wei = CASE WHEN paid_tick IS NULL THEN VALUES(amount_wei) ELSE amount_wei END,
                settled_tick = CASE WHEN paid_tick IS NULL THEN VALUES(settled_tick) ELSE settled_tick END`;

/** Map a civic_credit_ledger DB row into the in-memory IouEntry shape. */
function rowToIou(row: CreditLedgerRow): IouEntry {
    return {
        iou_id: row.iou_id,
        creditor_civic_did: row.creditor_civic_did,
        debtor_civic_did: row.debtor_civic_did,
        amount_wei: Number(row.amount_wei),
        reason_ref: row.reason_ref,
        created_tick: row.created_tick,
        settled_tick: row.settled_tick,
    };
}

/**
 * Map a civic_cowork_agreements DB row into the in-memory CoworkAgreement shape. The DB
 * 'completed' enum + a completed_tick stamp resolves to the in-memory 'settled' status
 * (settlement is recorded once a session completes); an empty worker reads as '' (unclaimed).
 */
function rowToCowork(row: CoworkAgreementRow): CoworkAgreement {
    const status: CoworkAgreement['status'] =
        row.status === 'completed' && row.completed_tick !== null ? 'settled'
            : row.status === 'cancelled' ? 'completed'  // closed terminal — no in-memory 'cancelled'
                : row.status;
    return {
        agreement_id: row.agreement_id,
        parcel_id: row.parcel_id,
        parties: [row.host_civic_did, row.worker_civic_did ?? ''],
        scope_ref: row.scope_ref,
        settlement_amount_wei: Number(row.settlement_amount_wei),
        term_ticks: row.term_ticks,
        status,
    };
}

/** Map a civic_parcel_roles DB row into the in-memory RoleEdge shape. */
function rowToRoleEdge(row: ParcelRoleRow): RoleEdge {
    return {
        parcel_id: row.parcel_id,
        holder_civic_did: row.holder_civic_did,
        role: row.role,
        granted_by_civic_did: row.granted_by_civic_did,
        granted_tick: row.granted_tick,
        trust_score: Number(row.trust_score),
        ...(row.revoked_tick !== null && row.revoked_tick !== undefined
            ? { revoked_tick: row.revoked_tick }
            : {}),
    };
}

/**
 * The structure columns of a parcel going back to the Polis (reclaim, gift). Land the owner
 * built on is razed to empty land, as before. A crew-built room (D-V3-46) is not the owner's to
 * lose: it returns as the crew built it (founding structure, no interior, no place name), so the
 * next owner cannot put a second building on it (P-CREWBUILT-02). Memory does the same in
 * ParcelRegistry.reclaimToTreasury.
 */
function returnedStructureSql(parcelId: string): { sql: string; params: unknown[] } {
    const f = foundingStructureOf(parcelId);
    if (f === null) {
        return { sql: 'structure_name = NULL, structure_type = NULL, built_at_tick = NULL', params: [] };
    }
    return {
        sql: 'structure_name = ?, structure_type = ?, visibility = ?, built_at_tick = ?, named_address = NULL',
        params: [f.name, f.type, f.visibility, f.builtAtTick],
    };
}

/**
 * Materialize the Genesis Core seed plan into concrete Parcel rows (pure — no I/O).
 * Civic rings (not in PURCHASABLE_RINGS) get price 0; purchasable rings get gravityPrice(ring).
 * A band's `prebuiltStructure` is seeded on every Grid; its `crewBuilt` structure only on the
 * crew-built Grid (D-V3-46). Parcels are numbered and spread evenly around the ring per ZONE
 * (a zone may span several bands), so splitting a zone into bands changes no id or sector.
 * `plan` is the founding plan; the parameter exists so the P-CREWBUILT-04 tests can compare plans.
 */
export function buildGenesisCoreParcels(
    gridName: string,
    plan: readonly SeedPlanEntry[] = GENESIS_CORE_SEED_PLAN,
): Parcel[] {
    const out: Parcel[] = [];
    const zoneTotal = new Map<string, number>();
    for (const e of plan) zoneTotal.set(e.zoneId, (zoneTotal.get(e.zoneId) ?? 0) + e.count);
    const zoneNext = new Map<string, number>();
    for (const entry of plan) {
        const purchasable = PURCHASABLE_RINGS.includes(entry.ring);
        const priceWei = purchasable ? gravityPrice(entry.ring) : 0;
        const total = zoneTotal.get(entry.zoneId)!;
        const pre = entry.prebuiltStructure ?? (gridName === CREW_BUILT_GRID ? entry.crewBuilt : undefined);
        for (let k = 0; k < entry.count; k++) {
            const i = zoneNext.get(entry.zoneId) ?? 0;
            zoneNext.set(entry.zoneId, i + 1);
            const seq = String(i + 1).padStart(4, '0');
            const id = `${gridName}:${entry.zoneId}:${seq}`;
            const sector = total > 0 ? (360 * i) / total : 0;
            out.push({
                id,
                gridId: gridName,
                zoneId: entry.zoneId,
                ring: entry.ring,
                sector,
                level: 0,
                ownerDid: null,
                priceWei,
                structure: pre
                    ? {
                        name: foundingStructureName(entry.zoneId, pre.type, seq),
                        type: pre.type,
                        visibility: pre.visibility,
                        builtAtTick: 0,
                        namedAddress: null,
                    }
                    : null,
                entryPolicy: { policy: 'open', allowlist: [] },
                acquiredAtTick: null,
                condition: 'maintained',
                missedPeriods: 0,
            });
        }
    }
    return out;
}

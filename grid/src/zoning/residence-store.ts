/**
 * Phase 57 Grid Zoning (Plan 2) — residential slot assignment. A new Civic-DID is given a
 * residence in the Residential zone (deterministic id) and zoning.residence_assigned fires.
 * Phase 54 calls this on issuance; idempotent per (grid, civic_did).
 */
import { createHash } from 'node:crypto';
import type { Pool, RowDataPacket } from 'mysql2/promise';
import type { AuditChain } from '../audit/chain.js';
import { appendZoningResidenceAssigned } from '../audit/append-zoning-residence-assigned.js';

const sha256Hex = (s: string): string => createHash('sha256').update(s).digest('hex');

/** One residence_assignments row of a Grid, as read (`civic_did` is the key the residence was given). */
export interface HousedRow { readonly civic_did: unknown }
/** One civic_did_registry row of the same Grid, as read. */
export interface CivicStatusRow { readonly civic_did: unknown; readonly existence_did: unknown; readonly status: unknown }

export const RESIDENTS_SQL = {
    housed: 'SELECT civic_did FROM residence_assignments WHERE grid_name = ?',
    civic: 'SELECT civic_did, existence_did, status FROM civic_did_registry WHERE grid_name = ?',
} as const;

/**
 * P-IMMINFO-02 — residents housed: the number of distinct Civic-DIDs of this Grid whose status is
 * exactly 'active' (anything else — 'revoked', null, a surprise — is not active: fail-closed) and
 * that hold a residence assignment here. A residence is keyed by the Civic-DID (the zoning route)
 * or by the Nous's existence-DID (the Phase 54 Nous registration path), so an assignment matches
 * a Civic-DID row by either; a Civic-DID with two assignment rows counts once. Frozen is not
 * revoked: a frozen, still-active Civic-DID that holds a residence counts.
 * Both inputs must already be this Grid's rows (the SQL filters on grid_name).
 */
export function residentsHoused(housed: readonly HousedRow[], civic: readonly CivicStatusRow[]): number {
    const keys = new Set<string>();
    for (const h of housed) if (typeof h.civic_did === 'string') keys.add(h.civic_did);
    const counted = new Set<string>();
    for (const c of civic) {
        if (c.status !== 'active' || typeof c.civic_did !== 'string') continue;
        if (keys.has(c.civic_did) || (typeof c.existence_did === 'string' && keys.has(c.existence_did))) counted.add(c.civic_did);
    }
    return counted.size;
}

export class ResidenceStore {
    constructor(private readonly pool: Pool, private readonly audit: AuditChain) {}

    /** Assign (or re-confirm) a residential slot for a Civic-DID. Returns the residence id. */
    async assignResidence(p: { gridName: string; civicDid: string; tick: number }): Promise<{ residenceId: string }> {
        const residenceId = `res-${sha256Hex(p.civicDid).slice(0, 12)}`;
        await this.pool.query(
            `INSERT INTO residence_assignments (grid_name, civic_did, residence_id, assigned_tick) VALUES (?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE residence_id = VALUES(residence_id)`,
            [p.gridName, p.civicDid, residenceId, p.tick],
        );
        appendZoningResidenceAssigned(this.audit, { civic_did_hash: sha256Hex(p.civicDid), residence_id: residenceId, tick: p.tick });
        return { residenceId };
    }

    /** P-IMMINFO-02: how many of this Grid's active Civic-DIDs hold a residence. A count only; a read error throws.
     *  Two reads (not one transaction): a residence assigned between them shows on the next read. */
    async countResidentsHoused(gridName: string): Promise<number> {
        const [housed] = await this.pool.query<(HousedRow & RowDataPacket)[]>(RESIDENTS_SQL.housed, [gridName]);
        const [civic] = await this.pool.query<(CivicStatusRow & RowDataPacket)[]>(RESIDENTS_SQL.civic, [gridName]);
        if (!Array.isArray(housed) || !Array.isArray(civic)) throw new Error('bad residence read');
        return residentsHoused(housed, civic);
    }
}

/**
 * Phase 38 WIRE-02 — Brain bearer-token persistence layer.
 *
 * Persists to brain_tokens (migration v25).
 * One row per (grid_name, brain_did).  The primary key is the pair; Brain DIDs
 * are scoped to the Grid they registered with.
 *
 * Key invariants:
 *  - insert() uses INSERT IGNORE — re-registration of the same brain_did with
 *    the same (or different) key is a silent no-op.  Use upsert() for key rotation.
 *  - upsert() uses ON DUPLICATE KEY UPDATE to overwrite public_key_jwk + timestamps
 *    and reset revoked=0 + revoked_at_tick=NULL.  This is the key-rotation path:
 *    Brain registers a fresh Ed25519 key → Grid accepts and clears any prior revocation.
 *  - revoke() only updates rows where revoked=0 (idempotent; second call returns false).
 */

import type { Pool, RowDataPacket, ResultSetHeader } from 'mysql2/promise';

export interface BrainTokenRecord {
    brainDid: string;
    publicKeyJwk: Record<string, unknown>;  // {kty, crv, x, alg}
    issuedAt: number;                        // unix seconds
    expiresAt: number;                       // unix seconds
    revoked: boolean;
    operatorDid: string | null;             // Phase 39 TENANT-01 — null until claimed via /operator/me/brains
    /** D-PQC-06: the Brain's ML-DSA-44 bearer-token key {kty: AKP, alg, pub}; null/absent until bound. */
    pqPublicKeyJwk?: Record<string, unknown> | null;
    /**
     * D-PQC-08: the thumbprint of the one key a tier-5 administrator allowed to replace the bound
     * one; null/absent: none. D-SEC-13: on a row with no ML-DSA key yet, the one key that may bind
     * (the first key was allowed with a key code), and no Ed25519 token opens until it does.
     */
    pqRebindKid?: string | null;
    /** D-PQC-09: the Brain's ML-KEM-768 key {kty: AKP, alg, pub}; null/absent until bound. */
    kemPublicKeyJwk?: Record<string, unknown> | null;
}

/** D-SEC-13: the first Brain key a tier-5 administrator allowed for a Nous whose Civic-DID names none. */
export interface FirstKeyAllowance {
    /** The Ed25519 public key (JWK `x`). */
    readonly x: string;
    /** The ML-DSA-44 thumbprint the Brain must bind next; null for a key code without one. */
    readonly pqKid: string | null;
}

interface BrainTokenRow extends RowDataPacket {
    brain_did: string;
    public_key_jwk: string | Record<string, unknown>;
    issued_at: number;
    expires_at: number;
    revoked: number;  // TINYINT(1) — mysql2 returns as number
    operator_did: string | null;
    pq_public_key_jwk?: string | Record<string, unknown> | null;
    pq_rebind_kid?: string | null;
    kem_public_key_jwk?: string | Record<string, unknown> | null;
}

function rowToRecord(row: BrainTokenRow): BrainTokenRecord {
    const publicKeyJwk =
        typeof row.public_key_jwk === 'string'
            ? (JSON.parse(row.public_key_jwk) as Record<string, unknown>)
            : row.public_key_jwk;
    return {
        brainDid: row.brain_did,
        publicKeyJwk,
        issuedAt: row.issued_at,
        expiresAt: row.expires_at,
        revoked: row.revoked === 1,
        operatorDid: row.operator_did ?? null,
        pqPublicKeyJwk: typeof row.pq_public_key_jwk === 'string'
            ? (JSON.parse(row.pq_public_key_jwk) as Record<string, unknown>)
            : (row.pq_public_key_jwk ?? null),
        pqRebindKid: row.pq_rebind_kid ?? null,
        kemPublicKeyJwk: typeof row.kem_public_key_jwk === 'string'
            ? (JSON.parse(row.kem_public_key_jwk) as Record<string, unknown>)
            : (row.kem_public_key_jwk ?? null),
    };
}

export const BRAIN_REGISTRATION_RENEWAL_WINDOW = 30 * 86_400;

export function brainRegistrationEnd(nowSeconds: number): number {
    const end = new Date(nowSeconds * 1000);
    const day = end.getUTCDate();
    end.setUTCDate(1);
    end.setUTCMonth(end.getUTCMonth() + 6);
    const lastDay = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)).getUTCDate();
    end.setUTCDate(Math.min(day, lastDay));
    return end.getTime() / 1000;
}

export function brainRegistrationDue(nowSeconds: number, expiresAt: number): boolean {
    return Number.isSafeInteger(expiresAt) && nowSeconds < expiresAt
        && expiresAt - nowSeconds <= BRAIN_REGISTRATION_RENEWAL_WINDOW;
}

export interface BrainRenewalProof {
    readonly brainDid: string;
    readonly civicDid: string;
    readonly bearerExpiresAt: number;
    readonly registration: BrainTokenRecord;
}

export class BrainTokenStore {
    private readonly gridName: string;
    private readonly pool: Pool;

    constructor(opts: { gridName: string; pool: Pool }) {
        this.gridName = opts.gridName;
        this.pool = opts.pool;
    }

    // Compare the verified key binding and registration revision in the same statement that extends it.
    async renewRegistration(proof: BrainRenewalProof): Promise<boolean> {
        const { brainDid, civicDid, bearerExpiresAt, registration } = proof;
        const now = Math.floor(Date.now() / 1000);
        if (!Number.isSafeInteger(bearerExpiresAt) || bearerExpiresAt <= now
            || registration.revoked || registration.pqRebindKid != null
            || !brainRegistrationDue(now, registration.expiresAt)) return false;
        const pq = registration.pqPublicKeyJwk ? JSON.stringify(registration.pqPublicKeyJwk) : null;
        const [res] = await this.pool.query<ResultSetHeader>(
            `UPDATE brain_tokens SET expires_at = ?
             WHERE grid_name = ? AND brain_did = ? AND revoked = 0 AND pq_rebind_kid IS NULL
               AND issued_at = ? AND expires_at = ? AND expires_at > UNIX_TIMESTAMP() AND ? > UNIX_TIMESTAMP()
               AND JSON_EXTRACT(public_key_jwk, '$') = JSON_EXTRACT(?, '$')
               AND ((pq_public_key_jwk IS NULL AND ? IS NULL) OR JSON_EXTRACT(pq_public_key_jwk, '$') = JSON_EXTRACT(?, '$'))
               AND EXISTS (
                   SELECT 1 FROM civic_did_registry c
                   WHERE c.grid_name = brain_tokens.grid_name AND c.existence_did = brain_tokens.brain_did
                     AND c.civic_did = ? AND c.status = 'active' AND c.frozen = 0
               )`,
            [brainRegistrationEnd(now), this.gridName, brainDid, registration.issuedAt, registration.expiresAt,
                bearerExpiresAt, JSON.stringify(registration.publicKeyJwk), pq, pq, civicDid],
        );
        return res.affectedRows === 1;
    }

    /**
     * INSERT IGNORE — re-registration of an already-known brain_did is a silent no-op.
     * Use upsert() to update the public key or clear a revocation.
     */
    async insert(rec: BrainTokenRecord): Promise<void> {
        await this.pool.query(
            `INSERT IGNORE INTO brain_tokens
                (grid_name, brain_did, public_key_jwk, pq_public_key_jwk, issued_at, expires_at, revoked)
             VALUES (?, ?, ?, ?, ?, ?, 0)`,
            [
                this.gridName,
                rec.brainDid,
                JSON.stringify(rec.publicKeyJwk),
                // D-PQC-07: a Brain whose Civic-DID was issued on the hybrid oath starts with its
                // ML-DSA-44 token key bound — it never signs a bearer token with Ed25519.
                rec.pqPublicKeyJwk ? JSON.stringify(rec.pqPublicKeyJwk) : null,
                rec.issuedAt,
                rec.expiresAt,
            ],
        );
    }

    /**
     * INSERT … ON DUPLICATE KEY UPDATE — key-rotation path.
     *
     * Re-registering a new public key after rotation clears any prior revocation
     * (revoked=0, revoked_at_tick=NULL).  This is intentional: if a Brain was
     * revoked but the operator rotates the key legitimately (e.g., after a
     * security incident is resolved), the new key registration re-admits the Brain.
     * The operator must ensure this matches their intent before re-registering.
     */
    async upsert(rec: BrainTokenRecord): Promise<void> {
        await this.pool.query(
            `INSERT INTO brain_tokens
                (grid_name, brain_did, public_key_jwk, issued_at, expires_at, revoked)
             VALUES (?, ?, ?, ?, ?, 0)
             ON DUPLICATE KEY UPDATE
                public_key_jwk   = VALUES(public_key_jwk),
                issued_at        = VALUES(issued_at),
                expires_at       = VALUES(expires_at),
                revoked          = 0,
                revoked_at_tick  = NULL`,
            [
                this.gridName,
                rec.brainDid,
                JSON.stringify(rec.publicKeyJwk),
                rec.issuedAt,
                rec.expiresAt,
            ],
        );
    }

    async getByDid(brainDid: string): Promise<BrainTokenRecord | null> {
        const [rows] = await this.pool.query<BrainTokenRow[]>(
            `SELECT brain_did, public_key_jwk, pq_public_key_jwk, pq_rebind_kid, kem_public_key_jwk, issued_at, expires_at, revoked, operator_did
             FROM brain_tokens
             WHERE grid_name = ? AND brain_did = ?
             LIMIT 1`,
            [this.gridName, brainDid],
        );
        return rows[0] ? rowToRecord(rows[0]) : null;
    }

    /**
     * D-PQC-06 (P-BRAINPQ-02): bind the Brain's ML-DSA-44 bearer-token key. Writes only when the
     * row exists, is not revoked and has no such key yet, or (D-PQC-08, P-PQREBIND-02) a tier-5
     * administrator allowed exactly this key (`kid`, its thumbprint) to replace the bound one; the
     * allowance is used up. D-SEC-13 (P-FIRSTKEY-03): a row with no key yet whose first key was
     * allowed with a thumbprint takes only that key. Returns true when this call bound it.
     */
    async bindPqKey(brainDid: string, pqPublicKeyJwk: Record<string, unknown>, kid: string): Promise<boolean> {
        const [res] = await this.pool.query<ResultSetHeader>(
            `UPDATE brain_tokens SET pq_public_key_jwk = ?, pq_rebind_kid = NULL
             WHERE grid_name = ? AND brain_did = ? AND revoked = 0
               AND (pq_rebind_kid = ? OR (pq_public_key_jwk IS NULL AND pq_rebind_kid IS NULL))`,
            [JSON.stringify(pqPublicKeyJwk), this.gridName, brainDid, kid],
        );
        return res.affectedRows === 1;
    }

    /**
     * D-PQC-09 (P-KEMPQ-03): bind the Brain's ML-KEM-768 key. Writes only when the row exists, is not
     * revoked and has no KEM key yet — once bound it never changes. Returns true when this call bound it.
     */
    async bindKemKey(brainDid: string, kemPublicKeyJwk: Record<string, unknown>): Promise<boolean> {
        const [res] = await this.pool.query<ResultSetHeader>(
            `UPDATE brain_tokens SET kem_public_key_jwk = ?
             WHERE grid_name = ? AND brain_did = ? AND revoked = 0 AND kem_public_key_jwk IS NULL`,
            [JSON.stringify(kemPublicKeyJwk), this.gridName, brainDid],
        );
        return res.affectedRows === 1;
    }

    /**
     * D-SEC-13 (P-FIRSTKEY-01): allow `allowance` as the first key of a Nous that has no Brain token
     * yet. A newer allowance replaces an unused older one. The route checks that no row exists; an
     * allowance left after a row appears is never read again.
     */
    async allowFirstKey(brainDid: string, allowance: FirstKeyAllowance): Promise<void> {
        await this.pool.query(
            `INSERT INTO brain_first_key_allowances (grid_name, brain_did, key_x, pq_kid) VALUES (?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE key_x = VALUES(key_x), pq_kid = VALUES(pq_kid)`,
            [this.gridName, brainDid, allowance.x, allowance.pqKid],
        );
    }

    /** D-SEC-13: the first key allowed for this Nous, or null. */
    async getFirstKeyAllowance(brainDid: string): Promise<FirstKeyAllowance | null> {
        const [rows] = await this.pool.query<Array<{ key_x: string; pq_kid: string | null } & RowDataPacket>>(
            `SELECT key_x, pq_kid FROM brain_first_key_allowances WHERE grid_name = ? AND brain_did = ? LIMIT 1`,
            [this.gridName, brainDid],
        );
        return rows[0] ? { x: rows[0].key_x, pqKid: rows[0].pq_kid ?? null } : null;
    }

    /**
     * D-SEC-13 (P-FIRSTKEY-02): the first registration of a Nous whose Civic-DID names no Brain
     * key. One statement inserts the row only if the allowance names this very key (`x`), and pins
     * the allowance's ML-DSA thumbprint (P-FIRSTKEY-03); then the allowance is used up. Returns
     * true when this call inserted the row (false: no such allowance, or a row already exists).
     */
    async insertFirstKey(rec: BrainTokenRecord, x: string): Promise<boolean> {
        const [res] = await this.pool.query<ResultSetHeader>(
            `INSERT IGNORE INTO brain_tokens
                (grid_name, brain_did, public_key_jwk, pq_public_key_jwk, pq_rebind_kid, issued_at, expires_at, revoked)
             SELECT a.grid_name, a.brain_did, ?, NULL, a.pq_kid, ?, ?, 0
             FROM brain_first_key_allowances a
             WHERE a.grid_name = ? AND a.brain_did = ? AND a.key_x = ?`,
            [JSON.stringify(rec.publicKeyJwk), rec.issuedAt, rec.expiresAt, this.gridName, rec.brainDid, x],
        );
        if (res.affectedRows !== 1) return false;
        await this.pool.query(
            `DELETE FROM brain_first_key_allowances WHERE grid_name = ? AND brain_did = ? AND key_x = ?`,
            [this.gridName, rec.brainDid, x],
        );
        return true;
    }

    /**
     * D-PQC-08 (P-PQREBIND-01): allow the ML-DSA-44 key with thumbprint `kid` to replace the bound
     * key of a live Brain, once. Writes only when the row is live and has a key bound. Returns true
     * when this call wrote the allowance (a newer allowance replaces an unused older one).
     */
    async allowPqRebind(brainDid: string, kid: string): Promise<boolean> {
        const [res] = await this.pool.query<ResultSetHeader>(
            `UPDATE brain_tokens SET pq_rebind_kid = ?
             WHERE grid_name = ? AND brain_did = ? AND revoked = 0 AND pq_public_key_jwk IS NOT NULL`,
            [kid, this.gridName, brainDid],
        );
        return res.affectedRows === 1;
    }

    /**
     * Mark a Brain token revoked.  Returns true if a row was updated (i.e. the
     * brain_did was known and not already revoked), false otherwise.
     */
    async revoke(brainDid: string, atTick: number): Promise<boolean> {
        const [result] = await this.pool.query<ResultSetHeader>(
            `UPDATE brain_tokens
             SET revoked = 1, revoked_at_tick = ?
             WHERE grid_name = ? AND brain_did = ? AND revoked = 0`,
            [atTick, this.gridName, brainDid],
        );
        return result.affectedRows === 1;
    }

    /**
     * Returns true if the brain_did row exists AND revoked=1.
     * Returns false if the row does not exist (unknown Brain DID) — the caller
     * decides whether an unknown DID should be treated as rejected or not-yet-registered.
     */
    async isRevoked(brainDid: string): Promise<boolean> {
        const [rows] = await this.pool.query<BrainTokenRow[]>(
            `SELECT revoked FROM brain_tokens WHERE grid_name = ? AND brain_did = ? LIMIT 1`,
            [this.gridName, brainDid],
        );
        if (!rows[0]) return false;
        return rows[0].revoked === 1;
    }

    /**
     * Phase 39 TENANT-01 — Claim ownership of a Brain token.
     *
     * Atomic UPDATE WHERE operator_did IS NULL — first claimer wins (T-39-02-01).
     * Returns true if the claim succeeded, false if the Brain is already owned or unknown.
     */
    async setOwner(brainDid: string, operatorDid: string): Promise<boolean> {
        const [result] = await this.pool.query<ResultSetHeader>(
            `UPDATE brain_tokens SET operator_did = ?
             WHERE grid_name = ? AND brain_did = ? AND operator_did IS NULL`,
            [operatorDid, this.gridName, brainDid],
        );
        return result.affectedRows === 1;
    }

    /**
     * Phase 39 TENANT-01 — List active (non-revoked) tokens owned by an operator.
     */
    async findByOperator(operatorDid: string): Promise<BrainTokenRecord[]> {
        const [rows] = await this.pool.query<BrainTokenRow[]>(
            `SELECT brain_did, public_key_jwk, pq_public_key_jwk, pq_rebind_kid, issued_at, expires_at, revoked, operator_did
             FROM brain_tokens
             WHERE grid_name = ? AND operator_did = ? AND revoked = 0`,
            [this.gridName, operatorDid],
        );
        return rows.map(rowToRecord);
    }

    /**
     * Phase 39 TENANT-01 / D-39-06 — Count active non-expired tokens for an operator.
     * Used for quota enforcement at claim time.
     */
    async countActiveByOperator(operatorDid: string): Promise<number> {
        const [rows] = await this.pool.query<Array<{ cnt: number } & RowDataPacket>>(
            `SELECT COUNT(*) AS cnt FROM brain_tokens
             WHERE grid_name = ? AND operator_did = ? AND revoked = 0
               AND expires_at > UNIX_TIMESTAMP()`,
            [this.gridName, operatorDid],
        );
        return rows[0]?.cnt ?? 0;
    }
}

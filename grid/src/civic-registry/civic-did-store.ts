/**
 * Phase 37 / REG-01..04 — MySQL-backed Civic-DID persistence layer.
 *
 * Persists to civic_did_registry (migration v23).
 * All SQL uses parameterised queries (? placeholders, no string concatenation).
 * T-37-03: parameterised queries mitigate SQL injection.
 * T-37-04: markRevoked only updates status='active' rows (idempotency guard).
 */

import type { Pool, RowDataPacket, ResultSetHeader } from 'mysql2/promise';
import type { CivicDidRecord, CivicDidStatus } from './types.js';
import type { CredentialRow, ReissueRegistry } from './reissue.js';

interface CivicDidRow extends RowDataPacket {
    grid_name: string;
    civic_did: string;
    existence_did: string;
    credential_json: string | object;
    status: CivicDidStatus;
    issued_at_tick: number;
    issued_lifetime_tick?: number | null;
    revoked_at_tick: number | null;
    court_conviction_ref: string | null;
    presence_status?: 'awake' | 'away' | 'absent' | 'presumed_departed';
    last_seen_at?: Date | null;
    last_seen_tick?: number | null;
    away_grace_expires_at?: Date | null;
    frozen?: 0 | 1;
    // Phase 42 P2P-01..05 — existence public key JWK for SDP encryption (migration v32)
    existence_public_key_jwk?: string | object | null;
    // D-PQC-07 — the ML-DSA-44 key issued with (migration v97)
    existence_pq_public_key_jwk?: string | object | null;
}

function rowToRecord(row: CivicDidRow): CivicDidRecord {
    const credentialJson = typeof row.credential_json === 'string'
        ? JSON.parse(row.credential_json)
        : row.credential_json;
    // Phase 42 — parse JSON column back to object (MySQL may return string or object)
    const existencePublicKeyJwk = row.existence_public_key_jwk
        ? (typeof row.existence_public_key_jwk === 'string'
            ? JSON.parse(row.existence_public_key_jwk)
            : row.existence_public_key_jwk)
        : null;
    const pq = row.existence_pq_public_key_jwk;
    const existencePqPublicKeyJwk = pq
        ? (typeof pq === 'string' ? JSON.parse(pq) : pq) as Record<string, unknown>
        : null;
    return {
        gridName: row.grid_name,
        civicDid: row.civic_did,
        existenceDid: row.existence_did,
        credentialJson,
        status: row.status,
        issuedAtTick: row.issued_at_tick,
        ...(row.issued_lifetime_tick == null ? {} : { issuedLifetimeTick: Number(row.issued_lifetime_tick) }),
        revokedAtTick: row.revoked_at_tick ?? undefined,
        courtConvictionRef: row.court_conviction_ref ?? undefined,
        presenceStatus: row.presence_status,
        lastSeenAt: row.last_seen_at ?? null,
        lastSeenTick: row.last_seen_tick ?? null,
        awayGraceExpiresAt: row.away_grace_expires_at ?? null,
        frozen: row.frozen === 1,
        existencePublicKeyJwk,
        existencePqPublicKeyJwk,
    };
}

export class CivicDidStore implements ReissueRegistry {
    constructor(private readonly pool: Pool) {}

    async insert(record: CivicDidRecord): Promise<void> {
        const tracked = record.issuedLifetimeTick !== undefined;
        await this.pool.query(
            `INSERT INTO civic_did_registry
                (grid_name, civic_did, existence_did, credential_json, status, issued_at_tick,
                 existence_public_key_jwk, existence_pq_public_key_jwk${tracked ? ', issued_lifetime_tick' : ''})
             VALUES (?, ?, ?, ?, 'active', ?, ?, ?${tracked ? ', ?' : ''})`,
            [
                record.gridName,
                record.civicDid,
                record.existenceDid,
                JSON.stringify(record.credentialJson),
                record.issuedAtTick,
                record.existencePublicKeyJwk ? JSON.stringify(record.existencePublicKeyJwk) : null,
                record.existencePqPublicKeyJwk ? JSON.stringify(record.existencePqPublicKeyJwk) : null,
                ...(tracked ? [record.issuedLifetimeTick] : []),
            ],
        );
    }

    /**
     * Phase 42 P2P-01..05 — fetch the Brain's Ed25519 public key JWK for SDP encryption (D-42-05).
     * Returns null for pre-Phase-42 registrations (NULL = P2P unavailable for that DID).
     */
    async getPublicKey(gridName: string, civicDid: string): Promise<object | null> {
        const [rows] = await this.pool.query<({ existence_public_key_jwk: string | object | null } & RowDataPacket)[]>(
            `SELECT existence_public_key_jwk FROM civic_did_registry
             WHERE grid_name = ? AND civic_did = ? LIMIT 1`,
            [gridName, civicDid],
        );
        const r = rows[0];
        if (!r || !r.existence_public_key_jwk) return null;
        // MySQL JSON column returns parsed object already; guard string form too
        const v = r.existence_public_key_jwk;
        return typeof v === 'string' ? JSON.parse(v) : v;
    }

    async get(gridName: string, civicDid: string): Promise<CivicDidRecord | null> {
        const [rows] = await this.pool.query<CivicDidRow[]>(
            `SELECT * FROM civic_did_registry WHERE grid_name = ? AND civic_did = ?`,
            [gridName, civicDid],
        );
        return rows[0] ? rowToRecord(rows[0]) : null;
    }

    async getByExistenceDid(gridName: string, existenceDid: string): Promise<CivicDidRecord | null> {
        const [rows] = await this.pool.query<CivicDidRow[]>(
            `SELECT * FROM civic_did_registry WHERE grid_name = ? AND existence_did = ?`,
            [gridName, existenceDid],
        );
        return rows[0] ? rowToRecord(rows[0]) : null;
    }

    /** D-V3-48: the raw citizenship columns for one DID in one Grid, unconverted, so Area A's
     *  fail-closed `isInForce` sees the real `frozen` value (rowToRecord treats non-1 as unfrozen). */
    async getCitizenshipRow(gridName: string, existenceDid: string): Promise<{ grid_name: unknown; status: unknown; frozen: unknown } | null> {
        const [rows] = await this.pool.query<RowDataPacket[]>(
            `SELECT grid_name, status, frozen FROM civic_did_registry WHERE grid_name = ? AND existence_did = ?`,
            [gridName, existenceDid],
        );
        const r = rows[0];
        return r ? { grid_name: r['grid_name'], status: r['status'], frozen: r['frozen'] } : null;
    }

    /** Humans holding an active Civic-DID in this Grid — its human members (D-V3-41). */
    async countActiveHumans(gridName: string): Promise<number> {
        const [rows] = await this.pool.query<RowDataPacket[]>(
            `SELECT COUNT(*) AS n FROM civic_did_registry
             WHERE grid_name = ? AND status = 'active' AND existence_did LIKE 'did:noesis:human:%'`,
            [gridName],
        );
        return Number(rows[0]?.['n'] ?? 0);
    }

    async markRevoked(
        gridName: string,
        civicDid: string,
        revokedAtTick: number,
        courtConvictionRef: string,
    ): Promise<boolean> {
        const [result] = await this.pool.query<ResultSetHeader>(
            `UPDATE civic_did_registry
             SET status='revoked', revoked_at_tick = ?, court_conviction_ref = ?
             WHERE grid_name = ? AND civic_did = ? AND status = 'active'`,
            [revokedAtTick, courtConvictionRef, gridName, civicDid],
        );
        return result.affectedRows === 1;
    }

    /** D-PQC-11: every credential whose proof is not a proof set (issued before D-PQC-03), in
     *  force (active, not frozen) or not; civic-registry/reissue.ts decides from these. */
    async singleProofRows(gridName: string): Promise<CredentialRow[]> {
        const [rows] = await this.pool.query<RowDataPacket[]>(
            `SELECT civic_did, status, frozen, credential_json FROM civic_did_registry
             WHERE grid_name = ? AND IFNULL(JSON_TYPE(JSON_EXTRACT(credential_json, '$.proof')), '') <> 'ARRAY'`,
            [gridName],
        );
        return rows.map((r) => ({
            did: r['civic_did'] as string,
            inForce: r['status'] === 'active' && Number(r['frozen'] ?? 1) === 0,
            credential: (typeof r['credential_json'] === 'string' ? JSON.parse(r['credential_json']) : r['credential_json']) as Record<string, unknown>,
        }));
    }

    /** D-PQC-11 re-issue: sets `$.proof` and nothing else, only while the Civic-DID is in force
     *  (active, not frozen) and its credential is still exactly `credential`. A revoked or frozen
     *  one is never written, so it stays as it was. */
    async replaceProof(gridName: string, civicDid: string, credential: Record<string, unknown>, proof: unknown): Promise<boolean> {
        const [result] = await this.pool.query<ResultSetHeader>(
            `UPDATE civic_did_registry
             SET credential_json = JSON_SET(credential_json, '$.proof', CAST(? AS JSON))
             WHERE grid_name = ? AND civic_did = ? AND status = 'active' AND frozen = 0
               AND credential_json = CAST(? AS JSON)`,
            [JSON.stringify(proof), gridName, civicDid, JSON.stringify(credential)],
        );
        return result.affectedRows === 1;
    }

    /**
     * Phase 41 / SLEEP-05 — set frozen=1 on presumed_departed escalation.
     * T-41-04 mitigation: requireCivicDid preHandler checks frozen on every write route.
     */
    async markFrozen(gridName: string, civicDid: string, frozenAtTick: number): Promise<boolean> {
        const [result] = await this.pool.query<ResultSetHeader>(
            `UPDATE civic_did_registry
             SET frozen = 1, configured_police_freeze_owned = 0, presence_status = 'presumed_departed', last_seen_tick = ?
             WHERE grid_name = ? AND civic_did = ?`,
            [frozenAtTick, gridName, civicDid],
        );
        return result.affectedRows === 1;
    }

    /** Phase 47 (POL-04 / appeals) — reverse a freeze when a Government appeal is upheld
     *  (overturns the sanction). Restores the Civic-DID to active.
     *  It does not check for another standing freeze: the court no longer calls it — an
     *  overturned freeze is lifted in CourtStore.decide()'s transaction (P-COURT-12). */
    async markUnfrozen(gridName: string, civicDid: string): Promise<boolean> {
        const [result] = await this.pool.query<ResultSetHeader>(
            `UPDATE civic_did_registry SET frozen = 0, presence_status = 'awake'
             WHERE grid_name = ? AND civic_did = ?`,
            [gridName, civicDid],
        );
        return result.affectedRows === 1;
    }
}

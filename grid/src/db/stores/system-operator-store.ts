/**
 * D-SITE-02: the system users a super user added on system.noesiis.com (table system_operators,
 * migration v101). One row per (grid_name, did); operator_id is unique per Grid. The super users
 * themselves live only in GRID_OPERATOR_DIDS and are never stored here.
 */
import type { Pool, RowDataPacket } from 'mysql2/promise';
import type { SystemOperatorRow } from '../../api/preHandlers/operatorAuth.js';

export interface SystemOperatorStore {
    list(gridName: string): Promise<SystemOperatorRow[]>;
    add(gridName: string, row: SystemOperatorRow): Promise<void>;
    /** True when a row was deleted. */
    removeByOperatorId(gridName: string, operatorId: string): Promise<boolean>;
}

interface Row extends RowDataPacket {
    did: string;
    operator_id: string;
    tier: number;
    email: string | null;
    added_by_operator_id: string;
    added_at_ms: number | string;
}

export function createMysqlSystemOperatorStore(pool: Pool): SystemOperatorStore {
    return {
        async list(gridName) {
            const [rows] = await pool.query<Row[]>(
                `SELECT did, operator_id, tier, email, added_by_operator_id, added_at_ms
                 FROM system_operators WHERE grid_name = ? ORDER BY added_at_ms, operator_id`,
                [gridName],
            );
            return rows.map((r) => ({
                did: r.did,
                operatorId: r.operator_id,
                tier: Number(r.tier),
                email: r.email ?? null,
                addedByOperatorId: r.added_by_operator_id,
                addedAtMs: Number(r.added_at_ms),
            }));
        },
        async add(gridName, row) {
            await pool.query(
                `INSERT INTO system_operators
                    (grid_name, did, operator_id, tier, email, added_by_operator_id, added_at_ms)
                 VALUES (?, ?, ?, ?, ?, ?, ?)`,
                [gridName, row.did, row.operatorId, row.tier, row.email, row.addedByOperatorId, row.addedAtMs],
            );
        },
        async removeByOperatorId(gridName, operatorId) {
            const [res] = await pool.query(
                `DELETE FROM system_operators WHERE grid_name = ? AND operator_id = ?`,
                [gridName, operatorId],
            );
            return (res as { affectedRows?: number }).affectedRows === 1;
        },
    };
}

/** For tests and a Grid without a database: the same contract, held in memory. */
export function createInMemorySystemOperatorStore(): SystemOperatorStore & { readonly rows: Map<string, SystemOperatorRow[]> } {
    const rows = new Map<string, SystemOperatorRow[]>();
    const of = (g: string): SystemOperatorRow[] => rows.get(g) ?? [];
    return {
        rows,
        async list(gridName) {
            return [...of(gridName)].sort((a, b) => a.addedAtMs - b.addedAtMs || a.operatorId.localeCompare(b.operatorId));
        },
        async add(gridName, row) {
            const cur = of(gridName);
            if (cur.some((r) => r.did === row.did || r.operatorId === row.operatorId)) {
                throw new Error('system_operators: duplicate key');
            }
            rows.set(gridName, [...cur, row]);
        },
        async removeByOperatorId(gridName, operatorId) {
            const cur = of(gridName);
            const next = cur.filter((r) => r.operatorId !== operatorId);
            rows.set(gridName, next);
            return next.length !== cur.length;
        },
    };
}

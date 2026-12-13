/**
 * Test helper — transactional in-memory database for OrbitalObjectStore.
 *
 * Implements the exact SQL statements issued by OrbitalObjectStore across
 * `procurement_contracts`, `orbital_objects` (UNIQUE provenance_contract_id),
 * and `orbital_object_upgrades` (PRIMARY KEY contract_id), with:
 *   - transaction snapshots + rollback (atomicity)
 *   - ER_DUP_ENTRY (errno 1062) on PK/UNIQUE violations
 *   - async serialization lock on transactions (mirroring InnoDB FOR UPDATE)
 *   - strict statement matching (unknown SQL throws immediately)
 */
import type { Pool, PoolConnection, RowDataPacket } from 'mysql2/promise';

export interface ContractRow {
    contract_id: string;
    grid_name: string;
    winner_did: string;
    award_wei: string;
    status: string;
}

export interface OrbitalRow {
    object_id: string;
    grid_name: string;
    owner_did: string;
    builder_did: string;
    build_cost_wei: string;
    function_type: string;
    output_rate: string;
    physics_spec: string;
    provenance_contract_id: string;
    zone: string;
    status: string;
    level: number;
    upgraded_at_tick: number | null;
    created_at: number;
    updated_at: number;
}

export interface UpgradeRow {
    contract_id: string;
    grid_name: string;
    object_id: string;
    new_level: number;
    upgraded_at_tick: number;
}

export interface OrbitalDb {
    readonly pool: Pool;
    readonly contracts: Map<string, ContractRow>;
    readonly objects: Map<string, OrbitalRow>;
    readonly upgrades: Map<string, UpgradeRow>;
    seedContract(row: ContractRow): void;
}

const norm = (s: string): string => s.replace(/\s+/g, ' ').trim();

function dupError(msg: string): Error & { code: string; errno: number } {
    return Object.assign(new Error(msg), { code: 'ER_DUP_ENTRY', errno: 1062 });
}

export function makeOrbitalDb(): OrbitalDb {
    let contracts = new Map<string, ContractRow>();
    let objects = new Map<string, OrbitalRow>();
    let upgrades = new Map<string, UpgradeRow>();
    let snap: {
        contracts: Map<string, ContractRow>;
        objects: Map<string, OrbitalRow>;
        upgrades: Map<string, UpgradeRow>;
    } | null = null;
    let txLock: Promise<void> = Promise.resolve();

    const cloneMap = <T extends object>(m: Map<string, T>): Map<string, T> =>
        new Map([...m.entries()].map(([k, v]) => [k, { ...v }]));

    function execQuery(sqlRaw: string, params: unknown[] = []): [RowDataPacket[], unknown] {
        const q = norm(sqlRaw);

        if (
            q === 'SELECT status, winner_did, award_wei FROM procurement_contracts WHERE contract_id = ? AND grid_name = ? FOR UPDATE'
        ) {
            const [contractId, gridName] = params as [string, string];
            const row = contracts.get(contractId);
            if (row && row.grid_name === gridName) {
                return [[{ status: row.status, winner_did: row.winner_did, award_wei: row.award_wei } as RowDataPacket], {}];
            }
            return [[], {}];
        }

        if (
            q === 'SELECT status, winner_did FROM procurement_contracts WHERE contract_id = ? AND grid_name = ? FOR UPDATE'
        ) {
            const [contractId, gridName] = params as [string, string];
            const row = contracts.get(contractId);
            if (row && row.grid_name === gridName) {
                return [[{ status: row.status, winner_did: row.winner_did } as RowDataPacket], {}];
            }
            return [[], {}];
        }

        if (
            q === 'SELECT object_id FROM orbital_objects WHERE provenance_contract_id = ? LIMIT 1 FOR UPDATE'
        ) {
            const [contractId] = params as [string];
            for (const o of objects.values()) {
                if (o.provenance_contract_id === contractId) {
                    return [[{ object_id: o.object_id } as RowDataPacket], {}];
                }
            }
            return [[], {}];
        }

        if (
            q === 'SELECT contract_id FROM orbital_object_upgrades WHERE contract_id = ? LIMIT 1 FOR UPDATE'
        ) {
            const [contractId] = params as [string];
            const u = upgrades.get(contractId);
            return u ? [[{ contract_id: u.contract_id } as RowDataPacket], {}] : [[], {}];
        }

        if (
            q === "SELECT level FROM orbital_objects WHERE object_id = ? AND grid_name = ? AND status = 'active' FOR UPDATE"
        ) {
            const [objectId, gridName] = params as [string, string];
            const o = objects.get(objectId);
            if (o && o.grid_name === gridName && o.status === 'active') {
                return [[{ level: o.level } as RowDataPacket], {}];
            }
            return [[], {}];
        }

        if (
            q ===
            "INSERT INTO orbital_objects (object_id, grid_name, owner_did, builder_did, build_cost_wei, function_type, output_rate, physics_spec, provenance_contract_id, zone, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)"
        ) {
            const [
                object_id, grid_name, owner_did, builder_did, build_cost_wei,
                function_type, output_rate, physics_spec, provenance_contract_id,
                zone, created_at, updated_at,
            ] = params as [string, string, string, string, string, string, string, string, string, string, number, number];
            if (objects.has(object_id)) {
                throw dupError(`Duplicate primary key orbital_objects.object_id=${object_id}`);
            }
            for (const o of objects.values()) {
                if (o.provenance_contract_id === provenance_contract_id) {
                    throw dupError(`Duplicate unique key orbital_objects.provenance_contract_id=${provenance_contract_id}`);
                }
            }
            objects.set(object_id, {
                object_id,
                grid_name,
                owner_did,
                builder_did,
                build_cost_wei,
                function_type,
                output_rate,
                physics_spec,
                provenance_contract_id,
                zone,
                status: 'active',
                level: 1,
                upgraded_at_tick: null,
                created_at,
                updated_at,
            });
            return [[], {}];
        }

        if (
            q ===
            'INSERT INTO orbital_object_upgrades (contract_id, grid_name, object_id, new_level, upgraded_at_tick) VALUES (?, ?, ?, ?, ?)'
        ) {
            const [contract_id, grid_name, object_id, new_level, upgraded_at_tick] =
                params as [string, string, string, number, number];
            if (upgrades.has(contract_id)) {
                throw dupError(`Duplicate primary key orbital_object_upgrades.contract_id=${contract_id}`);
            }
            upgrades.set(contract_id, { contract_id, grid_name, object_id, new_level, upgraded_at_tick });
            return [[], {}];
        }

        if (
            q ===
            'UPDATE orbital_objects SET level = ?, output_rate = ?, physics_spec = ?, upgraded_at_tick = ?, updated_at = ? WHERE object_id = ? AND grid_name = ?'
        ) {
            const [level, output_rate, physics_spec, upgraded_at_tick, updated_at, object_id, grid_name] =
                params as [number, string, string, number, number, string, string];
            const existing = objects.get(object_id);
            if (existing && existing.grid_name === grid_name) {
                objects.set(object_id, {
                    ...existing,
                    level,
                    output_rate,
                    physics_spec,
                    upgraded_at_tick,
                    updated_at,
                });
            }
            return [[], {}];
        }

        if (
            q ===
            "SELECT object_id, grid_name, owner_did, builder_did, build_cost_wei, function_type, output_rate, physics_spec, provenance_contract_id, zone, status, level FROM orbital_objects WHERE grid_name = ? AND status = 'active' ORDER BY created_at ASC LIMIT 500"
        ) {
            const [gridName] = params as [string];
            const list = [...objects.values()]
                .filter((o) => o.grid_name === gridName && o.status === 'active')
                .sort((a, b) => a.created_at - b.created_at)
                .slice(0, 500)
                .map((o) => ({ ...o }) as unknown as RowDataPacket);
            return [list, {}];
        }

        if (
            q ===
            'SELECT object_id, grid_name, owner_did, builder_did, build_cost_wei, function_type, output_rate, physics_spec, provenance_contract_id, zone, status, level FROM orbital_objects WHERE grid_name = ? AND object_id = ?'
        ) {
            const [gridName, objectId] = params as [string, string];
            const o = objects.get(objectId);
            if (o && o.grid_name === gridName) {
                return [[{ ...o } as unknown as RowDataPacket], {}];
            }
            return [[], {}];
        }

        throw new Error(`orbital-db: unrecognized SQL: ${q}`);
    }

    const pool = {
        async query(sql: string, params: unknown[] = []) {
            return execQuery(sql, params);
        },
        async getConnection(): Promise<PoolConnection> {
            let releaseLock: (() => void) | undefined;
            let inTx = false;
            const unlock = () => {
                if (releaseLock) {
                    const fn = releaseLock;
                    releaseLock = undefined;
                    fn();
                }
            };
            const conn = {
                async beginTransaction() {
                    const prev = txLock;
                    let nextResolve!: () => void;
                    txLock = new Promise<void>((resolve) => { nextResolve = resolve; });
                    await prev;
                    releaseLock = nextResolve;
                    snap = {
                        contracts: cloneMap(contracts),
                        objects: cloneMap(objects),
                        upgrades: cloneMap(upgrades),
                    };
                    inTx = true;
                },
                async query(sql: string, params: unknown[] = []) {
                    return execQuery(sql, params);
                },
                async commit() {
                    if (inTx) {
                        snap = null;
                        inTx = false;
                    }
                    unlock();
                },
                async rollback() {
                    if (inTx && snap) {
                        contracts = snap.contracts;
                        objects = snap.objects;
                        upgrades = snap.upgrades;
                        snap = null;
                        inTx = false;
                    }
                    unlock();
                },
                release() {
                    if (inTx && snap) {
                        contracts = snap.contracts;
                        objects = snap.objects;
                        upgrades = snap.upgrades;
                        snap = null;
                        inTx = false;
                    }
                    unlock();
                },
            };
            return conn as unknown as PoolConnection;
        },
    } as unknown as Pool;

    return {
        pool,
        get contracts() { return contracts; },
        get objects() { return objects; },
        get upgrades() { return upgrades; },
        seedContract(row: ContractRow) {
            contracts.set(row.contract_id, { ...row });
        },
    };
}

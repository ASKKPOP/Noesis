/**
 * LawStore — MySQL-backed memory of the Grid's laws (D-LAW-01, D-LAW-02, P-LAWKEEP-01..05).
 *
 * The LogosEngine holds the laws in memory. Every boot it starts from the founding laws in the
 * Grid config; this table holds what the Polis (and an operator) changed since: a law added or
 * amended is stored whole, a law repealed is stored as a mark (`removed = 1`) so a repealed
 * founding law is not brought back by the config on the next boot.
 *
 * Each row also records which founding law the change was made over (`founding_hash`, NULL: none).
 * If a later boot finds another founding law under that id, the config was edited after the change:
 * the edit wins and the row is marked `superseded` for good (kept, never applied again).
 *
 * The Polis constants a vote sets (tax and upkeep rates, the important-job budget) are kept in
 * `grid_polis_constants` (P-LAWKEEP-06).
 *
 * `save` and `saveConstant` reject when the row cannot be written; the change is then not made.
 *
 * No Date.now, no Math.random.
 */
import { createHash } from 'node:crypto';
import { isLaw } from './law-shape.js';
import type { Law } from './types.js';

/** What a change to the engine's laws is: the law as it will be, or the id of one removed. */
export type LawChange = { readonly kind: 'set'; readonly law: Law } | { readonly kind: 'remove'; readonly id: string };

/** What the table held: laws to set, and ids that were removed. */
export interface KeptLaws {
    readonly laws: readonly Law[];
    readonly removed: readonly string[];
}

export interface LawDb {
    execute(sql: string, values?: unknown[]): Promise<unknown>;
    query<T = unknown>(sql: string, values?: unknown[]): Promise<T[]>;
}

interface Row { law_id: string; law: unknown; removed: number | boolean; founding_hash: string | null; superseded: number | boolean }

/** The same text for the same value, whatever order its keys were written in. */
const canonical = (v: unknown): string => JSON.stringify(v, (_k, x: unknown) =>
    typeof x === 'object' && x !== null && !Array.isArray(x)
        ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1)))
        : x);

export class LawStore {
    private readonly founding: ReadonlyMap<string, string>;

    constructor(private readonly db: LawDb, private readonly gridName: string, foundingLaws: readonly Law[]) {
        this.founding = new Map(foundingLaws.map((l) => [l.id, createHash('sha256').update(canonical(l)).digest('hex')]));
    }

    /**
     * The changes that still stand. A change made over a founding law the config has since edited
     * is marked superseded and reported. A row that is not a well-formed law is skipped and reported.
     */
    async load(): Promise<KeptLaws> {
        const rows = await this.db.query<Row>('SELECT law_id, law, removed, founding_hash, superseded FROM grid_laws WHERE grid_name = ?', [this.gridName]);
        const laws: Law[] = [];
        const removed: string[] = [];
        for (const row of rows) {
            if (Number(row.superseded) === 1) continue;
            const parsed = typeof row.law === 'string' ? safeParse(row.law) : row.law;
            if (row.founding_hash !== (this.founding.get(row.law_id) ?? null)) {
                await this.db.execute('UPDATE grid_laws SET superseded = 1 WHERE grid_name = ? AND law_id = ?', [this.gridName, row.law_id]);
                console.warn(`[logos] the config's founding law ${row.law_id} was edited after the stored change; the config wins. Superseded: ${JSON.stringify(parsed ?? 'repealed')}`);
                continue;
            }
            if (Number(row.removed) === 1) removed.push(row.law_id);
            else if (isLaw(parsed) && parsed.id === row.law_id) laws.push(parsed);
            else console.error(`[logos] stored law ${row.law_id} is not a law; skipped`);
        }
        return { laws, removed };
    }

    /** The constants the table holds, each with its last value. */
    async loadConstants(): Promise<Array<[string, number]>> {
        const rows = await this.db.query<{ const_key: string; const_value: string }>(
            'SELECT const_key, const_value FROM grid_polis_constants WHERE grid_name = ?', [this.gridName]);
        return rows.map((r) => [r.const_key, Number(r.const_value)]);
    }

    async saveConstant(key: string, value: number): Promise<void> {
        await this.db.execute(
            'INSERT INTO grid_polis_constants (grid_name, const_key, const_value) VALUES (?, ?, ?) ' +
            'ON DUPLICATE KEY UPDATE const_value = VALUES(const_value)',
            [this.gridName, key, String(value)],
        );
    }

    async save(change: LawChange): Promise<void> {
        const [id, json, removed] = change.kind === 'set' ? [change.law.id, JSON.stringify(change.law), 0] : [change.id, null, 1];
        await this.db.execute(
            'INSERT INTO grid_laws (grid_name, law_id, law, removed, founding_hash) VALUES (?, ?, ?, ?, ?) ' +
            'ON DUPLICATE KEY UPDATE law = VALUES(law), removed = VALUES(removed), founding_hash = VALUES(founding_hash), superseded = 0',
            [this.gridName, id, json, removed, this.founding.get(id) ?? null],
        );
    }
}

function safeParse(text: string): unknown {
    try { return JSON.parse(text); } catch { return undefined; }
}

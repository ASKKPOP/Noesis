/**
 * LawStore — MySQL-backed memory of the Grid's laws (D-LAW-01, P-LAWKEEP-01..04).
 *
 * The LogosEngine holds the laws in memory. Every boot it starts from the founding laws in the
 * Grid config; this table holds what the Polis (and an operator) changed since: a law added or
 * amended is stored whole, a law repealed is stored as a mark (`removed = 1`) so a repealed
 * founding law is not brought back by the config on the next boot.
 *
 * The Polis constants a vote sets (tax and upkeep rates, the important-job budget) are kept the
 * same way in `grid_polis_constants` (P-LAWKEEP-05).
 *
 * Writes go one after the other, in the order of the changes (`queue`), so the row of a law is the
 * last change made to it. A failed write is logged and does not throw: the law is in force in
 * memory; the next change to that law writes it whole again.
 *
 * No Date.now, no Math.random.
 */
import { isLaw } from './law-shape.js';
import type { Law } from './types.js';

/** What a change to the engine's laws is: the law as it now is, or the id of one removed. */
export type LawChange = { readonly kind: 'set'; readonly law: Law } | { readonly kind: 'remove'; readonly id: string };

/** What the table held: laws to set, and ids that were removed. */
export interface KeptLaws {
    readonly laws: readonly Law[];
    readonly removed: readonly string[];
}

export interface LawDb {
    execute(sql: string, values?: unknown[]): Promise<void>;
    query<T = unknown>(sql: string, values?: unknown[]): Promise<T[]>;
}

interface Row { law_id: string; law: unknown; removed: number | boolean }

export class LawStore {
    private queue: Promise<void> = Promise.resolve();

    constructor(private readonly db: LawDb, private readonly gridName: string) {}

    /** The laws the table holds. A row that is not a well-formed law is skipped and reported. */
    async load(): Promise<KeptLaws> {
        const rows = await this.db.query<Row>('SELECT law_id, law, removed FROM grid_laws WHERE grid_name = ?', [this.gridName]);
        const laws: Law[] = [];
        const removed: string[] = [];
        for (const row of rows) {
            if (row.removed === 1 || row.removed === true) { removed.push(row.law_id); continue; }
            const parsed = typeof row.law === 'string' ? safeParse(row.law) : row.law;
            if (isLaw(parsed) && parsed.id === row.law_id) laws.push(parsed);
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

    /** Write one change after every earlier one. The returned promise never rejects. */
    keep(change: LawChange): Promise<void> {
        const [id, json, removed] = change.kind === 'set' ? [change.law.id, JSON.stringify(change.law), 0] : [change.id, null, 1];
        return this.write(
            `law ${id}`,
            'INSERT INTO grid_laws (grid_name, law_id, law, removed) VALUES (?, ?, ?, ?) ' +
            'ON DUPLICATE KEY UPDATE law = VALUES(law), removed = VALUES(removed)',
            [this.gridName, id, json, removed],
        );
    }

    /** As `keep`, for a Polis constant. */
    keepConstant(key: string, value: number): Promise<void> {
        return this.write(
            `constant ${key}`,
            'INSERT INTO grid_polis_constants (grid_name, const_key, const_value) VALUES (?, ?, ?) ' +
            'ON DUPLICATE KEY UPDATE const_value = VALUES(const_value)',
            [this.gridName, key, String(value)],
        );
    }

    private write(what: string, sql: string, values: unknown[]): Promise<void> {
        const run = this.queue.then(() => this.db.execute(sql, values)).catch((e: unknown) => {
            console.error(`[logos] could not keep ${what}: ${e instanceof Error ? e.message : String(e)}`);
        });
        this.queue = run;
        return run;
    }
}

function safeParse(text: string): unknown {
    try { return JSON.parse(text); } catch { return undefined; }
}

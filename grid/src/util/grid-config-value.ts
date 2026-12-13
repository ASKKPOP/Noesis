/**
 * Shared MySQL JSON `grid_config.config_value` numeric parser & normalizer (P-GRIDCFG-01).
 *
 * `grid_config.config_value` is a MySQL `JSON` column: depending on driver options and how the
 * row was inserted (`'0.02'`, `'"0.02"'`, or `0.02`), `mysql2` may return a JS `number`, a plain
 * numeric `string` (`'0.02'`), or a JSON-quoted string (`'"0.02"'`). Objects, arrays, booleans,
 * `null`, `undefined`, and non-finite / malformed strings must NEVER coerce to numbers.
 */

const STRICT_NUMERIC_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;

export interface NormalizeGridConfigNumberOptions {
    readonly integer?: boolean;
    readonly min?: number;
    readonly max?: number;
}

/**
 * Parse a raw `grid_config.config_value` into a finite JS number, unwrapping at most two layers
 * of JSON string encoding (`'"0.02"'` -> `'0.02'` -> `0.02`), or return `null` on `null`,
 * `undefined`, booleans, objects, arrays, `NaN`, `Infinity`, or non-numeric strings.
 */
export function parseGridConfigNumber(raw: unknown): number | null {
    if (raw === null || raw === undefined || typeof raw === 'boolean' || typeof raw === 'object') {
        return null;
    }
    if (typeof raw === 'number') {
        return Number.isFinite(raw) ? raw : null;
    }
    if (typeof raw !== 'string') {
        return null;
    }
    let cur = raw.trim();
    if (cur.length === 0) return null;

    for (let depth = 0; depth < 2 && cur.startsWith('"') && cur.endsWith('"'); depth++) {
        try {
            const parsed: unknown = JSON.parse(cur);
            if (typeof parsed === 'number') {
                return Number.isFinite(parsed) ? parsed : null;
            }
            if (typeof parsed === 'string') {
                cur = parsed.trim();
                if (cur.length === 0) return null;
                continue;
            }
            return null;
        } catch {
            return null;
        }
    }

    if (!STRICT_NUMERIC_RE.test(cur)) return null;
    const n = Number(cur);
    return Number.isFinite(n) ? n : null;
}

/**
 * Normalize a raw `grid_config.config_value` to a validated finite number, returning `fallback`
 * whenever `raw` is missing, malformed, non-integer (when `opts.integer` is set), or outside
 * `[opts.min, opts.max]`.
 */
export function normalizeGridConfigNumber(
    raw: unknown,
    fallback: number,
    opts?: NormalizeGridConfigNumberOptions,
): number {
    const n = parseGridConfigNumber(raw);
    if (n === null) return fallback;
    if (opts?.integer && !Number.isSafeInteger(n)) return fallback;
    if (opts?.min !== undefined && n < opts.min) return fallback;
    if (opts?.max !== undefined && n > opts.max) return fallback;
    return n;
}

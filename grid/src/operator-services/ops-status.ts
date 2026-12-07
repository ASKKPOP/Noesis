/**
 * D-SITE-03: the server status snapshot behind the admin site's Releases and Server & backups pages
 * (P-SITEOPS-01..03). `scripts/ops/status-snapshot.sh` writes status.json on the host every five
 * minutes into a folder mounted read-only into the Grid; GET /api/v1/operator/ops/status reads it.
 *
 * The file is parsed field by field into the shape below and nothing else is passed on: a key the
 * shape does not name is dropped at every level, so whatever lands in the file (an environment
 * value, a token) never reaches a page. Strings and lists are bounded; a section that does not
 * parse is null (or empty), the rest of the snapshot still shows.
 */

export const OPS_SNAPSHOT_VERSION = 1;
/** The file is refused above this size. */
export const OPS_STATUS_MAX_BYTES = 256 * 1024;
export const OPS_TEXT_MAX = 300;
export const OPS_LIST_MAX = 100;

export interface OpsGit { readonly commit: string; readonly branch: string; readonly committed_at_ms: number; readonly subject: string }
export interface OpsContainer {
    readonly name: string; readonly service: string; readonly image: string;
    readonly state: string; readonly status: string; readonly created_at: string;
}
export interface OpsDisk {
    readonly mount: string; readonly size_bytes: number; readonly used_bytes: number;
    readonly free_bytes: number; readonly used_pct: number;
}
export interface OpsMemory { readonly total_bytes: number; readonly available_bytes: number }
export interface OpsDockerUse {
    readonly type: string; readonly total: string; readonly active: string;
    readonly size: string; readonly reclaimable: string;
}
export interface OpsBackup {
    readonly at_ms: number; readonly file: string; readonly bytes: number;
    readonly ok: boolean; readonly kept: number; readonly retention: number;
}
export interface OpsRelease { readonly tag: string; readonly published_at: string }
export interface OpsReleases { readonly brain: OpsRelease | null; readonly app: OpsRelease | null }

export interface OpsSnapshot {
    readonly version: typeof OPS_SNAPSHOT_VERSION;
    readonly generated_at_ms: number;
    readonly git: OpsGit | null;
    readonly containers: OpsContainer[];
    readonly disk: OpsDisk | null;
    readonly memory: OpsMemory | null;
    readonly docker: OpsDockerUse[];
    readonly backup: OpsBackup | null;
    readonly releases: OpsReleases | null;
}

export type OpsStatusAnswer =
    | { readonly available: true; readonly snapshot: OpsSnapshot }
    | { readonly available: false; readonly reason: 'missing' | 'unreadable' };

// ── field readers: each returns the typed value or null ─────────────────────────────────────────

type Obj = Readonly<Record<string, unknown>>;

const obj = (v: unknown): Obj | null =>
    typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Obj) : null;
/** Own keys only: a key on the prototype (`__proto__`, `toString`) is never read. */
const at = (o: Obj, k: string): unknown => (Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined);
const text = (v: unknown): string | null => (typeof v === 'string' && v.length <= OPS_TEXT_MAX ? v : null);
const count = (v: unknown): number | null => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : null);
const pct = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100 ? v : null);
const flag = (v: unknown): boolean | null => (typeof v === 'boolean' ? v : null);

type Reader<T> = (v: unknown) => T | null;

/** Every field of `spec` read from `v`; null if `v` is not an object or any field does not read. */
function record<T>(spec: { readonly [K in keyof T]: Reader<T[K]> }): Reader<T> {
    return (v) => {
        const o = obj(v);
        if (!o) return null;
        const out = {} as { [K in keyof T]: T[K] };
        for (const k of Object.keys(spec) as (keyof T & string)[]) {
            const x = spec[k](at(o, k));
            if (x === null) return null;
            out[k] = x;
        }
        return out;
    };
}

/** The items of a list that read, at most OPS_LIST_MAX; [] if `v` is not a list. */
const list = <T>(item: Reader<T>) => (v: unknown): T[] =>
    Array.isArray(v) ? v.slice(0, OPS_LIST_MAX).map(item).filter((x): x is T => x !== null) : [];

const nullable = <T>(r: Reader<T>) => (v: unknown): T | null => (v === null || v === undefined ? null : r(v));

const readGit = record<OpsGit>({ commit: text, branch: text, committed_at_ms: count, subject: text });
const readContainer = record<OpsContainer>({ name: text, service: text, image: text, state: text, status: text, created_at: text });
const readDisk = record<OpsDisk>({ mount: text, size_bytes: count, used_bytes: count, free_bytes: count, used_pct: pct });
const readMemory = record<OpsMemory>({ total_bytes: count, available_bytes: count });
const readDocker = record<OpsDockerUse>({ type: text, total: text, active: text, size: text, reclaimable: text });
const readBackup = record<OpsBackup>({ at_ms: count, file: text, bytes: count, ok: flag, kept: count, retention: count });
const readRelease = record<OpsRelease>({ tag: text, published_at: text });
const readReleases = (v: unknown): OpsReleases | null => {
    const o = obj(v);
    return o ? { brain: nullable(readRelease)(at(o, 'brain')), app: nullable(readRelease)(at(o, 'app')) } : null;
};

/**
 * P-SITEOPS-01/02: the snapshot as the page may see it, or null when the file is not a version-1
 * snapshot. Only the keys of OpsSnapshot come out, at every level.
 */
export function parseOpsSnapshot(raw: unknown): OpsSnapshot | null {
    const o = obj(raw);
    if (!o || at(o, 'version') !== OPS_SNAPSHOT_VERSION) return null;
    const generated = count(at(o, 'generated_at_ms'));
    if (generated === null) return null;
    return {
        version: OPS_SNAPSHOT_VERSION,
        generated_at_ms: generated,
        git: nullable(readGit)(at(o, 'git')),
        containers: list(readContainer)(at(o, 'containers')),
        disk: nullable(readDisk)(at(o, 'disk')),
        memory: nullable(readMemory)(at(o, 'memory')),
        docker: list(readDocker)(at(o, 'docker')),
        backup: nullable(readBackup)(at(o, 'backup')),
        releases: nullable(readReleases)(at(o, 'releases')),
    };
}

/** P-SITEOPS-03: what the route answers for the file's text (null: there is no file). */
export function answerFor(fileText: string | null): OpsStatusAnswer {
    if (fileText === null) return { available: false, reason: 'missing' };
    if (Buffer.byteLength(fileText, 'utf8') > OPS_STATUS_MAX_BYTES) return { available: false, reason: 'unreadable' };
    let raw: unknown;
    try {
        raw = JSON.parse(fileText);
    } catch {
        return { available: false, reason: 'unreadable' };
    }
    const snapshot = parseOpsSnapshot(raw);
    return snapshot ? { available: true, snapshot } : { available: false, reason: 'unreadable' };
}

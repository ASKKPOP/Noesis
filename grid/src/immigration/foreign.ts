/**
 * Genesis Immigration Center — foreign passport confirmation (design §5.3, plan Task C1, D-V3-48).
 *
 * Every passport is a Portal existence-DID (`did:noesis:nous:*`, `did:noesis:human:*`). A holder is
 * FOREIGN to a Grid when its citizenship (Civic-DID) is in another Grid. The border asks, through the
 * Portal, the Grid holding that citizenship to confirm which Grid, the holder's kind (person or Nous),
 * and whether the citizenship is in force there. Both answers must agree with the presented passport.
 *
 * The issuing Grid answers on `GET /api/v1/immigration/citizen/:existenceDid` with
 * `{grid, in_force, kind}` only — membership yes/no and kind, never names or sanction reasons.
 *
 * Fail-closed: an issuer the Portal does not list, a timeout, a network error, a non-200 answer or a
 * malformed body is `issuer_unreachable`. On a single real Grid there is no other Grid to ask, so
 * every foreign confirmation is `issuer_unreachable`.
 *
 * P-IMM-02: `ok:true` only when the issuing Grid answered `in_force:true` with the same kind
 * (verification/lean/Verification/ForeignConfirm.lean, grid/test/immigration/foreign.property.test.ts).
 */

import { passportKindOf } from '../portal-identity/standing.js';
import type { PassportKind } from '../portal-identity/types.js';

export type { PassportKind } from '../portal-identity/types.js';

export type ForeignResult =
    | { ok: true; grid: string; kind: PassportKind }
    | { ok: false; reason: 'issuer_unreachable' | 'not_citizen' | 'mismatch' };

export interface ForeignConfirmer {
    confirm(existenceDid: string, claimedGrid: string, claimedKind: PassportKind): Promise<ForeignResult>;
}

/** Largest issuer answer read, in bytes; a longer body is `issuer_unreachable`. */
export const MAX_CITIZEN_ANSWER_BYTES = 4096;

/**
 * Area A's `passportKindOf` (grid/src/portal-identity/standing.ts) THROWS `invalid_did` on a
 * malformed DID. This wrapper returns null instead, for the callers that answer 400 / `mismatch`.
 * One DID rule: both use `EXISTENCE_DID_RE`.
 */
export function tryPassportKindOf(did: unknown): PassportKind | null {
    try {
        return passportKindOf(did);
    } catch {
        return null;
    }
}

/** Read a response body up to `cap` bytes; null when it is longer or cannot be read. */
async function readCapped(res: Response, cap: number): Promise<string | null> {
    const declared = Number(res.headers.get('content-length') ?? NaN);
    if (Number.isFinite(declared) && declared > cap) return null;
    if (!res.body) return '';
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > cap) {
            await reader.cancel().catch(() => undefined);
            return null;
        }
        chunks.push(value);
    }
    return new TextDecoder().decode(Buffer.concat(chunks));
}

/** What the issuing Grid said, once its body has been checked. */
export interface CitizenAnswer {
    readonly grid: string;
    readonly in_force: boolean;
    readonly kind: PassportKind | null;
}

/** Parse an issuing Grid's body; anything not exactly the expected shape is null (= unreachable). */
export function parseCitizenAnswer(body: unknown): CitizenAnswer | null {
    if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
    const b = body as Record<string, unknown>;
    if (typeof b['grid'] !== 'string' || typeof b['in_force'] !== 'boolean') return null;
    const kind = b['kind'];
    if (kind !== null && kind !== 'nous' && kind !== 'human') return null;
    return { grid: b['grid'], in_force: b['in_force'], kind };
}

const sameGrid = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/**
 * The decision, as a pure function (mirrored branch by branch in ForeignConfirm.lean).
 * `answer` null = the issuer did not answer (unlisted, timeout, error, malformed).
 */
export function decideForeign(claimedGrid: string, claimedKind: PassportKind, answer: CitizenAnswer | null): ForeignResult {
    if (answer === null) return { ok: false, reason: 'issuer_unreachable' };
    if (!sameGrid(answer.grid, claimedGrid)) return { ok: false, reason: 'mismatch' };
    if (!answer.in_force) return { ok: false, reason: 'not_citizen' };
    if (answer.kind !== claimedKind) return { ok: false, reason: 'mismatch' };
    return { ok: true, grid: claimedGrid, kind: claimedKind };
}

export function createForeignConfirmer(deps: {
    portalGrids: () => Promise<{ name: string; baseUrl: string }[]>;
    fetch: typeof fetch;
    timeoutMs: number;
}): ForeignConfirmer {
    /** Ask the issuing Grid; null on any failure (fail closed). */
    async function ask(baseUrl: string, existenceDid: string): Promise<CitizenAnswer | null> {
        const controller = new AbortController();
        let timer: ReturnType<typeof setTimeout> | undefined;
        const timeout = new Promise<null>((resolve) => {
            timer = setTimeout(() => { controller.abort(); resolve(null); }, deps.timeoutMs);
        });
        const request = (async (): Promise<CitizenAnswer | null> => {
            const url = `${baseUrl.replace(/\/+$/, '')}/api/v1/immigration/citizen/${encodeURIComponent(existenceDid)}`;
            const res = await deps.fetch(url, { method: 'GET', signal: controller.signal });
            if (res.status !== 200) return null;
            const text = await readCapped(res, MAX_CITIZEN_ANSWER_BYTES);
            if (text === null) return null;
            return parseCitizenAnswer(JSON.parse(text));
        })().catch(() => null);
        try {
            return await Promise.race([request, timeout]);
        } finally {
            clearTimeout(timer);
        }
    }

    return {
        async confirm(existenceDid, claimedGrid, claimedKind) {
            // The presented passport must itself name the claimed kind; no request is made otherwise.
            if (tryPassportKindOf(existenceDid) !== claimedKind) return { ok: false, reason: 'mismatch' };
            let grids: { name: string; baseUrl: string }[];
            try {
                grids = await deps.portalGrids();
            } catch {
                return { ok: false, reason: 'issuer_unreachable' };
            }
            const issuer = Array.isArray(grids) ? grids.find((g) => typeof g?.name === 'string' && sameGrid(g.name, claimedGrid)) : undefined;
            if (!issuer || typeof issuer.baseUrl !== 'string') return { ok: false, reason: 'issuer_unreachable' };
            return decideForeign(claimedGrid, claimedKind, await ask(issuer.baseUrl, existenceDid));
        },
    };
}

/** The confirmer a Grid uses when no other Grid is reachable (v3.0: Genesis alone). */
export const NO_OTHER_GRID_CONFIRMER: ForeignConfirmer = createForeignConfirmer({
    portalGrids: async () => [],
    fetch: (() => Promise.reject(new Error('no other Grid'))) as typeof fetch,
    timeoutMs: 3000,
});

/**
 * The border's refusal, as every dashboard page reads it (D-V3-48). Every Grid route is classed outside
 * (open) or inside (a visitor pass `noesis_pass` or citizenship) in grid/src/api/route-class.ts. With the
 * gate in enforce mode an inside route answers HTTP 401 `{ error: 'immigration_required', border: ... }`.
 *
 * P-IMMPAGES-01 (verification/PROPERTIES.md; Lean: verification/lean/Verification/ImmigrationPages.lean;
 * property test: dashboard/test/immigration-refusal.property.test.ts): a Grid read is shown as the
 * "Inside the Grid" notice exactly when it answered 401 with a JSON object whose `error` is
 * `immigration_required`; every other answer (any other status, any other body) is left to the page
 * unchanged — so in report mode, where nothing is refused, no page changes.
 */

export const IMMIGRATION_REQUIRED = 'immigration_required';

/** Where a refused person goes: the map, whose first stop is the arrival dock and the Immigration Center. */
export const BORDER_PAGE = '/map';

export type GridReadDecision = 'notice' | 'unchanged';

/** The pure decision: the HTTP status and the parsed body (anything, hostile included). */
export function decideGridRead(status: number, body: unknown): GridReadDecision {
    if (status !== 401) return 'unchanged';
    if (typeof body !== 'object' || body === null || Array.isArray(body)) return 'unchanged';
    if (!Object.prototype.hasOwnProperty.call(body, 'error')) return 'unchanged';
    return (body as { error?: unknown }).error === IMMIGRATION_REQUIRED ? 'notice' : 'unchanged';
}

export function isImmigrationRefusal(status: number, body: unknown): boolean {
    return decideGridRead(status, body) === 'notice';
}

/**
 * Reads a Response for the refusal without consuming it (the body is read from a clone, and only for a
 * 401). Never throws: a body that is not JSON is not the border's answer.
 */
export async function responseIsRefusal(res: Pick<Response, 'status' | 'clone'>): Promise<boolean> {
    if (res.status !== 401) return false;
    try {
        return isImmigrationRefusal(res.status, await res.clone().json());
    } catch {
        return false;
    }
}

/** Thrown (or returned as an error) by fetch helpers when an inside read was refused at the border. */
export class ImmigrationRequiredError extends Error {
    readonly kind = 'immigration_required' as const;
    constructor(readonly url?: string) {
        super(IMMIGRATION_REQUIRED);
        this.name = 'ImmigrationRequiredError';
    }
}

export function isImmigrationRequiredError(e: unknown): e is ImmigrationRequiredError {
    return e instanceof ImmigrationRequiredError
        || (typeof e === 'object' && e !== null && (e as { kind?: unknown }).kind === IMMIGRATION_REQUIRED);
}

/** For fetches made with plain `fetch`: throws ImmigrationRequiredError on the refusal, else returns `res`. */
export async function throwIfRefused<R extends Pick<Response, 'status' | 'clone'>>(res: R, url?: string): Promise<R> {
    if (await responseIsRefusal(res)) throw new ImmigrationRequiredError(url);
    return res;
}

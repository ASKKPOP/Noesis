/**
 * P-IMMPAGES-01 (verification/PROPERTIES.md; Lean: verification/lean/Verification/ImmigrationPages.lean):
 * a Grid read is shown as the "Inside the Grid" notice exactly when it answered 401 with a JSON object whose
 * own `error` is `immigration_required`; every other answer is left to the page unchanged.
 *
 * Generated inputs only: statuses, bodies (the border's refusal, near-misses, and anything at all), raw body
 * text that may not be JSON, and content types. Three layers are checked: the pure decision
 * (`decideGridRead`), the Response reader (`responseIsRefusal`, which must not consume the body), and the
 * server read (`safeGridRead`), which must equal the old `safeGridFetch` on every answer that is not the
 * refusal — the report-mode guarantee that no page changes while nothing is refused.
 * Seed: FC_SEED, else random; printed. Cases: PBT_RUNS, else 1000.
 */
import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { decideGridRead, IMMIGRATION_REQUIRED, responseIsRefusal } from '@/lib/immigration-refusal';
import { readData, safeGridFetch, safeGridRead } from '@/lib/server-grid-fetch';

const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : Math.floor(Math.random() * 2 ** 31);
const RUNS = process.env.PBT_RUNS ? Number(process.env.PBT_RUNS) : 1000;
console.log(`[immigration-refusal properties] seed=${SEED} runs=${RUNS}`);
const opts = { seed: SEED, numRuns: RUNS };

afterEach(() => vi.unstubAllGlobals());

/** Statuses a Response can carry a body with (the constructor rejects 1xx, and 204/205/304 with a body). */
const NULL_BODY = new Set([204, 205, 304]);
const status = fc.oneof(
    fc.constantFrom(200, 401, 403, 404, 409, 500, 503),
    fc.integer({ min: 200, max: 599 }),
).filter((s) => !NULL_BODY.has(s));
const nearMiss = fc.constantFrom('Immigration_required', 'immigration_required ', ' immigration_required', 'immigration-required', 'immigration_refused', 'civic_did_frozen', 'portal_session_required', '');
/** The border's refusal (with or without its extra fields). */
const refusalBody = fc.record({ error: fc.constant(IMMIGRATION_REQUIRED), border: fc.option(fc.string(), { nil: undefined }) }, { requiredKeys: ['error'] });
/** Bodies that look like it but are not it. */
const notRefusalBody = fc.oneof(
    fc.record({ error: nearMiss, border: fc.string() }),
    fc.record({ error: fc.oneof(fc.integer(), fc.boolean(), fc.constant(null), fc.array(fc.constant(IMMIGRATION_REQUIRED), { minLength: 1, maxLength: 2 })) }),
    fc.record({ code: fc.constant(IMMIGRATION_REQUIRED) }),
    fc.record({ inner: refusalBody }),
    fc.array(refusalBody, { minLength: 1, maxLength: 2 }),
    fc.constant(IMMIGRATION_REQUIRED),
    fc.constant(null),
);
/** Independent oracle: the property in plain terms, evaluated on what JSON produces. */
const oracle = (s: number, b: unknown): 'notice' | 'unchanged' =>
    s === 401 && typeof b === 'object' && b !== null && !Array.isArray(b) && Object.keys(b).includes('error')
        && (b as Record<string, unknown>)['error'] === IMMIGRATION_REQUIRED
        ? 'notice' : 'unchanged';

describe('P-IMMPAGES-01 — the pure decision', () => {
    it('the refusal at 401 → notice', () => {
        fc.assert(fc.property(refusalBody, (b) => decideGridRead(401, b) === 'notice'), opts);
    });
    it('the refusal at any other status → unchanged', () => {
        fc.assert(fc.property(status.filter((s) => s !== 401), refusalBody, (s, b) => decideGridRead(s, b) === 'unchanged'), opts);
    });
    it('anything that is not the refusal, at any status → unchanged', () => {
        fc.assert(fc.property(status, notRefusalBody, (s, b) => decideGridRead(s, b) === 'unchanged'), opts);
    });
    it('any status and any value whatever → the oracle', () => {
        fc.assert(fc.property(fc.integer({ min: -1, max: 1000 }), fc.oneof(fc.anything(), refusalBody, notRefusalBody), (s, b) => {
            const parsed: unknown = b === undefined ? undefined : JSON.parse(JSON.stringify(b) ?? 'null');
            return decideGridRead(s, parsed) === oracle(s, parsed);
        }), opts);
    });
});

/** Raw body text: the refusal or a near miss as JSON, any JSON value, or text that is not JSON. */
const bodyText = fc.oneof(
    refusalBody.map((b) => JSON.stringify(b)),
    notRefusalBody.map((b) => JSON.stringify(b)),
    fc.jsonValue().map((v) => JSON.stringify(v)),
    fc.string(),
    fc.constant('<html>401</html>'),
);
const parseOrMiss = (t: string): { ok: true; v: unknown } | { ok: false } => {
    try { return { ok: true, v: JSON.parse(t) }; } catch { return { ok: false }; }
};

describe('P-IMMPAGES-01 — reading a Response', () => {
    it('responseIsRefusal agrees with the decision on the parsed body, and never consumes the body', async () => {
        await fc.assert(fc.asyncProperty(status, bodyText, async (s, t) => {
            const res = new Response(t, { status: s, headers: { 'content-type': 'application/json' } });
            const got = await responseIsRefusal(res);
            const p = parseOrMiss(t);
            const want = p.ok ? decideGridRead(s, p.v) === 'notice' : false;
            expect(got).toBe(want);
            expect(res.bodyUsed).toBe(false);
            expect(await res.text()).toBe(t);
        }), opts);
    });
});

describe('P-IMMPAGES-01 — the server read leaves every other answer unchanged', () => {
    const contentType = fc.constantFrom('application/json', 'application/json; charset=utf-8', 'text/html', 'text/plain');
    it('the border\'s refusal, whatever its content type and extra fields, is always the refused read', async () => {
        await fc.assert(fc.asyncProperty(refusalBody, contentType, async (b, ct) => {
            vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(b), { status: 401, headers: { 'content-type': ct } })));
            expect(await safeGridRead<unknown>('http://grid.test/x')).toEqual({ state: 'refused' });
        }), opts);
    });
    it('safeGridRead is refused exactly on the refusal, and otherwise gives the page what safeGridFetch gave', async () => {
        await fc.assert(fc.asyncProperty(status, bodyText, contentType, async (s, t, ct) => {
            const make = () => new Response(t, { status: s, headers: { 'content-type': ct } });
            vi.stubGlobal('fetch', vi.fn(async () => make()));
            const read = await safeGridRead<unknown>('http://grid.test/x');
            const old = await safeGridFetch<unknown>('http://grid.test/x');
            const p = parseOrMiss(t);
            const refusal = p.ok && decideGridRead(s, p.v) === 'notice';
            if (refusal) {
                expect(read).toEqual({ state: 'refused' });
            } else {
                // What a page sees (readData) is exactly the old result; a 'failed' read is an old null.
                expect(read.state).not.toBe('refused');
                expect(readData(read)).toEqual(old);
                if (read.state === 'failed') expect(old).toBeNull();
            }
        }), opts);
    });
});

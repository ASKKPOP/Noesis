/**
 * P-IMMINLINE-01 (audit 2026-12-10 C8): inline border DID admission on gated pages.
 * Generated HTTP responses and timestamps; PBT_SEED selects the seed (101, 202).
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { REFUSAL_REASONS } from '@/components/worldmap/border-state';
import { decideInlineAdmit, PORTAL_SIGNIN_HREF, refusalMessageFor } from './inline-border-admit';

const SEED = Number(process.env.PBT_SEED ?? 101);
const RUNS = 3000;
console.log(`[inline-border-admit] seed=${SEED} runs=${RUNS}`);

const nowArb = fc.integer({ min: 1_000_000, max: 2_000_000_000_000 });
const reasonArb = fc.constantFrom(...REFUSAL_REASONS);

const bodyArb = fc.oneof(
    fc.constant({ status: 'citizen' }),
    fc.record({ status: fc.constant('visitor'), expires_at: fc.integer({ min: 0, max: 3_000_000_000_000 }) }),
    fc.constant({ error: 'portal_session_required' }),
    fc.record({ status: fc.constant('refused'), reason: reasonArb }),
    fc.anything(),
);
const statusArb = fc.oneof(fc.constantFrom(0, 200, 201, 400, 401, 403, 500), fc.integer({ min: 100, max: 599 }));

describe('P-IMMINLINE-01: decideInlineAdmit', () => {
    it('admits iff HTTP 200 with citizen or visitor whose pass expires after now', () => {
        fc.assert(fc.property(statusArb, bodyArb, nowArb, (status, body, now) => {
            const d = decideInlineAdmit(status, body, now);
            const isObj = typeof body === 'object' && body !== null && !Array.isArray(body);
            const b = isObj ? (body as Record<string, unknown>) : null;
            const validCitizen = status === 200 && b?.status === 'citizen';
            const validVisitor = status === 200 && b?.status === 'visitor' && typeof b.expires_at === 'number' && Number.isFinite(b.expires_at) && b.expires_at > now;
            expect(d.outcome === 'admitted').toBe(validCitizen || validVisitor);
            if (validCitizen) expect(d).toEqual({ outcome: 'admitted', standing: 'citizen' });
            if (validVisitor) expect(d).toEqual({ outcome: 'admitted', standing: 'visitor' });
        }), { seed: SEED, numRuns: RUNS });
    });

    it('points PORTAL_SIGNIN_HREF to /portal/auth (not /portal/auth/login)', () => {
        expect(PORTAL_SIGNIN_HREF).toBe('/portal/auth');
        const d = decideInlineAdmit(401, { error: 'portal_session_required' }, 1_000_000);
        expect(d.outcome).toBe('signin');
        if (d.outcome === 'signin') expect(d.signInHref).toBe('/portal/auth');
    });

    it('offers Portal sign-in iff HTTP 401 with portal_session_required', () => {
        fc.assert(fc.property(statusArb, bodyArb, nowArb, (status, body, now) => {
            const d = decideInlineAdmit(status, body, now);
            const isObj = typeof body === 'object' && body !== null && !Array.isArray(body);
            const want = status === 401 && isObj && (body as Record<string, unknown>).error === 'portal_session_required';
            expect(d.outcome === 'signin').toBe(want);
            if (d.outcome === 'signin') expect(d.signInHref).toBe(PORTAL_SIGNIN_HREF);
        }), { seed: SEED, numRuns: RUNS });
    });

    it('never distinguishes frozen from exiled in the message shown to the person', () => {
        expect(refusalMessageFor('frozen')).toBe(refusalMessageFor('exiled'));
        fc.assert(fc.property(fc.integer({ min: 400, max: 599 }), nowArb, (status, now) => {
            const f = decideInlineAdmit(status, { status: 'refused', reason: 'frozen' }, now);
            const e = decideInlineAdmit(status, { status: 'refused', reason: 'exiled' }, now);
            expect(f.outcome).toBe('refused');
            expect(e.outcome).toBe('refused');
            if (f.outcome === 'refused' && e.outcome === 'refused') expect(f.message).toBe(e.message);
        }), { seed: SEED, numRuns: RUNS });
    });
});

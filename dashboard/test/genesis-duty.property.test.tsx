import { act, render, screen, within } from '@testing-library/react';
import fc from 'fast-check';
import { SWRConfig } from 'swr';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import SystemHomePage from '@/app/system/page';
import { systemFetch } from '@/lib/system-api';
import { SystemShell } from '@/components/system/SystemShell';
import { AS_OF } from '@/test/system-grid';

const path = '/api/v1/grid-manager/overview';
const queues = [
    ['/system/portal-manager/nous-registrations', /registrations/i],
    ['/system/portal-manager/inspections', /inspections/i],
    ['/system/support', /support/i],
] as const;
const grid = { name: 'genesis', tick: 42, epoch: 1, paused: false, uptime_s: 30 };
const counts = { nous: 3, humans: null, citizens: null, laws: 2, open_bills: null, open_registrations: 0, open_inspections: null, open_tickets: 1 };
const success = (data: unknown) => ({ ok: true, data, overviewStartedMs: AS_OF });
const failed = { ok: false, status: 503, error: 'unavailable' };
// Seed 13003 shrank to these malformed counts, one elapsed minute, then a loading state.
const malformed = success({ grid, counts: { ...counts, laws: {}, open_tickets: {} } });

function home(answer: unknown, shell = false) {
    const fallback = {
        [path]: answer,
        '/api/v1/operator/whoami': success({ operator_id: 'op', email: 'op@example.org', tier: 1 }),
    };
    return (
        <SWRConfig value={{ fallback, provider: () => new Map(), revalidateOnMount: false, isPaused: () => true }}>
            {shell ? <SystemShell><SystemHomePage /></SystemShell> : <SystemHomePage />}
        </SWRConfig>
    );
}

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(AS_OF); });
afterEach(() => { vi.useRealTimers(); });

const duty = fc.record({
    name: fc.constantFrom('Sophia', 'Hermes', 'Themis'),
    checked_at_ms: fc.option(fc.constantFrom(AS_OF + 1, AS_OF, AS_OF - 179999, AS_OF - 180000, 0, -1)),
    focus: fc.constantFrom(null, 'registrations', 'inspections', 'support', 'clock', 'idle', 'hold', 'approve'),
    active: fc.boolean(),
});
const count = fc.option(fc.oneof(fc.nat(), fc.constantFrom(0, 1, -1, Number.MAX_SAFE_INTEGER)));
const answer = fc.oneof(
    fc.constantFrom(undefined, failed, success(null), success({}), success({ grid, counts: null }),
        success({ grid: {}, counts: {} }), malformed),
    fc.record({
        grid: fc.constant(grid), as_of_ms: fc.constant(AS_OF),
        counts: fc.record(Object.fromEntries(Object.keys(counts).map(k => [k, count]))),
        genesis_duty: fc.oneof(fc.constant(undefined), fc.string(), fc.array(fc.oneof(duty, fc.constant(null)), { maxLength: 4 })),
    }).map(success),
);

it('P-GOPS-04 keeps each queue directly accessible through overview failures, refreshes and elapsed minutes', () => {
    const seed = Number(process.env.PBT_SEED ?? Math.floor(Math.random() * 2 ** 31));
    const numRuns = Number(process.env.PBT_RUNS ?? 1000);
    console.log(`[P-GOPS-04] seed=${seed} runs=${numRuns}`);
    const { container, rerender } = render(home(undefined));
    fc.assert(fc.property(fc.array(fc.oneof(answer, fc.constant('Minute')), { minLength: 2, maxLength: 5 }), (steps) => {
        vi.setSystemTime(AS_OF);
        rerender(home(undefined));
        for (const step of steps) {
            if (step === 'Minute') act(() => { vi.advanceTimersByTime(60_000); });
            else rerender(home(step));
            for (const [href, label] of queues) {
                const link = container.querySelector(`a[href="${href}"]`);
                if (!link || !label.test(link.textContent ?? '') || link.closest('[hidden],[aria-disabled=true]')) {
                    throw new Error(`Missing direct queue link to ${href}`);
                }
            }
        }
    }), { seed, numRuns });
}, 60_000);

// Seed 13001 shrank to two renders with all counts null, first empty duty, then no duty field.
it('keeps the queues usable through loading, failure and an incomplete recovery', () => {
    const allNull = Object.fromEntries(Object.keys(counts).map(k => [k, null]));
    const { rerender } = render(home(undefined));
    // Seed 13004 caught the deliberate mutation with two minutes spent loading.
    for (const step of [undefined, 'Minute', 'Minute', failed, malformed, 'Minute', undefined, ...[[], undefined].map(genesis_duty => success({ grid, as_of_ms: AS_OF, counts: allNull, genesis_duty }))]) {
        if (step === 'Minute') act(() => { vi.advanceTimersByTime(60_000); });
        else rerender(home(step));
        for (const [href, name] of queues) expect(screen.getByRole('link', { name }).getAttribute('href')).toBe(href);
        expect(screen.queryByText('Active')).toBeNull();
    }
});

it('keeps links inside the signed-in page with a null response body', () => {
    render(home(success(null), true));
    const main = within(screen.getByRole('main'));
    for (const [href, name] of queues) expect(main.getByRole('link', { name }).getAttribute('href')).toBe(href);
});

it('distinguishes zero from unknown counts and expires a cached idle check at exactly three minutes', () => {
    const genesis_duty = [
        { name: 'Sophia', checked_at_ms: AS_OF - 179999, focus: 'idle', active: true },
        { name: 'Hermes', checked_at_ms: AS_OF, focus: 'hold', active: false },
        { name: 'Themis', checked_at_ms: null, focus: null, active: false },
    ];
    render(home(success({ grid, counts, as_of_ms: AS_OF, genesis_duty })));
    expect(screen.getByRole('link', { name: /registrations/i }).textContent).toContain('0 open');
    expect(screen.getByRole('link', { name: /inspections/i }).textContent).toMatch(/count unavailable/i);
    expect(screen.getByText('Active')).toBeTruthy();
    expect(screen.getByText('On hold')).toBeTruthy();
    expect(screen.getByText('No check received')).toBeTruthy();
    act(() => { vi.advanceTimersByTime(1); });
    expect(screen.queryByText('Active')).toBeNull();
    expect(screen.getByText('Stale')).toBeTruthy();
});

it('shows the last priorities, treats malformed and duplicate checks as unknown and drops coverage on failure', () => {
    const report = { name: 'Sophia', checked_at_ms: AS_OF, focus: 'clock', active: true };
    const snapshot = (genesis_duty: unknown[]) => home(success({ grid, counts, as_of_ms: AS_OF, genesis_duty }));
    const { rerender } = render(snapshot([report, { ...report, name: 'Hermes', focus: 'support' }, { ...report, name: 'Themis', focus: 'inspections' }]));
    expect(screen.getByText('3 of 3 active')).toBeTruthy();
    for (const priority of ['Grid clock', 'Support', 'Inspections']) {
        expect(screen.getByText(new RegExp('Last check.*' + priority))).toBeTruthy();
    }
    rerender(snapshot([report, report, null, { ...report, name: 'Hermes', focus: 'approve' }]));
    expect(screen.queryByText('Active')).toBeNull();
    expect(screen.queryByText('No active agents')).toBeNull();
    rerender(snapshot([{ ...report, checked_at_ms: AS_OF + 1 }, { ...report, name: 'Hermes', focus: 'hold' }]));
    expect(screen.queryByText('Active')).toBeNull();
    rerender(snapshot([report]));
    expect(screen.getByText('Active')).toBeTruthy();
    rerender(home(failed));
    expect(screen.queryByText('Active')).toBeNull();
    for (const [href, name] of queues) expect(screen.getByRole('link', { name }).getAttribute('href')).toBe(href);
});

it('shows no active agents when all three report slots are empty, without adding an activation step', () => {
    const genesis_duty = ['Sophia', 'Hermes', 'Themis'].map(name => ({ name, checked_at_ms: null, focus: null, active: false }));
    render(home(success({ grid, counts, as_of_ms: AS_OF, genesis_duty })));
    expect(screen.getByText('No active agents')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    for (const [href, name] of queues) expect(screen.getByRole('link', { name }).getAttribute('href')).toBe(href);
});

it.each([-300_000, 300_000])('expires a cached recommendation on Grid time despite %i ms browser skew', async skew => {
    vi.setSystemTime(AS_OF + skew);
    const genesis_duty = [{ name: 'Hermes', checked_at_ms: AS_OF - 60_000, focus: 'support', active: true }];
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ grid, counts, as_of_ms: AS_OF, genesis_duty }));
    try {
        const result = await systemFetch(path);
        const first = render(home(result));
        expect(screen.getByText('Active')).toBeTruthy();
        first.unmount();
        act(() => { vi.advanceTimersByTime(119_999); });
        render(home(result));
        expect(screen.getByText('Active')).toBeTruthy();
        act(() => { vi.advanceTimersByTime(1); });
        expect(screen.getByText('Stale')).toBeTruthy();
        expect(screen.queryByText('Active')).toBeNull();
    } finally { fetch.mockRestore(); }
});

it('P-GOPS-02 ages any cached check by the elapsed time even with different device clocks', () => {
    const seed = Number(process.env.PBT_SEED ?? Math.floor(Math.random() * 2 ** 31));
    const numRuns = Number(process.env.PBT_RUNS ?? 1000);
    console.log(`[P-GOPS-02 dashboard] seed=${seed} runs=${numRuns}`);
    const { container, rerender } = render(home(undefined));
    fc.assert(fc.property(fc.integer({ min: -86_400_000, max: 86_400_000 }), fc.integer({ min: 0, max: 179_999 }),
        fc.integer({ min: 0, max: 240_000 }), (skew, age, elapsed) => {
            rerender(home(undefined));
            const start = AS_OF + skew;
            vi.setSystemTime(start + elapsed);
            const genesis_duty = [{ name: 'Themis', checked_at_ms: AS_OF - age, focus: 'idle', active: true }];
            const result = { ...success({ grid, counts, as_of_ms: AS_OF, genesis_duty }), overviewStartedMs: start };
            rerender(home(result));
            expect(container.textContent?.includes('1 of 3 active')).toBe(age + elapsed < 180_000);
        }), { seed, numRuns });
}, 60_000);

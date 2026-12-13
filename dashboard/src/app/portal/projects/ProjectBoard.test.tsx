import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import fc from 'fast-check';
import { useHumanAuthStore } from '@/lib/stores/human-auth-store';
import ProjectBoard from './ProjectBoard';
import { Comparison } from './Comparison';
import { example } from './energy';

afterEach(() => {
    cleanup();
    useHumanAuthStore.getState().clearUser();
    vi.unstubAllGlobals();
});

const off = { enabled: false, nextRun: null, lastRun: null, result: null };
const boundedOff = { ...off, endDate: null, scheduleRevision: null };
const finalDate = '2996-02-29';

function chooseFinalDate(value = finalDate) {
    fireEvent.change(screen.getByLabelText('Final date (UTC)'), { target: { value } });
}
const running = {
    enabled: true, nextRun: '2026-01-27T10:00:00Z', lastRun: '2026-01-20T10:00:00Z',
    result: { revisionId: 'v2', isSimulation: true, peaks: [16, 187], counts: [120, 120] },
};

function setup(owner: boolean, schedule: object = off, nousDid = '', verified: string[] = []) {
    const board = { id: 'project', owner, nousDid, revisionId: 'v2', savedAt: '2026-01-20' };
    const revisions = [true, false].map((complete, i) => ({
        ...example(complete), hash: 'private-hash', revisionId: i ? 'v1' : 'v2', savedAt: board.savedAt,
    }));
    const api = vi.fn().mockResolvedValueOnce(Response.json({ boards: [board], nous: verified }))
        .mockResolvedValueOnce(Response.json({ board, revisions, schedule, readers: owner ? ['did:reader'] : [] }));
    vi.stubGlobal('fetch', api);
    render(<ProjectBoard />);
    return api;
}

test('P-GBRD-01 private records are absent from static markup and disappear after a denied read', async () => {
    expect(renderToStaticMarkup(<ProjectBoard />)).not.toContain('private-hash');
    const api = setup(false);
    await screen.findByText('Week 2 peaked 3 hours later');
    expect(screen.queryByText('Grant read access')).toBeNull();
    expect(screen.queryByText('New revision')).toBeNull();
    expect(screen.getByText(/missing → 560 MW/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Revision history'), { target: { value: '1' } });
    expect(screen.getByText('Peak comparison pending')).toBeTruthy();
    api.mockResolvedValueOnce(new Response(null, { status: 404 }));
    fireEvent.click(screen.getByText('Refresh'));
    await screen.findByRole('alert');
    expect(screen.queryByText(/private-hash/)).toBeNull();
});

test('P-GBRD-02 stale writes include the exact parent and preserve the draft', async () => {
    const api = setup(true);
    fireEvent.click(await screen.findByText('New revision'));
    api.mockResolvedValueOnce(new Response(null, { status: 409 }));
    fireEvent.click(screen.getByText('Save revision'));
    await screen.findByText(/newer revision/);
    expect(JSON.parse(api.mock.calls[2][1].body)).toEqual({
        ...example(true), parentId: 'v2', id: 'project', nousDid: '',
    });
    expect(screen.getByText('Save revision')).toBeTruthy();
});

test('P-GBRD-01 revoke explicitly targets one reader', async () => {
    const api = setup(true);
    api.mockResolvedValueOnce(new Response(null, { status: 403 }));
    fireEvent.click(await screen.findByText('Revoke'));
    await waitFor(() => expect(api.mock.calls.length).toBe(3));
    expect(api.mock.calls[2][0]).toMatch(/project-boards\/project\/readers$/);
    expect(JSON.parse(api.mock.calls[2][1].body)).toEqual({ did: 'did:reader', grant: false });
    await screen.findByRole('alert');
});

test('P-GBRD-03 generated gaps always withhold the comparison in rendered output', () => {
    const seed = Number(process.env.PBT_SEED ?? Date.now() % 2147483647);
    const numRuns = Number(process.env.PBT_RUNS ?? 1000);
    console.info({ seed, numRuns });
    fc.assert(fc.property(fc.integer({ min: 0, max: 335 }), fc.boolean(), (slot, gap) => {
        const input = example(true);
        if (gap) input.values[slot] = null;
        const markup = renderToStaticMarkup(<Comparison data={input} />);
        expect(markup).toContain('Simulation');
        expect(markup.includes('Week 2 peaked 3 hours later')).toBe(!gap);
        expect(markup.includes('Peak comparison pending')).toBe(gap);
    }), { seed, numRuns });
});

test('P-GBRD-03 the example stays local until saved and can be corrected in a human-only draft', async () => {
    const api = vi.fn().mockResolvedValueOnce(Response.json({ boards: [], nous: [] }));
    vi.stubGlobal('fetch', api);
    render(<ProjectBoard />);
    fireEvent.click(await screen.findByText('Load simulated example'));
    expect(screen.getByText(/Week 2 · 167/)).toBeTruthy();
    fireEvent.click(screen.getByText(/Fill simulated gap/));
    expect(screen.getByText('Week 2 peaked 3 hours later')).toBeTruthy();
    expect(api.mock.calls).toHaveLength(1);
    api.mockRejectedValueOnce(new TypeError('offline'));
    fireEvent.click(screen.getByText('Create private board'));
    await screen.findByText(/Save unconfirmed/);
    expect(JSON.parse(api.mock.calls[1][1].body)).toEqual({ ...example(true), parentId: null, nousDid: '' });
});

test('P-GBRD-01 changing human session unmounts the previous private view before reloading', async () => {
    const api = setup(true);
    await screen.findByText(/private-hash/);
    api.mockResolvedValueOnce(Response.json({ boards: [], nous: [] }));
    act(() => useHumanAuthStore.getState().setUser({ did: 'did:other', eth_address: '' }));
    expect(screen.queryByText(/private-hash/)).toBeNull();
    await screen.findByText('Create private board');
    expect(screen.queryByText('Grant read access')).toBeNull();
});

test('P-GBRD-01 offline reads fail closed and allow retry', async () => {
    const api = setup(false);
    await screen.findByText(/private-hash/);
    api.mockRejectedValueOnce(new TypeError('offline'));
    fireEvent.click(screen.getByText('Refresh'));
    await screen.findByText(/Offline or unavailable/);
    expect(screen.queryByText(/private-hash/)).toBeNull();
    api.mockResolvedValueOnce(new Response(null, { status: 401 }));
    fireEvent.click(screen.getByText('Reload'));
    await screen.findByText(/Sign in to view/);
});

test('P-GBRD-03 EIA snapshot compares recorded peaks and loses attribution after editing a reading', async () => {
    const api = vi.fn().mockResolvedValueOnce(Response.json({ boards: [], nous: [] }));
    vi.stubGlobal('fetch', api);
    render(<ProjectBoard />);
    fireEvent.click(await screen.findByText('Load EIA data'));
    expect(screen.getByText('Historical EIA sample')).toBeTruthy();
    expect(screen.getByText('27985 MW')).toBeTruthy();
    expect(screen.getByText('26444 MW')).toBeTruthy();
    expect(screen.getByText('Week 2 peaked 3 hours earlier')).toBeTruthy();
    const readings = screen.getByLabelText(/Hourly readings · Paste CSV/) as HTMLTextAreaElement;
    fireEvent.change(readings, { target: { value: readings.value.replace('27985', '27986') } });
    expect(screen.getByText('User supplied')).toBeTruthy();
    expect(screen.queryByText('Historical EIA sample')).toBeNull();
    expect(api.mock.calls).toHaveLength(1);
});

const online = {
    series: 'CISO · EIA-930 demand (MW) · UTC hour ending',
    sourceUrl: 'https://www.eia.gov/electricity/gridmonitor/sixMonthFiles/EIA930_BALANCE_2026_Jul_Dec.csv',
    startUtc: '2026-11-27T00:00:00Z',
    values: Array.from({ length: 336 }, (_, i) => i + 1),
    isSimulation: false,
};

test('online EIA data stays separate from an edited draft until the owner applies and saves it', async () => {
    const api = setup(true);
    fireEvent.click(await screen.findByText('New revision'));
    let resolve!: (response: Response) => void;
    api.mockImplementationOnce(() => new Promise<Response>(response => { resolve = response; }));
    fireEvent.click(screen.getByText('Fetch latest EIA readings'));
    const series = screen.getByLabelText('Series') as HTMLInputElement;
    const question = screen.getByLabelText('Next question') as HTMLTextAreaElement;
    fireEvent.change(series, { target: { value: 'My draft' } });
    fireEvent.change(question, { target: { value: 'Does weekday demand shift?' } });
    await act(async () => { resolve(Response.json(online)); });
    expect(series.value).toBe('My draft');
    expect(api.mock.calls[2][0]).toBe('/api/energy/eia');
    expect(api.mock.calls).toHaveLength(3);
    expect(screen.getByText(/2026-11-27 through 2026-12-10/)).toBeTruthy();

    fireEvent.click(screen.getByText('Use EIA readings'));
    expect(series.value).toBe(online.series);
    expect(question.value).toBe('Does weekday demand shift?');
    expect(api.mock.calls).toHaveLength(3);
    api.mockResolvedValueOnce(new Response(null, { status: 409 }));
    fireEvent.click(screen.getByText('Save revision'));
    await screen.findByText(/newer revision/);
    expect(JSON.parse(api.mock.calls[3][1].body)).toEqual({
        ...online, nextQuestion: question.value, id: 'project', parentId: 'v2', nousDid: '',
    });
});

test('an unavailable or malformed online source leaves the new board draft intact', async () => {
    const api = vi.fn().mockResolvedValueOnce(Response.json({ boards: [], nous: [] }));
    vi.stubGlobal('fetch', api);
    render(<ProjectBoard />);
    fireEvent.click(await screen.findByText('Load simulated example'));
    const readings = screen.getByLabelText(/Hourly readings · Paste CSV/) as HTMLTextAreaElement;
    const original = readings.value;
    for (const response of [new Response(null, { status: 503 }), Response.json({ ...online, values: [1] })]) {
        api.mockResolvedValueOnce(response);
        fireEvent.click(screen.getByText('Fetch latest EIA readings'));
        await screen.findByText(/Could not load EIA readings/);
        expect(readings.value).toBe(original);
        expect(screen.queryByText('Use EIA readings')).toBeNull();
    }
    expect(api.mock.calls).toHaveLength(3);
});

test('P-GBRD-01 only the owner can keep a read-only last snapshot after a network failure', async () => {
    const api = setup(true);
    await screen.findByText(/private-hash/);
    api.mockRejectedValueOnce(new TypeError('offline'));
    fireEvent.click(screen.getByText('Refresh'));
    await screen.findByText(/Last saved snapshot/);
    expect(screen.getByText(/private-hash/)).toBeTruthy();
    expect((screen.getByText('New revision') as HTMLButtonElement).matches(':disabled')).toBe(true);
    api.mockResolvedValueOnce(new Response(null, { status: 401 }));
    fireEvent.click(screen.getByText('Reload'));
    await screen.findByText(/Sign in to view/);
    expect(screen.queryByText(/private-hash/)).toBeNull();
});

test('P-GREV-01 the owner starts and pauses a weekly review against the latest saved revision', async () => {
    const api = setup(true, boundedOff);
    const board = { id: 'project', owner: true, nousDid: '', revisionId: 'v2', savedAt: '2026-01-20' };
    const revisions = [{ ...example(true), revisionId: 'v2', savedAt: board.savedAt }];
    for (const enabled of [true, false]) {
        const schedule = {
            ...running, enabled, nextRun: enabled ? running.nextRun : null,
            endDate: finalDate, scheduleRevision: enabled ? 'started' : 'paused',
        };
        api.mockResolvedValueOnce(Response.json({})).mockResolvedValueOnce(Response.json({ boards: [board], nous: [] }))
            .mockResolvedValueOnce(Response.json({ board, revisions, schedule, readers: [] }));
        const button = await screen.findByRole('button', { name: enabled ? 'Start weekly review' : 'Pause weekly review' });
        if (enabled) {
            expect(button.matches(':disabled')).toBe(true);
            chooseFinalDate();
        }
        fireEvent.click(button);
        await screen.findByText(enabled ? 'Pause weekly review' : 'Start weekly review');
        const [url, options] = api.mock.calls.at(-3)!;
        expect(url).toMatch(/project-boards\/project\/schedule$/);
        expect(options.method).toBe('POST');
        expect(JSON.parse(options.body)).toEqual({
            enabled, revisionId: 'v2', scheduleRevision: enabled ? null : 'started',
            ...(enabled && { endDate: finalDate }),
        });
        expect(screen.getByText('Final date · ' + finalDate + ' UTC')).toBeTruthy();
        expect(!!screen.queryByText(/2026-01-27 10:00 UTC/)).toBe(enabled);
        expect(screen.getByText(/2026-01-20 10:00 UTC/)).toBeTruthy();
    }
});

test('P-GREV-01 readers see weekday results with absolute UTC times and no schedule controls', async () => {
    setup(false, running);
    await screen.findByText(/Weekday peak moved 3 hours later/);
    expect(screen.getByText(/Simulation · Weekdays/)).toBeTruthy();
    expect(screen.getByText('560 MW · 2026-01-12 19:00 UTC')).toBeTruthy();
    expect(screen.queryByText('Pause weekly review')).toBeNull();
});

test('P-GREV-01 old results never use current readings and past revisions have no schedule controls', async () => {
    setup(true, { ...running, result: { ...running.result, revisionId: 'v1' } });
    await screen.findByText(/earlier revision/);
    expect(screen.queryByText(/Weekday peak moved/)).toBeNull();
    fireEvent.change(screen.getByLabelText('Revision history'), { target: { value: '1' } });
    expect(screen.queryByText('Pause weekly review')).toBeNull();
});

test('P-GREV-01 a stale schedule update requires a reload before trying again', async () => {
    const api = setup(true, { ...boundedOff, endDate: finalDate, scheduleRevision: 'finished' });
    api.mockResolvedValueOnce(new Response(null, { status: 409 }));
    const start = await screen.findByRole('button', { name: 'Start weekly review' });
    chooseFinalDate();
    fireEvent.click(start);
    expect(JSON.parse(api.mock.calls[2][1].body)).toEqual({
        enabled: true, revisionId: 'v2', endDate: finalDate, scheduleRevision: 'finished',
    });
    await screen.findByText(/Schedule unchanged/);
    expect(screen.getByText('Start weekly review').matches(':disabled')).toBe(true);
});

test('P-GREV-02 missing weekday readings suppress the shift', async () => {
    setup(false, { ...running, result: { ...running.result, counts: [120, 119], peaks: [16, null] } });
    await screen.findByText(/119\/120 weekday hours/);
    expect(screen.queryByText(/Weekday peak moved/)).toBeNull();
});

test('only the owner with a currently verified project Nous can start EIA research', async () => {
    const did = 'did:noesis:nous:researcher';
    const api = setup(true, boundedOff, did, [did]);
    api.mockResolvedValueOnce(new Response(null, { status: 409 }));
    const start = await screen.findByRole('button', { name: 'Start Nous EIA research' });
    chooseFinalDate('2025-12-12');
    expect(start.matches(':disabled')).toBe(true);
    chooseFinalDate();
    fireEvent.click(start);
    expect(JSON.parse(api.mock.calls[2][1].body)).toEqual({
        enabled: true, mode: 'nous_eia', revisionId: 'v2', endDate: finalDate, scheduleRevision: null,
    });
    await screen.findByRole('alert');
});

test('readers can see who runs the review without changing the schedule', async () => {
    const did = 'did:noesis:nous:researcher';
    setup(false, { ...running, mode: 'nous_eia' }, did, []);
    await screen.findByText(/assigned Nous fetches/);
    expect(screen.queryByRole('button', { name: 'Start Nous EIA research' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Pause weekly review' })).toBeNull();
});

test('an unverified project Nous cannot be granted automated saves from Projects', async () => {
    setup(true, boundedOff, 'did:noesis:nous:unverified');
    await screen.findByRole('button', { name: 'Start weekly review' });
    expect(screen.queryByRole('button', { name: 'Start Nous EIA research' })).toBeNull();
});

test.each([off, { ...off, endDate: null }, { ...off, scheduleRevision: null }])(
'an older Grid without the complete schedule contract does not offer new weekly schedules (%j)', async schedule => {
    const did = 'did:noesis:nous:researcher';
    const api = setup(true, schedule, did, [did]);
    await screen.findByText(/needs an update before you can start/);
    expect(screen.queryByLabelText('Final date (UTC)')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Start weekly review' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Start Nous EIA research' })).toBeNull();
    expect(api).toHaveBeenCalledTimes(2);
});

test('the owner can still pause an unbounded review on an older Grid', async () => {
    const api = setup(true, running);
    api.mockResolvedValueOnce(new Response(null, { status: 409 }));
    fireEvent.click(await screen.findByRole('button', { name: 'Pause weekly review' }));
    expect(JSON.parse(api.mock.calls[2][1].body)).toEqual({ enabled: false, revisionId: 'v2' });
    await screen.findByRole('alert');
});

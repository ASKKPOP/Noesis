/** The Portal administrator's inspection page (D-MONEY-12; audit C2, P-INSPNOTE-01). */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import fc from 'fast-check';
import InspectionsPage from './InspectionsView';
import { createInspectionsStore } from '@/lib/stores/inspections-store';
import { canSendVerdict } from '@/lib/api/inspections';

function jsonResp(body: unknown, status = 200): Response {
    return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}
const JOB = { contract_id: 'c-1234567890', winner_did: 'did:noesis:nous:builder', parcel_id: 'genesis:infrastructure:0002', structure_name: 'Plant', title: 'Power plant', spec: 'A plant', function_type: 'power_plant', important_reason: 'energy_safety', budget_wei: '300' };
const PASSED = { verdict: 'pass', fired: false, hall_built: true, paid_wei: '200', paid_to_debts_wei: '50', paid_to_worker_wei: '150' };

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('InspectionsPage', () => {
    it('lists an important job with why it is important, linking its contract and its Nous', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => jsonResp({ jobs: [JOB], count: 1 })));
        render(<InspectionsPage store={createInspectionsStore()} />);
        const row = await screen.findByTestId('inspect-c-1234567890');
        expect(row.textContent).toContain('Plant');
        expect(row.textContent).toContain('Energy or safety part');
        expect(within(row).getByRole('link', { name: /Contract/ }).getAttribute('href')).toBe('/system/grid/works?q=c-1234567890');
        expect(within(row).getByRole('link', { name: /Nous/ }).getAttribute('href')).toBe('/system/grid/nous/did%3Anoesis%3Anous%3Abuilder');
    });

    it('a pass needs no note and sends {verdict, note}', async () => {
        const fetchMock = vi.fn(async (_u: string, init?: RequestInit) =>
            init?.method === 'POST'
                ? jsonResp(PASSED)
                : jsonResp({ jobs: fetchMock.mock.calls.some((c) => c[1]?.method === 'POST') ? [] : [JOB], count: 1 }));
        vi.stubGlobal('fetch', fetchMock);
        render(<InspectionsPage store={createInspectionsStore()} />);
        const pass = await screen.findByRole('button', { name: 'Pass' });
        expect((pass as HTMLButtonElement).disabled).toBe(false);
        expect((screen.getByRole('button', { name: 'Fail' }) as HTMLButtonElement).disabled).toBe(true);
        fireEvent.click(pass);
        await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Paid 200 wei'));
        const post = fetchMock.mock.calls.find((c) => c[1]?.method === 'POST')!;
        expect(post[0]).toMatch(/portal-manager\/inspections\/c-1234567890$/);
        expect(JSON.parse(post[1]!.body as string)).toEqual({ verdict: 'pass', note: '' });
    });

    it('a fail needs a note', async () => {
        const fetchMock = vi.fn(async (_u: string, init?: RequestInit) =>
            init?.method === 'POST'
                ? jsonResp({ ...PASSED, verdict: 'fail', fired: true, hall_built: false })
                : jsonResp({ jobs: [JOB], count: 1 }));
        vi.stubGlobal('fetch', fetchMock);
        render(<InspectionsPage store={createInspectionsStore()} />);
        const fail = await screen.findByRole('button', { name: 'Fail' });
        fireEvent.change(screen.getByLabelText('Inspection note'), { target: { value: '   ' } });
        expect((fail as HTMLButtonElement).disabled).toBe(true);
        fireEvent.change(screen.getByLabelText('Inspection note'), { target: { value: 'Radiators missing' } });
        expect((fail as HTMLButtonElement).disabled).toBe(false);
        fireEvent.click(fail);
        await waitFor(() => expect(fetchMock.mock.calls.some((c) => c[1]?.method === 'POST')).toBe(true));
        const post = fetchMock.mock.calls.find((c) => c[1]?.method === 'POST')!;
        expect(JSON.parse(post[1]!.body as string)).toEqual({ verdict: 'fail', note: 'Radiators missing' });
    });

    it('a non-administrator sees why they cannot inspect', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => jsonResp({ error: 'not_operator' }, 403)));
        render(<InspectionsPage store={createInspectionsStore()} />);
        expect((await screen.findByRole('alert')).textContent).toContain('Only a Portal administrator');
    });

    it('P-INSPNOTE-01: the buttons follow the Grid rule for every note', () => {
        const seed = Number(process.env.PBT_SEED ?? 101);
        fc.assert(fc.property(fc.string({ maxLength: 520 }), (note) => {
            expect(canSendVerdict('pass', note)).toBe(note.length <= 500);
            expect(canSendVerdict('fail', note)).toBe(note.length <= 500 && note.trim().length > 0);
        }), { seed, numRuns: 2000 });
    });
});

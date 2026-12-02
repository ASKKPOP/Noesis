/** The Portal administrator's inspection page (D-MONEY-12). */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import InspectionsPage from './InspectionsView';
import { createInspectionsStore } from '@/lib/stores/inspections-store';

function jsonResp(body: unknown, status = 200): Response {
    return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}
const JOB = { contract_id: 'c-1', parcel_id: 'genesis:infrastructure:0002', structure_name: 'Plant', title: 'Power plant', spec: 'A plant', function_type: 'power_plant', important_reason: 'energy_safety', budget_wei: '300' };

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('InspectionsPage', () => {
    it('lists an important job with why it is important', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => jsonResp({ jobs: [JOB], count: 1 })));
        render(<InspectionsPage store={createInspectionsStore()} />);
        const row = await screen.findByTestId('inspect-c-1');
        expect(row.textContent).toContain('Plant');
        expect(row.textContent).toContain('Energy or safety part');
    });

    it('a pass needs a note and sends {verdict, note}', async () => {
        const fetchMock = vi.fn(async (_u: string, init?: RequestInit) =>
            init?.method === 'POST'
                ? jsonResp({ verdict: 'pass', fired: false, hall_built: true, paid_wei: '200', paid_to_debts_wei: '50', paid_to_worker_wei: '150' })
                : jsonResp({ jobs: fetchMock.mock.calls.some((c) => c[1]?.method === 'POST') ? [] : [JOB], count: 1 }));
        vi.stubGlobal('fetch', fetchMock);
        render(<InspectionsPage store={createInspectionsStore()} />);
        const pass = await screen.findByRole('button', { name: 'Pass' });
        expect((pass as HTMLButtonElement).disabled).toBe(true);
        fireEvent.change(screen.getByLabelText('Inspection note'), { target: { value: 'Switchgear and radiators checked' } });
        fireEvent.click(screen.getByRole('button', { name: 'Pass' }));
        await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Paid 200 wei'));
        const post = fetchMock.mock.calls.find((c) => c[1]?.method === 'POST')!;
        expect(post[0]).toMatch(/portal-manager\/inspections\/c-1$/);
        expect(JSON.parse(post[1]!.body as string)).toEqual({ verdict: 'pass', note: 'Switchgear and radiators checked' });
    });

    it('a non-administrator sees why they cannot inspect', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => jsonResp({ error: 'not_operator' }, 403)));
        render(<InspectionsPage store={createInspectionsStore()} />);
        expect((await screen.findByRole('alert')).textContent).toContain('Only a Portal administrator');
    });
});

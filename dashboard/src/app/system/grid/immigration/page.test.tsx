/** /system/grid/immigration — border mode, passes, refusals. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import { AS_OF, installGrid, part, renderPage } from '@/test/system-grid';
import GridImmigrationPage from './page';

afterEach(() => vi.unstubAllGlobals());

describe('Immigration', () => {
    it('shows the mode, the visitors, each pass\'s state, and a refusal opens in full', async () => {
        installGrid({
            '/api/v1/grid-manager/immigration': {
                status: 200, body: {
                    mode: 'enforce', visitors_present: 4,
                    passes: part([
                        { pass_id: 'p1', did_hash: 'aa', basis: 'visit', issued_at_ms: AS_OF, expires_at_ms: AS_OF + 1, revoked_at_ms: null, live: true },
                        { pass_id: 'p2', did_hash: 'bb', basis: 'visit', issued_at_ms: AS_OF, expires_at_ms: AS_OF, revoked_at_ms: AS_OF, live: false },
                    ]),
                    refusals: part([{ id: 9, event_type: 'immigration.pass_refused', actor_did: 'did:noesis:human:z', target_did: null, payload: { reason: 'no_pass' }, created_at_ms: AS_OF, tick: null }]),
                    as_of_ms: AS_OF,
                },
            },
        });
        renderPage(<GridImmigrationPage />);
        expect(await screen.findByText('enforce')).toBeTruthy();
        expect(screen.getByText('4')).toBeTruthy();
        expect(screen.getByText('Live')).toBeTruthy();
        expect(screen.getByText('Revoked')).toBeTruthy();
        fireEvent.click(screen.getByText('immigration.pass_refused'));
        expect(screen.getByTestId('audit-payload').textContent).toContain('no_pass');
    });
});

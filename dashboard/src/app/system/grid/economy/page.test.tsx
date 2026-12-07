/** /system/grid/economy — treasury, dues, trades. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { AS_OF, installGrid, renderPage } from '@/test/system-grid';
import GridEconomyPage from './page';

afterEach(() => vi.unstubAllGlobals());

describe('Economy', () => {
    it('shows the treasury, the tax rate, the dues by status and the trades', async () => {
        installGrid({
            '/api/v1/grid-manager/economy': {
                status: 200, body: {
                    economy: { treasury: { balance_wei: '1234567', last_updated_tick: 90, irs_rate_percent: 5 }, dues: { paid: { count: 3, amount_wei: '60' } }, trades_settled: 11 },
                    as_of_ms: AS_OF,
                },
            },
        });
        renderPage(<GridEconomyPage />);
        expect(await screen.findByText('1,234,567 wei')).toBeTruthy();
        expect(screen.getByText('5%')).toBeTruthy();
        expect(screen.getByText('paid')).toBeTruthy();
        expect(screen.getByText('60 wei')).toBeTruthy();
        expect(screen.getByText('11')).toBeTruthy();
    });

    it('says so when this Grid keeps no economy', async () => {
        installGrid({ '/api/v1/grid-manager/economy': { status: 200, body: { economy: null, available: false, as_of_ms: AS_OF } } });
        renderPage(<GridEconomyPage />);
        expect(await screen.findByText('This Grid does not keep its economy here')).toBeTruthy();
    });

    it('offers a retry on a refusal', async () => {
        installGrid({ '/api/v1/grid-manager/economy': { status: 503, body: { error: 'down' } } });
        renderPage(<GridEconomyPage />);
        expect(await screen.findByRole('button', { name: 'Try again' })).toBeTruthy();
    });
});

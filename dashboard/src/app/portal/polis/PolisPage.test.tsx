/**
 * Unified Genesis Polis page tests (/portal/polis — Bills, Laws in force, Proposals).
 */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

vi.mock('@/lib/border-cookies', () => ({ borderCookieHeaders: async () => ({ Cookie: 'noesis_pass=p1' }) }));

import PolisPage from './page';
import { resolvePolisTab } from './tab';

function stubGrid(routes: Record<string, { status: number; body: unknown }>) {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
        const path = new URL(String(url), 'http://localhost:8080').pathname;
        const r = routes[path] ?? { status: 404, body: { error: 'not_found' } };
        return new Response(JSON.stringify(r.body), {
            status: r.status,
            headers: { 'content-type': 'application/json' },
        });
    }));
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('PolisPage — unified Bills, Laws in force & Proposals', () => {
    it('resolves unknown or missing tab query to bills', () => {
        expect(resolvePolisTab(undefined)).toBe('bills');
        expect(resolvePolisTab('other')).toBe('bills');
        expect(resolvePolisTab('laws')).toBe('laws');
        expect(resolvePolisTab('proposals')).toBe('proposals');
    });

    it('renders active laws on ?tab=laws via parseLaws', async () => {
        stubGrid({
            '/api/v1/governance/laws': {
                status: 200,
                body: {
                    laws: [{
                        id: 'law-1',
                        title: 'Clean Corridor Act',
                        description: 'Keep ring corridors unobstructed.',
                        severity: 'civic',
                        ruleLogic: {
                            condition: { field: 'event_type', op: 'eq', value: 'trade.settled' },
                            action: 'require_review',
                            sanction_on_violation: 'warn',
                        },
                    }],
                },
            },
        });
        render(await PolisPage({ searchParams: Promise.resolve({ tab: 'laws' }) }));
        expect(screen.getByText('Clean Corridor Act')).toBeTruthy();
        expect(screen.getByText('Keep ring corridors unobstructed.')).toBeTruthy();
        expect(screen.getByRole('link', { name: 'Laws in force' }).getAttribute('aria-current')).toBe('page');
    });

    it('renders aggregate proposal summaries on ?tab=proposals without ballot/body leaks', async () => {
        stubGrid({
            '/api/v1/governance/proposals': {
                status: 200,
                body: {
                    proposals: [{
                        proposal_id: 'prop-42',
                        status: 'tallied',
                        opened_at_tick: 100,
                        deadline_tick: 220,
                        commit_count: 5,
                        reveal_count: 5,
                        outcome: 'passed',
                    }],
                },
            },
        });
        render(await PolisPage({ searchParams: Promise.resolve({ tab: 'proposals' }) }));
        expect(screen.getByText('prop-42')).toBeTruthy();
        expect(screen.getByText(/tallied · passed/i)).toBeTruthy();
        expect(screen.getByText('5 committed')).toBeTruthy();
        expect(screen.getByRole('link', { name: 'Proposals' }).getAttribute('aria-current')).toBe('page');
    });

    it('renders InsideGridNotice when the border refuses ?tab=laws or ?tab=proposals', async () => {
        const refusal = { status: 401, body: { error: 'immigration_required', border: '/api/v1/immigration/admit' } };
        stubGrid({ '/api/v1/governance/laws': refusal, '/api/v1/governance/proposals': refusal });
        render(await PolisPage({ searchParams: Promise.resolve({ tab: 'laws' }) }));
        expect(screen.getByTestId('inside-grid-notice')).toBeTruthy();
        cleanup();
        render(await PolisPage({ searchParams: Promise.resolve({ tab: 'proposals' }) }));
        expect(screen.getByTestId('inside-grid-notice')).toBeTruthy();
    });
});

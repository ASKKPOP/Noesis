import { afterEach, describe, expect, it, vi } from 'vitest';
import fc from 'fast-check';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import FirstGoalPage from './page';

afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

function edit(field: string, value: string) {
    fireEvent.change(screen.getByLabelText(field), { target: { value } });
}

function field(fieldName: string) {
    return screen.getByLabelText<HTMLInputElement | HTMLTextAreaElement>(fieldName).value;
}

function readDownload(anchor: HTMLAnchorElement) {
    const prefix = 'data:text/markdown;charset=utf-8,';
    expect(anchor.href.startsWith(prefix)).toBe(true);
    return decodeURIComponent(anchor.href.slice(prefix.length));
}

describe('Genesis goal starter editor', () => {
    it('lets a visitor prepare all five starter plans without signing in', () => {
        render(<FirstGoalPage />);
        expect(screen.getByRole('heading', { name: 'Plan your first goal' })).toBeTruthy();
        for (const [id, label] of [
            ['game', '3D game'], ['ai', 'AI'], ['energy', 'Energy'],
            ['biotechnology', 'Biotechnology'], ['economy', 'Economy'],
        ]) {
            expect(screen.getByRole('option', { name: label })).toBeTruthy();
            edit('Starter template', id);
            expect(field('Title')).not.toBe('');
            expect(field('Plan')).not.toBe('');
            expect(field('Schedule')).not.toBe('');
        }
    });

    it('keeps edits in the selected draft and restores them when switching back', () => {
        render(<FirstGoalPage />);
        edit('Title', 'My workshop puzzle');
        edit('Schedule', 'Monday at 17:00');
        edit('Starter template', 'energy');
        expect(field('Title')).not.toBe('My workshop puzzle');
        edit('Title', 'My electricity study');
        edit('Starter template', 'game');
        expect(field('Title')).toBe('My workshop puzzle');
        expect(field('Schedule')).toBe('Monday at 17:00');
        edit('Starter template', 'energy');
        expect(field('Title')).toBe('My electricity study');
    });

    it('exports the current edits in a Markdown file only after an explicit download', () => {
        let markdown = '';
        const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
            expect(this.download).toBe('genesis-energy-goal.md');
            markdown = readDownload(this);
        });
        const fetch = vi.fn();
        vi.stubGlobal('fetch', fetch);
        render(<FirstGoalPage />);
        edit('Starter template', 'energy');
        edit('Question', 'Did weekday demand peak earlier?');
        edit('Plan', 'Compare both sets of readings.');
        edit('Schedule', 'Tuesday 10:30');
        edit('Time zone', 'Europe/London');
        edit('Finish when', 'Both results point to a source.');
        expect(click).not.toHaveBeenCalled();

        fireEvent.click(screen.getByRole('button', { name: 'Download draft' }));

        expect(click).toHaveBeenCalledTimes(1);
        for (const text of [
            'Did weekday demand peak earlier?', 'Compare both sets of readings.', 'Tuesday 10:30',
            'Europe/London', 'Both results point to a source.', 'https://www.eia.gov/',
        ]) expect(markdown).toContain(text);
        expect(fetch).not.toHaveBeenCalled();
        expect(screen.getByRole('link', { name: 'Get Nous for Mac' }).getAttribute('href')).toBe('/portal/download');
    });
    it('copies only the selected draft after an explicit action', async () => {
        const writeText = vi.fn().mockResolvedValue(undefined);
        vi.stubGlobal('navigator', Object.create(window.navigator, { clipboard: { value: { writeText } } }));
        render(<FirstGoalPage />);
        edit('Starter template', 'energy');
        edit('Question', 'Compare weekdays only.');
        expect(writeText).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: 'Copy draft' }));
        await screen.findByText('Draft copied to the clipboard.');
        expect(writeText).toHaveBeenCalledWith(expect.stringContaining('Compare weekdays only.'));
        expect(writeText).toHaveBeenCalledWith(expect.stringContaining('https://www.eia.gov/'));
    });

    it('P-START-01 preserves and exports the active draft after generated switches', () => {
        const seed = Number(process.env.STARTER_UI_SEED ?? '24101');
        const ids = ['game', 'ai', 'energy', 'biotechnology', 'economy'] as const;
        let markdown = '';
        let filename = '';
        vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
            filename = this.download;
            markdown = readDownload(this);
        });

        const starters = fc.uniqueArray(fc.constantFrom(...ids), { minLength: 2, maxLength: 2 });
        fc.assert(fc.property(starters, fc.nat(), (ids, suffix) => {
            const [first, second] = ids;
            const title = `Private draft ${suffix}`;
            render(<FirstGoalPage />);
            try {
                edit('Starter template', first);
                edit('Title', title);
                edit('Schedule', `Friday plan ${suffix}`);
                edit('Starter template', second);
                edit('Title', `Other draft ${suffix}`);
                edit('Starter template', first);
                expect(field('Title')).toBe(title);
                const source = document.querySelector<HTMLAnchorElement>('a[href^="https://"]')?.href;
                expect(source).toBeTruthy();
                fireEvent.click(screen.getByRole('button', { name: 'Download draft' }));
                expect(filename).toBe(`genesis-${first}-goal.md`);
                expect(markdown).toContain(title);
                expect(markdown).toContain(`Friday plan ${suffix}`);
                expect(markdown).toContain(source);
                expect(markdown).not.toContain(`Other draft ${suffix}`);
            } finally {
                cleanup();
            }
        }), { seed, numRuns: 1000 });
        console.info(`P-START-01 UI seed ${seed}, 1000 switch sequences`);
    }, 100_000);

});

import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { DataTable, Pagination } from './DataTable';

type Row = { id: string; name: string; n: number };
const ROWS: Row[] = [{ id: 'a', name: 'Beta', n: 2 }, { id: 'b', name: 'Alpha', n: 3 }, { id: 'c', name: 'Gamma', n: 1 }];
const names = () => within(screen.getByRole('table')).getAllByRole('row').slice(1).map((r) => r.querySelector('td')?.textContent);

afterEach(cleanup);

describe('DataTable', () => {
    it('sorts by a sortable column: up, down, then back to the given order', () => {
        render(<DataTable<Row> rows={ROWS} rowKey={(r) => r.id} columns={[
            { key: 'name', header: 'Name', render: (r) => r.name, sortValue: (r) => r.name },
            { key: 'n', header: 'N', render: (r) => r.n },
        ]} />);
        expect(names()).toEqual(['Beta', 'Alpha', 'Gamma']);
        const sort = screen.getByRole('button', { name: 'Name' });
        fireEvent.click(sort);
        expect(names()).toEqual(['Alpha', 'Beta', 'Gamma']);
        fireEvent.click(sort);
        expect(names()).toEqual(['Gamma', 'Beta', 'Alpha']);
        fireEvent.click(sort);
        expect(names()).toEqual(['Beta', 'Alpha', 'Gamma']);
        expect(screen.queryByRole('button', { name: 'N' })).toBeNull();
    });

    it('labels each cell with its column for the phone card layout, and shows the empty state', () => {
        const { rerender } = render(<DataTable<Row> rows={ROWS} rowKey={(r) => r.id} columns={[{ key: 'name', header: 'Name', render: (r) => r.name }]} />);
        expect(screen.getAllByRole('cell')[0].getAttribute('data-label')).toBe('Name');
        rerender(<DataTable<Row> rows={[]} rowKey={(r) => r.id} empty={<p>none here</p>} columns={[{ key: 'name', header: 'Name', render: (r) => r.name }]} />);
        expect(screen.getByText('none here')).toBeTruthy();
        expect(screen.queryByRole('table')).toBeNull();
    });
});

describe('Pagination', () => {
    it('hides for one page and moves by the limit', () => {
        const seen: number[] = [];
        const { rerender, container } = render(<Pagination total={10} limit={20} offset={0} onChange={(o) => seen.push(o)} />);
        expect(container.textContent).toBe('');
        rerender(<Pagination total={45} limit={20} offset={20} onChange={(o) => seen.push(o)} />);
        expect(screen.getByText('21–40 of 45')).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
        fireEvent.click(screen.getByRole('button', { name: 'Previous page' }));
        expect(seen).toEqual([40, 0]);
    });
});

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import WorkshopPage from './page';

vi.mock('./WorkshopScene', () => ({ default: () => <div aria-hidden="true" /> }));
afterEach(cleanup);

it('lets a visitor solve, reset and replay without WebGL', () => {
    render(<WorkshopPage />);
    const status = screen.getByRole('status');
    const reset = screen.getByRole('button', { name: 'Reset puzzle' });
    expect(status.textContent).toBe('Lamp dark');
    for (let play = 0; play < 2; play++) {
        fireEvent.click(screen.getByRole('button', { name: 'Turn mirror A' }));
        fireEvent.click(screen.getByRole('button', { name: 'Turn mirror B' }));
        expect(status.textContent).toBe('Lamp dark');
        fireEvent.click(screen.getByRole('button', { name: 'Turn mirror C' }));
        expect(status.textContent).toBe('Workshop lit');
        expect(screen.getByRole('cell', { name: /Lamp, in beam/i })).toBeTruthy();
        fireEvent.click(reset);
        expect(status.textContent).toBe('Lamp dark');
    }
});

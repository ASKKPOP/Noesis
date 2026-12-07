import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { SideDrawer } from './SideDrawer';

afterEach(cleanup);

function Harness({ onClose }: { onClose?: () => void }) {
    const [open, setOpen] = useState(false);
    return (
        <>
            <button type="button" onClick={() => setOpen(true)}>open</button>
            <SideDrawer open={open} onClose={() => { onClose?.(); setOpen(false); }} title="Sheet"
                footer={<button type="button">last</button>}>
                <a href="#x">middle</a>
            </SideDrawer>
        </>
    );
}

describe('dialog focus', () => {
    it('moves focus in, wraps Tab both ways, closes on Esc and gives focus back', () => {
        const onClose = vi.fn();
        render(<Harness onClose={onClose} />);
        const opener = screen.getByRole('button', { name: 'open' });
        opener.focus();
        fireEvent.click(opener);
        const dialog = screen.getByRole('dialog', { name: 'Sheet' });
        const close = screen.getByRole('button', { name: 'Close' });
        const last = screen.getByRole('button', { name: 'last' });
        expect(document.activeElement).toBe(close);
        expect(opener.closest('body > *')?.getAttribute('aria-hidden')).toBe('true');
        fireEvent.keyDown(close, { key: 'Tab', shiftKey: true });
        expect(document.activeElement).toBe(last);
        fireEvent.keyDown(last, { key: 'Tab' });
        expect(document.activeElement).toBe(close);
        fireEvent.keyDown(dialog, { key: 'Escape' });
        expect(onClose).toHaveBeenCalledOnce();
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(document.activeElement).toBe(opener);
        expect(opener.closest('body > *')?.hasAttribute('aria-hidden')).toBe(false);
    });
});

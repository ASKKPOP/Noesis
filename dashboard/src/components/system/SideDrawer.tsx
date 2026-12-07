'use client';

/**
 * A right-side sheet (help, notifications, a row's detail). Rendered into document.body so the
 * sticky top bar cannot clip it; closes on Esc and on a click outside; keeps focus inside.
 */
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useFocusTrap } from './use-focus-trap';

export interface SideDrawerProps {
    open: boolean;
    onClose: () => void;
    title: string;
    /** Pixels; never wider than the screen. Default 460. */
    width?: number;
    children: ReactNode;
    footer?: ReactNode;
    /** Controls beside the close button. */
    headerActions?: ReactNode;
}

export function SideDrawer({ open, onClose, title, width = 460, children, footer, headerActions }: SideDrawerProps) {
    const trap = useFocusTrap<HTMLElement>(onClose);

    if (!open) return null;
    return createPortal(
        <div className="system-theme fixed inset-0 z-50" style={{ background: 'rgba(15,15,15,0.35)' }} onClick={onClose}>
            <aside ref={trap.ref} onKeyDown={trap.onKeyDown} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}
                className="absolute right-0 top-0 flex h-full flex-col bg-white shadow-xl outline-none"
                style={{ width, maxWidth: '100%' }} onClick={(e) => e.stopPropagation()}>
                <header className="flex shrink-0 items-center border-b px-5 py-4" style={{ borderColor: 'var(--sys-border)' }}>
                    <h2 className="flex-1 truncate text-base font-semibold" style={{ color: 'var(--sys-text)' }}>{title}</h2>
                    {headerActions ? <div className="mr-2 flex items-center gap-2">{headerActions}</div> : null}
                    <button type="button" onClick={onClose} aria-label="Close" className="rounded p-1 hover:bg-zinc-100">
                        <X size={16} />
                    </button>
                </header>
                <div className="flex flex-1 flex-col overflow-y-auto">{children}</div>
                {footer ? (
                    <footer className="shrink-0 border-t px-5 py-3" style={{ borderColor: 'var(--sys-border)' }}>{footer}</footer>
                ) : null}
            </aside>
        </div>,
        document.body,
    );
}

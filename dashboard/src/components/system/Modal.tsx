'use client';

/** A centred dialog for a confirmation or a short form. Esc and a click outside close it. */
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useFocusTrap } from './use-focus-trap';

export interface ModalProps {
    open: boolean;
    onClose: () => void;
    title: string;
    children: ReactNode;
    /** The buttons, right-aligned under the body. */
    footer?: ReactNode;
    /** Pixels; default 480. */
    width?: number;
}

export function Modal({ open, onClose, title, children, footer, width = 480 }: ModalProps) {
    const trap = useFocusTrap<HTMLDivElement>(onClose);

    if (!open) return null;
    return createPortal(
        <div className="system-theme fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(15,15,15,0.35)' }} onClick={onClose}>
            <div ref={trap.ref} onKeyDown={trap.onKeyDown} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}
                className="flex max-h-full w-full flex-col rounded-[var(--sys-radius)] bg-white shadow-xl outline-none"
                style={{ maxWidth: width }} onClick={(e) => e.stopPropagation()}>
                <header className="flex items-center border-b px-5 py-4" style={{ borderColor: 'var(--sys-border)' }}>
                    <h2 className="flex-1 text-base font-semibold" style={{ color: 'var(--sys-text)' }}>{title}</h2>
                    <button type="button" onClick={onClose} aria-label="Close" className="rounded p-1 hover:bg-zinc-100"><X size={16} /></button>
                </header>
                <div className="overflow-y-auto px-5 py-4 text-sm" style={{ color: 'var(--sys-text-2)' }}>{children}</div>
                {footer ? <footer className="flex justify-end gap-2 border-t px-5 py-3" style={{ borderColor: 'var(--sys-border)' }}>{footer}</footer> : null}
            </div>
        </div>,
        document.body,
    );
}

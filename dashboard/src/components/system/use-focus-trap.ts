'use client';

/**
 * Focus for the admin site's drawers and dialogs (after the EMR's useFocusTrap): focus moves in
 * when it opens, Tab and Shift+Tab stay inside, Esc closes, the page behind is hidden from
 * assistive tech, and focus goes back to the control that opened it when it closes.
 *
 * Spread the result on the dialog element, which a caller renders only while open: the ref runs
 * when it mounts and its cleanup when it unmounts; the keys are handled on the dialog itself, where
 * focus stays.
 */
import { useCallback, type KeyboardEvent } from 'react';

const FOCUSABLE = [
    'a[href]', 'button:not([disabled])', "input:not([disabled]):not([type='hidden'])",
    'select:not([disabled])', 'textarea:not([disabled])', "[tabindex]:not([tabindex='-1'])",
].join(',');

const stops = (root: HTMLElement): HTMLElement[] => Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE));

/** Focus in, the page behind hidden; the cleanup undoes both. */
function enter(dialog: HTMLElement): () => void {
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    (stops(dialog)[0] ?? dialog).focus();
    const container = dialog.closest('body > *') ?? dialog;
    const hidden: HTMLElement[] = [];
    for (const node of Array.from(document.body.children)) {
        if (node === container || !(node instanceof HTMLElement) || node.hasAttribute('aria-hidden')) continue;
        node.setAttribute('aria-hidden', 'true');
        hidden.push(node);
    }
    return () => {
        for (const node of hidden) node.removeAttribute('aria-hidden');
        before?.focus?.();
    };
}

export function useFocusTrap<T extends HTMLElement>(onClose: () => void): {
    ref: (dialog: T | null) => (() => void) | undefined;
    onKeyDown: (e: KeyboardEvent<T>) => void;
} {
    const ref = useCallback((dialog: T | null) => (dialog ? enter(dialog) : undefined), []);
    function onKeyDown(e: KeyboardEvent<T>) {
        if (e.key === 'Escape') { e.stopPropagation(); onClose(); return; }
        if (e.key !== 'Tab') return;
        const dialog = e.currentTarget;
        const s = stops(dialog);
        if (s.length === 0) { e.preventDefault(); dialog.focus(); return; }
        const first = s[0], last = s[s.length - 1], active = document.activeElement;
        if (e.shiftKey && (active === first || active === dialog)) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus(); }
    }
    return { ref, onKeyDown };
}

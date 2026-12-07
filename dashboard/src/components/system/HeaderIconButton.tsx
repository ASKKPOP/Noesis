'use client';

import { forwardRef } from 'react';
import type { LucideIcon } from 'lucide-react';

export interface HeaderIconButtonProps {
    icon: LucideIcon;
    label: string;
    active?: boolean;
    /** A red count on the corner; hidden at 0. */
    badge?: number;
    onClick?: () => void;
}

/** A 36px icon button in the top bar (18px icon), after the EMR header. */
export const HeaderIconButton = forwardRef<HTMLButtonElement, HeaderIconButtonProps>(function HeaderIconButton(
    { icon: Icon, label, active, badge, onClick }, ref,
) {
    return (
        <button ref={ref} type="button" onClick={onClick} aria-label={label} aria-pressed={active} title={label}
            className={`relative inline-flex h-9 w-9 items-center justify-center rounded-md transition-colors ${active ? '' : 'hover:bg-zinc-100'}`}
            style={active ? { background: 'var(--sys-terra-tint)', color: '#7C3A1E' } : { color: 'var(--sys-text-2)' }}>
            <Icon size={18} strokeWidth={2} aria-hidden="true" />
            {typeof badge === 'number' && badge > 0 ? (
                <span data-testid="header-badge" aria-hidden="true"
                    className="absolute -right-0.5 -top-0.5 min-w-[16px] rounded-full px-1 py-0.5 text-center text-[10px] font-semibold leading-none text-white"
                    style={{ background: 'var(--sys-danger)' }}>
                    {badge > 9 ? '9+' : badge}
                </span>
            ) : null}
        </button>
    );
});

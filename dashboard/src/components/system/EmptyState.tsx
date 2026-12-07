import type { LucideIcon } from 'lucide-react';
import { Inbox } from 'lucide-react';
import type { ReactNode } from 'react';

export interface EmptyStateProps {
    title: string;
    body?: ReactNode;
    icon?: LucideIcon;
    /** A button or link under the text. */
    action?: ReactNode;
}

/** What a page or list shows when it has nothing to show, or its data could not be read. */
export function EmptyState({ title, body, icon: Icon = Inbox, action }: EmptyStateProps) {
    return (
        <div className="flex flex-col items-center px-6 py-10 text-center" data-testid="empty-state">
            <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-full" style={{ background: 'var(--sys-terra-tint)', color: 'var(--sys-terra-text)' }}>
                <Icon size={18} aria-hidden="true" />
            </div>
            <div className="text-sm font-semibold" style={{ color: 'var(--sys-text)' }}>{title}</div>
            {body ? <div className="mt-1 max-w-[56ch] text-sm" style={{ color: 'var(--sys-text-2)' }}>{body}</div> : null}
            {action ? <div className="mt-4">{action}</div> : null}
        </div>
    );
}

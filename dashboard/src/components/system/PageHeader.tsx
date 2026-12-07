import type { ReactNode } from 'react';

export interface PageHeaderProps {
    title: string;
    description?: ReactNode;
    /** Buttons or links, right-aligned beside the title. */
    actions?: ReactNode;
}

/** The top of every admin page: an H1 (20/700), one line of what the page is for, and its actions. */
export function PageHeader({ title, description, actions }: PageHeaderProps) {
    return (
        <div className="mb-6 flex flex-wrap items-start gap-4">
            <div className="min-w-0 flex-1">
                <h1 className="text-[20px] font-bold leading-tight tracking-[-0.02em]" style={{ color: 'var(--sys-text)' }}>{title}</h1>
                {description ? (
                    <p className="mt-1 max-w-[72ch] text-sm leading-relaxed" style={{ color: 'var(--sys-text-2)' }}>{description}</p>
                ) : null}
            </div>
            {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
        </div>
    );
}

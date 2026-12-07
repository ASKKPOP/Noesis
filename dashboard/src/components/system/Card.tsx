import type { ReactNode } from 'react';

export interface CardProps {
    /** An H2 (16/600) at the top of the card. */
    title?: string;
    /** Controls beside the title. */
    actions?: ReactNode;
    children: ReactNode;
    /** Drop the body padding (a table that runs edge to edge). */
    flush?: boolean;
    className?: string;
}

/** A white card with the EMR border and radius. */
export function Card({ title, actions, children, flush, className = '' }: CardProps) {
    return (
        <section className={`overflow-hidden rounded-[var(--sys-radius)] border bg-white ${className}`} style={{ borderColor: 'var(--sys-border)' }}>
            {title || actions ? (
                <div className="flex items-center gap-3 border-b px-4 py-3" style={{ borderColor: 'var(--sys-border)' }}>
                    {title ? <h2 className="flex-1 text-base font-semibold" style={{ color: 'var(--sys-text)' }}>{title}</h2> : <div className="flex-1" />}
                    {actions}
                </div>
            ) : null}
            <div className={flush ? '' : 'p-4'}>{children}</div>
        </section>
    );
}

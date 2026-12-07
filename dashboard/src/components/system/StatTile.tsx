import Link from 'next/link';
import type { ReactNode } from 'react';

export interface StatTileProps {
    label: string;
    value: ReactNode;
    /** A short line under the value. */
    hint?: ReactNode;
    /** Makes the whole tile a link. */
    href?: string;
}

/** One figure in a row of figures. */
export function StatTile({ label, value, hint, href }: StatTileProps) {
    const body = (
        <>
            <div className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--sys-muted)' }}>{label}</div>
            <div className="mt-1 text-2xl font-bold tabular-nums" style={{ color: 'var(--sys-text)' }}>{typeof value === 'number' ? value.toLocaleString() : value}</div>
            {hint ? <div className="mt-0.5 text-xs" style={{ color: 'var(--sys-text-2)' }}>{hint}</div> : null}
        </>
    );
    const cls = 'block rounded-[var(--sys-radius)] border bg-white px-4 py-3';
    return href ? (
        <Link href={href} className={`${cls} transition-colors hover:bg-[var(--sys-terra-tint)]`} style={{ borderColor: 'var(--sys-border)' }}>{body}</Link>
    ) : (
        <div className={cls} style={{ borderColor: 'var(--sys-border)' }}>{body}</div>
    );
}

import type { ReactNode } from 'react';

export type StatusTone = 'neutral' | 'good' | 'warn' | 'bad' | 'info' | 'accent';

const TONE: Record<StatusTone, { bg: string; fg: string }> = {
    neutral: { bg: '#F4F4F5', fg: '#3F3F46' },
    good: { bg: '#ECFDF3', fg: '#15803D' },
    warn: { bg: '#FFFBEB', fg: '#B45309' },
    bad: { bg: '#FEF2F2', fg: '#B91C1C' },
    info: { bg: '#EFF6FF', fg: '#1D4ED8' },
    accent: { bg: 'var(--sys-terra-tint)', fg: 'var(--sys-terra-text)' },
};

/** A small coloured label for a row's state (Pending, Active, Revoked…). */
export function StatusTag({ tone = 'neutral', children }: { tone?: StatusTone; children: ReactNode }) {
    const t = TONE[tone];
    return (
        <span className="inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold"
            style={{ background: t.bg, color: t.fg }} data-tone={tone}>
            {children}
        </span>
    );
}

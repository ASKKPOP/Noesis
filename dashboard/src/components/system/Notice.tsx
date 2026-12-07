import type { ReactNode } from 'react';

/** An inline message that stays on the page (a result to read, a refusal). Bad ones are alerts. */
export function Notice({ tone, children }: { tone: 'good' | 'bad' | 'info'; children: ReactNode }) {
    const look = tone === 'bad'
        ? { background: '#FEF2F2', borderColor: '#FECACA' }
        : tone === 'good' ? { background: '#ECFDF3', borderColor: '#BBF7D0' } : { background: '#EFF6FF', borderColor: '#BFDBFE' };
    return (
        <p role={tone === 'bad' ? 'alert' : 'status'} className="mb-5 rounded-md border px-3.5 py-2.5 text-sm"
            style={{ ...look, color: 'var(--sys-text)', overflowWrap: 'anywhere' }}>
            {children}
        </p>
    );
}

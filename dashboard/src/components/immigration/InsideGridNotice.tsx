'use client';

/**
 * "Inside the Grid" (D-V3-48; audit C8, P-IMMINLINE-01): shown in place of a panel whose read was
 * refused at the border (lib/immigration-refusal.ts, P-IMMPAGES-01). Lets the person show their DID
 * right here (`POST /api/v1/immigration/admit` with the Portal session cookie) and reloads the page
 * once admitted, while keeping the 3D Immigration Center link (`/map`) optional.
 */
import { useState } from 'react';
import Link from 'next/link';
import { COPY } from '@/lib/portal-copy';
import { BORDER_PAGE } from '@/lib/immigration-refusal';
import { decideInlineAdmit, type InlineAdmitDecision } from '@/lib/inline-border-admit';

const GRID_ORIGIN = (): string => process.env.NEXT_PUBLIC_GRID_ORIGIN ?? '';

function reloadPage(): void {
    if (typeof window !== 'undefined') window.location.reload();
}

export function InsideGridNotice({
    compact = false,
    onAdmitted = reloadPage,
}: {
    readonly compact?: boolean;
    readonly onAdmitted?: () => void;
}): React.ReactElement {
    const [busy, setBusy] = useState(false);
    const [result, setResult] = useState<Exclude<InlineAdmitDecision, { outcome: 'admitted' }> | null>(null);

    async function showDid() {
        setBusy(true);
        setResult(null);
        let status = 0;
        let body: unknown = null;
        try {
            const resp = await fetch(`${GRID_ORIGIN()}/api/v1/immigration/admit`, {
                method: 'POST',
                credentials: 'include',
                headers: { 'content-type': 'application/json', accept: 'application/json' },
                body: JSON.stringify({ proof: { kind: 'portal_session' } }),
            });
            status = resp.status;
            body = await resp.json().catch(() => null);
        } catch {
            status = 0;
            body = null;
        }
        const decision = decideInlineAdmit(status, body, Date.now());
        setBusy(false);
        if (decision.outcome === 'admitted') {
            onAdmitted();
            return;
        }
        setResult(decision);
    }

    return (
        <section
            role="status"
            data-testid="inside-grid-notice"
            className={`bg-[#15151a] border border-[#2a2a34] border-l-4 border-l-[#ffb86c] rounded ${compact ? 'p-3' : 'p-6'}`}
        >
            <h2 className={`${compact ? 'text-sm' : 'text-base'} font-semibold text-[#e8e8ec] mb-1`}>{COPY.INSIDE_GRID_TITLE}</h2>
            <p className="text-sm text-[#9a9aa6] mb-3">{COPY.INSIDE_GRID_BODY}</p>
            <div className="flex flex-wrap items-center gap-3">
                <button
                    type="button"
                    disabled={busy}
                    onClick={() => void showDid()}
                    data-testid="inside-grid-show-did"
                    className="rounded bg-[#ffb86c] px-3 py-1.5 text-xs font-semibold text-[#15151a] disabled:opacity-60"
                >
                    {busy ? 'Checking your passport…' : 'Show passport'}
                </button>
                <Link href={BORDER_PAGE} className="text-sm text-[#ffb86c] hover:underline">
                    {COPY.INSIDE_GRID_CTA} →
                </Link>
            </div>
            {result && (
                <p data-testid="inside-grid-admit-status" className="mt-2.5 mb-0 text-xs text-[#e8e8ec]">
                    {result.message}
                    {result.outcome === 'signin' && (
                        <>
                            {' '}
                            <Link href={result.signInHref} className="text-[#ffb86c] underline">
                                Sign in at the Portal
                            </Link>
                        </>
                    )}
                </p>
            )}
        </section>
    );
}

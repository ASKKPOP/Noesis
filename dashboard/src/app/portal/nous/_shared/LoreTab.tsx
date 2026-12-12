'use client';
import { useId, useState } from 'react';
import useSWR from 'swr';
import { InsideGridNotice } from '@/components/immigration/InsideGridNotice';
import { isImmigrationRequiredError, throwIfRefused } from '@/lib/immigration-refusal';

// D-08a (locked override): lore_commons has no prose body column.
// "lore body never crosses wire" (STATE.md invariant).
// LoreTab shows ONLY metadata: category_tag + contributed_tick + citation_count + truncated hash.
// The API response has no prose fields — only the 4 metadata fields in LoreEntry below.

interface LoreEntry {
    content_hash: string;
    category_tag: string;
    contributed_tick: number;
    citation_count: number;
}

interface LoreTabProps {
    nousId: string;
}

const categoryBadgeStyle: React.CSSProperties = {
    fontFamily: 'var(--mono-portal)',
    fontSize: 13,
    fontWeight: 600,
    padding: '2px 6px',
    borderRadius: 4,
    border: '1px solid var(--rule)',
    background: 'var(--parchment)',
    color: 'var(--muted)',
    whiteSpace: 'nowrap',
    textTransform: 'uppercase',
};

function LoreRow({ entry, isLast }: { entry: LoreEntry; isLast: boolean }) {
    return (
        <div style={{
            padding: '14px 0',
            borderBottom: isLast ? 'none' : '1px solid var(--rule)',
        }}>
            {/* Header row — metadata only (D-08a locked override) */}
            <div style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: 8,
                justifyContent: 'space-between',
            }}>
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, flex: 1 }}>
                    <span style={categoryBadgeStyle}>{entry.category_tag}</span>
                    <span style={{
                        fontFamily: 'var(--sans-portal)',
                        fontSize: 13,
                        fontWeight: 400,
                        color: 'var(--muted)',
                    }}>
                        T{entry.contributed_tick} · {entry.citation_count} citations · {entry.content_hash.slice(0, 16)}…
                    </span>
                </div>
            </div>
        </div>
    );
}

export default function LoreTab({ nousId }: LoreTabProps) {
    const instanceId = useId();
    const gridBase = process.env.NEXT_PUBLIC_GRID_ORIGIN ?? 'http://localhost:8080';
    const [paged, setPaged] = useState<{ nousId: string; extra: LoreEntry[]; nextCursor: number | null | undefined }>({
        nousId,
        extra: [],
        nextCursor: undefined,
    });

    const { data, isLoading: loading } = useSWR<{ entries: LoreEntry[]; cursor: number | null; refused: boolean }>(
        ['portal-nous-lore', instanceId, nousId, gridBase],
        async () => {
            try {
                const r = await fetch(`${gridBase}/api/v1/portal/nous/${nousId}/lore`, { credentials: 'include' });
                await throwIfRefused(r);
                const payload: { entries?: LoreEntry[]; cursor?: number | null } = r.ok ? await r.json() : { entries: [], cursor: null };
                return { entries: payload.entries ?? [], cursor: payload.cursor ?? null, refused: false };
            } catch (e) {
                return { entries: [], cursor: null, refused: isImmigrationRequiredError(e) };
            }
        },
        { revalidateOnFocus: false, shouldRetryOnError: false },
    );

    const activePaged = paged.nousId === nousId ? paged : { nousId, extra: [], nextCursor: undefined };
    const entries = [...(data?.entries ?? []), ...activePaged.extra];
    const cursor = activePaged.nextCursor !== undefined ? activePaged.nextCursor : (data?.cursor ?? null);
    const hasMore = cursor != null;
    const refused = data?.refused ?? false;

    function loadMore() {
        if (!cursor) return;
        fetch(`${gridBase}/api/v1/portal/nous/${nousId}/lore?cursor=${cursor}`, { credentials: 'include' })
            .then(r => r.ok ? r.json() : { entries: [], cursor: null })
            .then((more: { entries?: LoreEntry[]; cursor?: number | null }) => {
                setPaged((prev) => {
                    const baseExtra = prev.nousId === nousId ? prev.extra : [];
                    return {
                        nousId,
                        extra: [...baseExtra, ...(more.entries ?? [])],
                        nextCursor: more.cursor ?? null,
                    };
                });
            })
            .catch(() => null);
    }

    if (!loading && refused) return <InsideGridNotice compact />;

    if (loading) {
        return (
            <div>
                {[0, 1, 2].map(i => (
                    <div
                        key={i}
                        style={{
                            background: 'var(--parchment-2)',
                            borderRadius: 4,
                            height: 20,
                            animation: 'portal-pulse 1.2s infinite',
                            marginBottom: 8,
                        }}
                    />
                ))}
            </div>
        );
    }

    if (entries.length === 0) {
        return (
            <div style={{
                fontFamily: 'var(--sans-portal)',
                fontSize: 16,
                fontWeight: 400,
                color: 'var(--muted)',
                textAlign: 'center',
                padding: '32px 0',
            }}>
                No lore recorded yet.
            </div>
        );
    }

    return (
        <div>
            {entries.map((entry, idx) => (
                <LoreRow
                    key={entry.content_hash}
                    entry={entry}
                    isLast={idx === entries.length - 1 && !hasMore}
                />
            ))}
            {hasMore && (
                <button
                    onClick={loadMore}
                    style={{
                        padding: '10px 20px',
                        borderRadius: 8,
                        border: '1px solid var(--rule)',
                        background: 'transparent',
                        fontFamily: 'var(--sans-portal)',
                        fontSize: 13,
                        fontWeight: 600,
                        color: 'var(--muted)',
                        cursor: 'pointer',
                        display: 'block',
                        margin: '16px auto 0',
                    }}
                >
                    Load more lore
                </button>
            )}
        </div>
    );
}

'use client';

/**
 * Pieces every Grid · Genesis page shares: the search box, the loading / refused / empty states of a
 * Grid read, the "as of" line, and a card that lists one part of a domain.
 */
import { useState, type FormEvent, type ReactNode } from 'react';
import { CloudOff, Search, SearchX } from 'lucide-react';
import { Button, Card, DataTable, EmptyState, Pagination, type DataColumn } from '@/components/system';
import type { SystemResult } from '@/lib/system-api';
import { formatDateTime } from '@/lib/system-format';
import {
    PAGE_SIZE, applyListSearch, initListQuery, refusalText, setListOffset, syncListUrlQuery, type ListPart,
} from '@/lib/grid-oversight';

/**
 * A list page's state: the search the reader sent and the page they are on. A new search starts at
 * the top. When a URL `?q` parameter is passed in (e.g. from top-bar search), initial load and any
 * subsequent URL `?q` change update the search and reset to page 0 without overwriting manual searches
 * while the URL stays unchanged (P-SYSGRID-05).
 */
export function useListState(urlQ = '') {
    const [state, setState] = useState(() => initListQuery(urlQ));
    const synced = syncListUrlQuery(state, urlQ);
    if (synced !== state) setState(synced);
    return {
        q: synced.q,
        offset: synced.offset,
        setOffset: (next: number) => setState((s) => setListOffset(s, next)),
        search: (next: string) => setState((s) => applyListSearch(s, next)),
    };
}

/** A search box sent with Enter or the button (no timer between keystrokes). */
export function ListSearch({ q, onSearch, label }: { q: string; onSearch: (q: string) => void; label: string }) {
    const [syncedQ, setSyncedQ] = useState(q);
    const [text, setText] = useState(q);
    if (q !== syncedQ) {
        setSyncedQ(q);
        setText(q);
    }
    function submit(e: FormEvent) { e.preventDefault(); onSearch(text); }
    return (
        <form role="search" onSubmit={submit} className="mb-4 flex w-full max-w-md items-center gap-2">
            <label className="relative flex-1">
                <span className="sr-only">{label}</span>
                <Search size={14} aria-hidden="true" className="absolute left-2.5 top-1/2 -translate-y-1/2" style={{ color: 'var(--sys-muted)' }} />
                <input type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder={label} aria-label={label}
                    maxLength={200}
                    className="h-9 w-full rounded-md border bg-white pl-8 pr-2 text-sm outline-none focus:ring-2 focus:ring-[var(--sys-terra)]"
                    style={{ borderColor: 'var(--sys-border)', color: 'var(--sys-text)' }} />
            </label>
            <Button type="submit" variant="secondary">Search</Button>
        </form>
    );
}

export function AsOf({ ms }: { ms: number }) {
    return <p className="mt-3 text-xs" style={{ color: 'var(--sys-muted)' }} data-testid="as-of">As of {formatDateTime(ms)}</p>;
}

/**
 * The states of one Grid read: still on its way, refused (with a retry), or its data.
 */
export function Loaded<T>({ result, retry, children }: { result: SystemResult<T> | undefined; retry: () => void; children: (data: T) => ReactNode }) {
    if (result === undefined) {
        return <p className="py-6 text-sm" style={{ color: 'var(--sys-muted)' }} aria-busy="true">Reading the Grid…</p>;
    }
    if (!result.ok) {
        return (
            <Card>
                <EmptyState icon={CloudOff} title="Could not read this from the Grid" body={refusalText(result.status, result.error)}
                    action={<Button variant="secondary" onClick={retry}>Try again</Button>} />
            </Card>
        );
    }
    return <>{children(result.data)}</>;
}

export interface PartCardProps<T> {
    title: string;
    part: ListPart<T>;
    columns: DataColumn<T>[];
    rowKey: (row: T) => string;
    /** The search the list was read with (empty: none). */
    q: string;
    /** Read with filters other than a search (the audit log's). */
    filtered?: boolean;
    /** What the list holds, for the empty state: "laws", "passes"… */
    noun: string;
    onRowClick?: (row: T) => void;
    /** Paging of this list alone; leave out when the page pages its lists together. */
    paging?: { offset: number; onChange: (offset: number) => void };
}

/** One list of a domain in a card: its rows, or why there are none. */
export function PartCard<T>({ title, part, columns, rowKey, q, filtered, noun, onRowClick, paging }: PartCardProps<T>) {
    const count = part.available === false ? undefined : <span className="text-xs tabular-nums" style={{ color: 'var(--sys-muted)' }}>{part.total.toLocaleString()} {noun}</span>;
    let body: ReactNode;
    if (part.available === false) {
        body = <EmptyState icon={CloudOff} title={`This Grid does not keep ${noun} here`} body="The store behind this list is not connected on this Grid, so there is nothing to show. Nothing is guessed." />;
    } else if (part.items.length === 0) {
        body = q
            ? <EmptyState icon={SearchX} title={`No ${noun} match “${q}”`} body="Try a shorter search, or clear it." />
            : filtered
                ? <EmptyState icon={SearchX} title={`No ${noun} match these filters`} body="Widen the time range or clear a filter." />
                : <EmptyState title={`No ${noun} yet`} />;
    } else {
        body = (
            <>
                <DataTable columns={columns} rows={part.items} rowKey={rowKey} onRowClick={onRowClick} caption={title} />
                {paging ? <Pagination total={part.total} limit={PAGE_SIZE} offset={paging.offset} onChange={paging.onChange} /> : null}
            </>
        );
    }
    return (
        <Card title={title} actions={count} flush>
            {part.truncated ? (
                <p className="border-b px-4 py-2 text-xs" style={{ borderColor: 'var(--sys-border)', color: 'var(--sys-text-2)' }}>
                    The Grid read only its newest records for this list; older ones are not counted.
                </p>
            ) : null}
            {body}
        </Card>
    );
}

/** A value from a row whose shape the Grid sets per domain; "—" when absent. */
export function cell(row: Record<string, unknown>, key: string): string {
    const v = row[key];
    if (v === null || v === undefined || v === '') return '—';
    return typeof v === 'object' ? JSON.stringify(v) : String(v);
}

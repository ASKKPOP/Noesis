'use client';

/**
 * The admin site's table, after the EMR: dark header (rgb 87 87 93, white text), white rows, a
 * click-to-sort header where a column gives `sortValue`, and below md every row becomes a card
 * whose cells carry their column's name. `Pagination` sits under a table whose list is paged by
 * the Grid (`limit` / `offset` / `total`).
 */
import { useMemo, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight } from 'lucide-react';

export interface DataColumn<T> {
    key: string;
    header: string;
    render: (row: T) => ReactNode;
    /** Present → the header sorts by this value. */
    sortValue?: (row: T) => string | number | null;
    align?: 'left' | 'right';
    /** JetBrains Mono, for IDs and hashes. */
    mono?: boolean;
    /** A CSS width for the column. */
    width?: string;
}

export interface DataTableProps<T> {
    columns: DataColumn<T>[];
    rows: T[];
    rowKey: (row: T) => string;
    /** Shown in place of the rows when there are none. */
    empty?: ReactNode;
    onRowClick?: (row: T) => void;
    /** Rows to tint as unread (#FFF8F1). */
    isUnread?: (row: T) => boolean;
    /** For screen readers: what the table lists. */
    caption?: string;
}

type Sort = { key: string; dir: 1 | -1 } | null;

function compare(a: string | number | null, b: string | number | null): number {
    if (a === b) return 0;
    if (a === null) return 1;
    if (b === null) return -1;
    return typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b));
}

export function DataTable<T>({ columns, rows, rowKey, empty, onRowClick, isUnread, caption }: DataTableProps<T>) {
    const [sort, setSort] = useState<Sort>(null);
    const shown = useMemo(() => {
        const col = sort ? columns.find((c) => c.key === sort.key) : undefined;
        if (!sort || !col?.sortValue) return rows;
        const value = col.sortValue;
        return [...rows].sort((a, b) => sort.dir * compare(value(a), value(b)));
    }, [rows, columns, sort]);

    if (rows.length === 0 && empty) return <>{empty}</>;

    return (
        <div className="overflow-x-auto">
            <table className="sys-cards w-full border-collapse text-sm">
                {caption ? <caption className="sr-only">{caption}</caption> : null}
                <thead>
                    <tr>
                        {columns.map((c) => {
                            const lit = sort?.key === c.key ? sort.dir : 0;
                            const Icon = lit === 1 ? ArrowUp : lit === -1 ? ArrowDown : ArrowUpDown;
                            return (
                                <th key={c.key} scope="col" style={{ width: c.width }}
                                    aria-sort={lit === 1 ? 'ascending' : lit === -1 ? 'descending' : undefined}
                                    className={`px-3 py-2 text-xs font-semibold ${c.align === 'right' ? 'text-right' : 'text-left'}`}>
                                    {c.sortValue ? (
                                        <button type="button" className="inline-flex items-center gap-1"
                                            onClick={() => setSort(lit === 1 ? { key: c.key, dir: -1 } : lit === -1 ? null : { key: c.key, dir: 1 })}>
                                            {c.header}<Icon size={12} aria-hidden="true" />
                                        </button>
                                    ) : c.header}
                                </th>
                            );
                        })}
                    </tr>
                </thead>
                <tbody>
                    {shown.map((row) => (
                        <tr key={rowKey(row)} onClick={onRowClick ? () => onRowClick(row) : undefined}
                            className={`border-b last:border-b-0 ${onRowClick ? 'cursor-pointer hover:bg-zinc-50' : ''}`}
                            style={{ borderColor: 'var(--sys-border)', background: isUnread?.(row) ? 'var(--sys-unread)' : undefined }}>
                            {columns.map((c) => (
                                <td key={c.key} data-label={c.header}
                                    className={`px-3 py-2 align-top ${c.align === 'right' ? 'text-right' : ''} ${c.mono ? 'sys-mono text-xs' : ''}`}
                                    style={{ color: 'var(--sys-text)', overflowWrap: 'anywhere' }}>
                                    {c.render(row)}
                                </td>
                            ))}
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}

export interface PaginationProps {
    total: number;
    limit: number;
    offset: number;
    onChange: (offset: number) => void;
}

/** "41–60 of 213", with previous and next. */
export function Pagination({ total, limit, offset, onChange }: PaginationProps) {
    if (total <= limit) return null;
    const last = Math.min(offset + limit, total);
    return (
        <nav aria-label="Pages" className="flex items-center justify-end gap-2 px-3 py-2 text-xs" style={{ color: 'var(--sys-text-2)' }}>
            <span>{offset + 1}–{last} of {total}</span>
            <button type="button" aria-label="Previous page" disabled={offset === 0}
                onClick={() => onChange(Math.max(0, offset - limit))}
                className="rounded-full border p-1 disabled:opacity-40" style={{ borderColor: 'var(--sys-border)' }}>
                <ChevronLeft size={14} />
            </button>
            <button type="button" aria-label="Next page" disabled={last >= total}
                onClick={() => onChange(offset + limit)}
                className="rounded-full border p-1 disabled:opacity-40" style={{ borderColor: 'var(--sys-border)' }}>
                <ChevronRight size={14} />
            </button>
        </nav>
    );
}

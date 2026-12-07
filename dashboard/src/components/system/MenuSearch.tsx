'use client';

/** The top bar's search box: menu pages by name, or the Nous page for an ID. `/` focuses it. */
import { forwardRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Search } from 'lucide-react';
import { searchSystem } from '@/lib/system-search';

export const MenuSearch = forwardRef<HTMLInputElement>(function MenuSearch(_props, ref) {
    const router = useRouter();
    const [q, setQ] = useState('');
    const [at, setAt] = useState(0);
    const hits = searchSystem(q);
    const open = hits.length > 0;

    function go(i: number) {
        const hit = hits[i];
        if (!hit) return;
        setQ('');
        router.push(hit.href);
    }

    return (
        <div className="relative w-full max-w-md">
            <Search size={15} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--sys-muted)' }} />
            <input ref={ref} type="search" value={q} aria-label="Search pages or a Nous ID"
                role="combobox" aria-expanded={open} aria-controls="system-search-hits" aria-autocomplete="list"
                placeholder="Search pages or a Nous ID…"
                onChange={(e) => { setQ(e.target.value); setAt(0); }}
                onKeyDown={(e) => {
                    if (e.key === 'ArrowDown') { e.preventDefault(); setAt((a) => Math.min(a + 1, hits.length - 1)); }
                    else if (e.key === 'ArrowUp') { e.preventDefault(); setAt((a) => Math.max(a - 1, 0)); }
                    else if (e.key === 'Enter') { e.preventDefault(); go(at); }
                    else if (e.key === 'Escape') { setQ(''); e.currentTarget.blur(); }
                }}
                className="h-9 w-full rounded-md border bg-white pl-9 pr-8 text-sm outline-none"
                style={{ borderColor: 'var(--sys-border)', color: 'var(--sys-text)' }} />
            <kbd aria-hidden="true" className="sys-mono pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 rounded border px-1.5 text-[11px]"
                style={{ borderColor: 'var(--sys-border)', color: 'var(--sys-muted)' }}>/</kbd>
            {open ? (
                <ul id="system-search-hits" role="listbox" aria-label="Search results"
                    className="absolute left-0 right-0 z-50 mt-1 overflow-hidden rounded-md border bg-white shadow-lg" style={{ borderColor: 'var(--sys-border)' }}>
                    {hits.map((h, i) => (
                        <li key={h.href} role="option" aria-selected={i === at}>
                            <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => go(i)}
                                className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm"
                                style={{ background: i === at ? 'var(--sys-terra-tint)' : undefined, color: 'var(--sys-text)' }}>
                                <span className="truncate">{h.label}</span>
                                <span className="shrink-0 text-[11px]" style={{ color: 'var(--sys-muted)' }}>{h.section}</span>
                            </button>
                        </li>
                    ))}
                </ul>
            ) : null}
        </div>
    );
});

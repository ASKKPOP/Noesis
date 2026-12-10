'use client';

/**
 * ⌘K search (redesign 2026-12-09). Today it finds Portal pages by name — every page in
 * lib/portal-nav.ts. Searching Nous, places, bills and people needs Grid search routes and is
 * not here yet.
 */

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { searchPages } from '@/lib/portal-nav';

export function PortalSearch({ open, onClose }: { open: boolean; onClose: () => void }) {
    const router = useRouter();
    const [query, setQuery] = useState('');
    const [index, setIndex] = useState(0);
    const results = searchPages(query);

    if (!open) return null;

    function go(href: string) {
        onClose();
        if (href.startsWith('/wiki')) window.location.href = href;
        else router.push(href);
    }

    return (
        <div
            role="dialog"
            aria-modal="true"
            aria-label="Search the Portal"
            onClick={onClose}
            style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.55)', zIndex: 80, display: 'flex', justifyContent: 'center', alignItems: 'flex-start', paddingTop: '12vh' }}
        >
            <div
                onClick={(e) => e.stopPropagation()}
                style={{ width: 'min(560px, 92vw)', background: 'var(--parchment)', border: '1px solid var(--rule)', borderRadius: 14, boxShadow: '0 24px 60px rgba(0,0,0,0.45)', overflow: 'hidden' }}
            >
                <input
                    autoFocus
                    value={query}
                    onChange={(e) => { setQuery(e.target.value); setIndex(0); }}
                    onKeyDown={(e) => {
                        if (e.key === 'Escape') onClose();
                        else if (e.key === 'ArrowDown') { e.preventDefault(); setIndex((i) => Math.min(i + 1, results.length - 1)); }
                        else if (e.key === 'ArrowUp') { e.preventDefault(); setIndex((i) => Math.max(i - 1, 0)); }
                        else if (e.key === 'Enter' && results[index]) go(results[index].href);
                    }}
                    placeholder="Search Portal pages…"
                    aria-label="Search Portal pages"
                    style={{ width: '100%', padding: '16px 18px', fontSize: 16, background: 'transparent', color: 'var(--ink)', border: 'none', borderBottom: '1px solid var(--rule)', outline: 'none', fontFamily: 'var(--sans-portal)' }}
                />
                <ul role="listbox" style={{ listStyle: 'none', margin: 0, padding: 6, maxHeight: '50vh', overflowY: 'auto' }}>
                    {results.length === 0 && <li style={{ padding: '12px 14px', color: 'var(--muted)', fontSize: 14 }}>No page matches.</li>}
                    {results.map((r, i) => (
                        <li key={r.href} role="option" aria-selected={i === index}>
                            <button
                                type="button"
                                onMouseEnter={() => setIndex(i)}
                                onClick={() => go(r.href)}
                                style={{
                                    width: '100%', textAlign: 'left', display: 'flex', justifyContent: 'space-between', gap: 12,
                                    padding: '10px 14px', borderRadius: 8, border: 'none', cursor: 'pointer', fontSize: 14,
                                    fontFamily: 'var(--sans-portal)', color: 'var(--ink)',
                                    background: i === index ? 'color-mix(in srgb, var(--terracotta) 14%, transparent)' : 'transparent',
                                }}
                            >
                                <span>{r.label}</span>
                                <span style={{ color: 'var(--muted)', fontSize: 12 }}>{r.href}</span>
                            </button>
                        </li>
                    ))}
                </ul>
            </div>
        </div>
    );
}

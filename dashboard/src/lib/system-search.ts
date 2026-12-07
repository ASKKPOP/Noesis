/**
 * The top bar's search: it finds menu pages by name, and for a query that looks like an ID
 * (did:…) it offers the Nous page searching for it.
 */
import { SYSTEM_NAV } from './system-nav';

export interface SearchHit {
    label: string;
    href: string;
    /** The menu section, or "Nous" for an ID search. */
    section: string;
}

/** A query that looks like an ID: starts with `did:` and has no spaces. */
const looksLikeId = (q: string): boolean => q.toLowerCase().startsWith('did:') && q.length > 4 && !/\s/.test(q);

export function searchSystem(query: string, max = 8): SearchHit[] {
    const q = query.trim();
    if (q === '') return [];
    const hits: SearchHit[] = [];
    if (looksLikeId(q)) hits.push({ label: `Find ${q}`, href: `/system/grid/nous?q=${encodeURIComponent(q)}`, section: 'Nous' });
    const needle = q.toLowerCase();
    for (const { section, items } of SYSTEM_NAV) {
        for (const i of items) if (i.label.toLowerCase().includes(needle)) hits.push({ label: i.label, href: i.href, section });
    }
    return hits.slice(0, max);
}

/** True when a key press belongs to a field being typed in, so shortcuts leave it alone. */
export function isTypingTarget(el: EventTarget | null): boolean {
    if (!(el instanceof HTMLElement)) return false;
    return el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName);
}

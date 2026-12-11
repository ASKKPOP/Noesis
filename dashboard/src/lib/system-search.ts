/**
 * The top bar's search: it finds menu pages by name; for a query that looks like an ID (did:…) it
 * offers the Nous list searching for it, and for a person's ID (did:noesis:human:…) that person's
 * page first; a wallet address (0x and 40 hex digits) searches People (audit C4, P-SEARCH-02).
 */
import { SYSTEM_NAV } from './system-nav';

export interface SearchHit {
    label: string;
    href: string;
    /** The menu section, or "Nous" / "People" for an ID search. */
    section: string;
}

/** A query that looks like an ID: starts with `did:` and has no spaces. */
const looksLikeId = (q: string): boolean => q.toLowerCase().startsWith('did:') && q.length > 4 && !/\s/.test(q);
/** A person's ID on this site: `did:noesis:human:` and something after it. */
const looksLikePerson = (q: string): boolean => looksLikeId(q) && /^did:noesis:human:\S+$/i.test(q);
/** A wallet address. */
const looksLikeWallet = (q: string): boolean => /^0x[0-9a-fA-F]{40}$/.test(q);

export function searchSystem(query: string, max = 8): SearchHit[] {
    const q = query.trim();
    if (q === '') return [];
    const hits: SearchHit[] = [];
    if (looksLikePerson(q)) hits.push({ label: `Open person ${q}`, href: `/system/grid/people/${encodeURIComponent(q)}`, section: 'People' });
    if (looksLikeId(q)) hits.push({ label: `Find ${q}`, href: `/system/grid/nous?q=${encodeURIComponent(q)}`, section: 'Nous' });
    if (looksLikeId(q) || looksLikeWallet(q)) hits.push({ label: `Find ${q} in People`, href: `/system/grid/people?q=${encodeURIComponent(q)}`, section: 'People' });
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

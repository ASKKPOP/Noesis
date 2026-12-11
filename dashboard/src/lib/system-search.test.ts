import { describe, expect, it } from 'vitest';
import { isTypingTarget, searchSystem } from './system-search';

describe('searchSystem', () => {
    it('finds nothing for an empty query', () => {
        expect(searchSystem('')).toEqual([]);
        expect(searchSystem('   ')).toEqual([]);
    });

    it('finds menu pages by part of their name, any case', () => {
        const hits = searchSystem('inSPEC');
        expect(hits).toEqual([{ label: 'Inspections', href: '/system/portal-manager/inspections', section: 'PORTAL' }]);
    });

    it('puts the Nous search first for an ID, with the ID encoded', () => {
        const hits = searchSystem(' did:noesis:nous:hermes ');
        expect(hits[0]).toEqual({ label: 'Find did:noesis:nous:hermes', href: '/system/grid/nous?q=did%3Anoesis%3Anous%3Ahermes', section: 'Nous' });
    });

    it('stops at the limit', () => {
        expect(searchSystem('s', 3)).toHaveLength(3);
    });

    it('never offers a page outside /system', () => {
        for (const q of ['a', 'e', 'o', 'did:x:y']) for (const h of searchSystem(q, 100)) expect(h.href.startsWith('/system')).toBe(true);
    });
});

describe('isTypingTarget', () => {
    it('is true for fields, false for the rest', () => {
        for (const tag of ['input', 'textarea', 'select']) expect(isTypingTarget(document.createElement(tag))).toBe(true);
        expect(isTypingTarget(document.createElement('button'))).toBe(false);
        expect(isTypingTarget(null)).toBe(false);
        const div = document.createElement('div');
        div.contentEditable = 'true';
        Object.defineProperty(div, 'isContentEditable', { value: true });
        expect(isTypingTarget(div)).toBe(true);
    });
});

describe('searchSystem ID detection', () => {
    it('treats only a spaceless did: query as an ID', () => {
        expect(searchSystem('did:')[0]?.section).not.toBe('Nous');
        expect(searchSystem('did:x y').some((h) => h.section === 'Nous')).toBe(false);
        expect(searchSystem('DID:noesis:nous:a')[0].section).toBe('Nous');
    });
});

describe('searchSystem people (audit C4, P-SEARCH-02)', () => {
    it('opens a person page first for a person ID, then the Nous and People searches', () => {
        const hits = searchSystem('did:noesis:human:0xabc');
        expect(hits[0]).toEqual({ label: 'Open person did:noesis:human:0xabc', href: '/system/grid/people/did%3Anoesis%3Ahuman%3A0xabc', section: 'People' });
        expect(hits.some((h) => h.href === '/system/grid/people?q=did%3Anoesis%3Ahuman%3A0xabc')).toBe(true);
    });

    it('a Nous ID offers the Nous search first and People too, never a person page', () => {
        const hits = searchSystem('did:noesis:nous:hermes');
        expect(hits[0].section).toBe('Nous');
        expect(hits.some((h) => h.href.startsWith('/system/grid/people/'))).toBe(false);
    });

    it('a wallet address searches People; anything else offers no people search', () => {
        const w = '0x' + 'a'.repeat(40);
        expect(searchSystem(w)[0]).toEqual({ label: `Find ${w} in People`, href: `/system/grid/people?q=${w}`, section: 'People' });
        expect(searchSystem('0x123').some((h) => h.section === 'People')).toBe(false);
        expect(searchSystem('people')[0]).toEqual({ label: 'People', href: '/system/grid/people', section: expect.any(String) });
    });
});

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

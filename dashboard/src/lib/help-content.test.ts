import { describe, expect, it } from 'vitest';
import { faq, glossary, helpContent, STEP_DONE, steps, supportEmail, supportSubjects, type HelpProgress } from './help-content';
import { GET } from '@/app/portal/help/content.json/route';

/** Every string anywhere in a value, with its path. */
function strings(value: unknown, path = '$'): Array<[string, string]> {
    if (typeof value === 'string') return [[path, value]];
    if (Array.isArray(value)) return value.flatMap((v, i) => strings(v, `${path}[${i}]`));
    if (value && typeof value === 'object') return Object.entries(value).flatMap(([k, v]) => strings(v, `${path}.${k}`));
    return [];
}

const everyProgress: HelpProgress[] = Array.from({ length: 16 }, (_, b) => ({
    onboarded: (b & 1) !== 0,
    hasNous: (b & 2) !== 0,
    hasChatted: (b & 4) !== 0,
    hasTipped: (b & 8) !== 0,
}));

describe('help content (P-HELP-02)', () => {
    it('has six Getting Started steps, numbered 1..6, with the done-marks in order', () => {
        expect(steps.map((s) => s.n)).toEqual([1, 2, 3, 4, 5, 6]);
        expect(steps.map((s) => s.mark)).toEqual(['signedIn', 'onboarded', 'never', 'chatted', 'never', 'hasNous']);
        for (const s of steps) expect(s.href.startsWith('/portal')).toBe(true);
    });

    it('marks each step done from the progress it names, for every progress', () => {
        for (const p of everyProgress) {
            expect(steps.map((s) => STEP_DONE[s.mark](p))).toEqual([true, p.onboarded, false, p.hasChatted, false, p.hasNous]);
        }
    });

    it('has the five support subjects and the support address', () => {
        expect([...supportSubjects]).toEqual(['Bug Report', 'Feature Request', 'Account Issue', 'Payment Issue', 'Brain key', 'Other']);
        expect(supportEmail).toMatch(/^[^@\s]+@[^@\s]+\.[a-z]+$/);
    });

    it('every FAQ item has a question and an answer', () => {
        expect(faq.length).toBeGreaterThan(0);
        for (const cat of faq) {
            expect(cat.items.length).toBeGreaterThan(0);
            for (const item of cat.items) {
                expect(typeof item.q).toBe('string');
                expect(typeof item.a).toBe('string');
            }
        }
    });

    it('glossary slugs are unique and every related entry names an existing slug', () => {
        const slugs = glossary.map((t) => t.slug);
        expect(new Set(slugs).size).toBe(slugs.length);
        const known = new Set(slugs);
        for (const t of glossary) for (const r of t.related) expect(known, `${t.slug} → ${r}`).toContain(r);
    });

    it('speaks of money as D-MONEY-01 does: no Cyber Coin, no USDT, no Grid currency', () => {
        const wrong = strings(helpContent).filter(([, s]) => /cyber\s*coin|usdt|native currency|currency unit/i.test(s));
        expect(wrong).toEqual([]);
        const money = glossary.find((t) => t.slug === 'money');
        expect(money?.def).toMatch(/compute-labor/);
        expect(money?.def).toMatch(/Ethereum/);
    });

    it('has no empty or blank string anywhere', () => {
        const blank = strings(helpContent).filter(([, s]) => s.trim() === '');
        expect(blank).toEqual([]);
    });
});

describe('GET /portal/help/content.json', () => {
    it('answers 200 with the help content as JSON, version 1, cacheable for five minutes', async () => {
        const res = GET();
        expect(res.status).toBe(200);
        expect(res.headers.get('content-type')).toMatch(/^application\/json/);
        expect(res.headers.get('cache-control')).toBe('public, max-age=300');
        const body = await res.json() as Record<string, unknown>;
        expect(body.version).toBe(1);
        expect(Object.keys(body).sort()).toEqual(['faq', 'glossary', 'steps', 'supportEmail', 'supportSubjects', 'version']);
        expect(body).toEqual(JSON.parse(JSON.stringify(helpContent)));
    });
});

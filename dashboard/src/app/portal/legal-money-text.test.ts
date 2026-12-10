/**
 * Terms and Privacy speak of money as D-MONEY-01 does: money is compute-labor + ETH, there is no
 * Noēsis coin, and the Portal sends no tips (removed 2026-12-10).
 */
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const read = (rel: string) => fs.readFileSync(path.join(__dirname, rel), 'utf8');
const pages = { terms: read('terms/page.tsx'), privacy: read('privacy/page.tsx') };

describe('legal pages money text', () => {
    it.each(Object.entries(pages))('%s names no Cyber Coin, USDT, in-Grid currency or tips', (_, src) => {
        expect(src).not.toMatch(/cyber\s*coin|usdt|native in-grid currency|\btips?\b/i);
    });
    it('Terms §4 states the two monies and zero custody', () => {
        expect(pages.terms).toMatch(/4\. Money & Economy/);
        expect(pages.terms).toMatch(/compute-labor/);
        expect(pages.terms).toMatch(/never holds your keys or your funds/);
    });
});

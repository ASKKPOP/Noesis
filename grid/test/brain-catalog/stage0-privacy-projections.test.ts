import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CATALOG } from '../../src/api/brain-catalog/index.js';
import { privacyCases } from '../../src/api/brain-catalog/privacy-cases.js';
import { privacyProjectionFixture } from '../../src/api/brain-catalog/privacy-projections.js';

describe('P-GOALBOUND-02 catalog-to-runtime projection cases', () => {
    it('regenerates every target and compares the exact Rust fixture', () => {
        const generated = privacyProjectionFixture(CATALOG);
        const file = resolve(__dirname, '../../..', 'brain-rs/server/src/stage0_privacy.generated.json');
        expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(generated);
        expect(generated.tools).toHaveLength(CATALOG.length);
        expect(generated.cases.map(({ path, kind }) => ({ path, kind }))).toEqual(
            privacyCases(CATALOG).map(({ path, kind }) => ({ path, kind })),
        );
        for (const target of generated.cases) {
            expect(target.injected).toHaveLength(target.kind === 'dynamic' ? 2 : 1);
            for (const changed of target.injected) expect(changed).not.toEqual(target.safe);
        }
    });
});

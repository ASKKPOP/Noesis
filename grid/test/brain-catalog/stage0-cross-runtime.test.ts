import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CATALOG } from '../../src/api/brain-catalog/index.js';
import { STAGE0_ACTION_POLICY, stage0PolicyViolations } from '../../src/api/brain-catalog/stage0-policy.js';

describe('P-GOALRUST-01 exact reviewed catalog identity across runtimes', () => {
    it('keeps the generated Rust policy equal to the reviewed TypeScript policy and schemas', () => {
        const snapshotPath = resolve(__dirname, '../../..', 'brain-rs/server/src/stage0_policy.generated.json');
        const snapshot = JSON.parse(readFileSync(snapshotPath, 'utf8'));
        const review = STAGE0_ACTION_POLICY.map((policy) => ({
            ...policy,
            inputSchema: CATALOG.find((entry) => entry.kind === 'act' && entry.name === policy.name)!.input,
        }));
        expect(stage0PolicyViolations(CATALOG)).toEqual([]);
        expect(snapshot).toEqual(review);
    });
});

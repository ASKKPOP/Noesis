import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CATALOG } from '../../src/api/brain-catalog/index.js';
import { privacyCases } from '../../src/api/brain-catalog/privacy-cases.js';
import { STAGE0_ACTION_POLICY, stage0PolicyViolations } from '../../src/api/brain-catalog/stage0-policy.js';
import { STAGE0_WIRE_POLICY } from '../../src/api/brain-catalog/stage0-wire-policy.js';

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

it('P-STAGE0GATE-05: both Brains refuse every blocked wire verb the Grid refuses', () => {
    const read = (path: string) => readFileSync(resolve(__dirname, '../../..', path), 'utf8');
    const listed = (source: string, pattern: RegExp) => [...pattern.exec(source)![1]!.matchAll(/"([a-z_]+)"/g)].map((m) => m[1]!).sort();
    const wireOnly = Object.entries(STAGE0_WIRE_POLICY).filter(([verb, row]) => row.kind === 'blocked').map(([verb]) => verb).sort();
    expect(listed(read('brain-rs/server/src/stage0_policy.rs'), /const WIRE_ONLY[^=]*= \[([^\]]*)\]/)).toEqual(wireOnly);
    expect(listed(read('brain/src/noesis_brain/stage0_gate.py'), /_WIRE_ONLY = frozenset\(\{([^}]*)\}\)/)).toEqual(wireOnly);
});

// The Rust configured Battery Work gap writer derives cases from the reviewed schema snapshot.
// Assert those fields are exactly the generator's current target set; a new nested or dynamic
// field must add runtime coverage before this bounded writer can pass CI.
it('P-GOALGAPPRIV-01 P-GOALGAPPRIV-02: matches the gap writer string target contract', () => {
    const targets = privacyCases(CATALOG.filter((entry) => entry.name === 'work_test'));
    expect(targets.map((target) => [target.path, target.kind, ...target.tests]).sort()).toEqual([
        ['work_test.evidence', 'string', 'safe', 'private source', 'injected value'],
        ['work_test.workId', 'string', 'safe', 'private source', 'injected value'],
    ]);
});

// The configured Space Work writer enumerates these live catalog string targets in Rust.
it('P-GOALSPACEPRIV-01 P-GOALSPACEPRIV-02: matches Space Work string target coverage', () => {
    const targets = privacyCases(CATALOG.filter((entry) => entry.name === 'work_build' || entry.name === 'work_test'));
    expect(targets.map((target) => [target.path, target.kind, ...target.tests]).sort()).toEqual([
        ['work_build.note', 'string', 'safe', 'private source', 'injected value'],
        ['work_build.workId', 'string', 'safe', 'private source', 'injected value'],
        ['work_test.evidence', 'string', 'safe', 'private source', 'injected value'],
        ['work_test.workId', 'string', 'safe', 'private source', 'injected value'],
    ]);
});

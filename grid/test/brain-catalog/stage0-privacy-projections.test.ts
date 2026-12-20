import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import Ajv2020 from 'ajv/dist/2020.js';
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
        const ajv = new Ajv2020({ strict: false, validateFormats: false });
        const validators = new Map(generated.tools.map((tool) => [tool.name, ajv.compile(tool.input_schema)]));
        for (const target of generated.cases) {
            const validate = validators.get(target.name)!;
            expect(validate(target.safe), target.path + ' safe ' + JSON.stringify(validate.errors)).toBe(true);
            expect(target.injected).toHaveLength(target.kind === 'dynamic' ? 2 : 1);
            for (const changed of target.injected) {
                expect(changed).not.toEqual(target.safe);
                expect(validate(changed), target.path + ' injected ' + JSON.stringify(validate.errors)).toBe(target.injectedSchemaValid);
            }
        }
    });
});

it('generates projections for shared oneOf properties, fixed positions and the repeating tail', () => {
    const generated = privacyProjectionFixture([{
        name: 'future_shape', route: 'POST /api/v1/shape/:id', kind: 'act', description: '',
        input: {
            type: 'object', additionalProperties: false,
            properties: {
                id: { type: 'string' },
                variant: {
                    type: 'object', additionalProperties: false,
                    properties: { shared: { type: 'string' } },
                    oneOf: [
                        { properties: { branch: { type: 'string' } }, additionalProperties: false },
                    ],
                },
                tuple: {
                    type: 'array', prefixItems: [{ type: 'string' }, { type: 'integer' }],
                    items: { type: 'string' },
                },
                open: { type: 'object', properties: { known: { type: 'string' } } },
            },
            required: ['id'],
        },
    }]);
    expect(generated.cases.map(({ path }) => path)).toEqual([
        'future_shape.id', 'future_shape.variant@0.branch', 'future_shape.variant.shared',
        'future_shape.tuple[0]', 'future_shape.tuple[]', 'future_shape.open.known', 'future_shape.open',
    ]);
    for (const target of generated.cases) {
        expect(target.safe).toMatchObject({ id: 'public-value' });
        for (const changed of target.injected) expect(changed).not.toEqual(target.safe);
    }
    expect(generated.cases.find(({ path }) => path === 'future_shape.variant@0.branch')?.safe).toMatchObject({
        variant: { shared: 'public-value', branch: 'public-value' },
    });
    expect(generated.cases.find(({ path }) => path === 'future_shape.tuple[]')?.safe).toMatchObject({
        tuple: ['public-value', 1, 'public-value'],
    });
    expect(generated.cases.find(({ path }) => path === 'future_shape.open')?.safe).toMatchObject({
        open: { known: 'public-value', public_key: [{ label: 'public-value' }] },
    });
});

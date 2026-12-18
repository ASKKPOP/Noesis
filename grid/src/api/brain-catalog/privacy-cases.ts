import type { CatalogEntry } from './types.js';

export interface PrivacyCaseTarget {
    readonly path: string;
    readonly kind: 'string' | 'dynamic';
    readonly tests: readonly ['safe', 'private source', 'injected value'];
}

const SCHEMA_KEYS = new Set([
    'type', 'properties', 'additionalProperties', 'required',
    'oneOf', 'prefixItems', 'items', 'description', 'title',
    'enum', 'const', 'pattern', 'format', 'minLength', 'maxLength',
    'minItems', 'maxItems', 'minimum', 'maximum',
    'exclusiveMinimum', 'exclusiveMaximum',
]);

function record(value: unknown): value is Readonly<Record<string, unknown>> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** P-GOALPRIV-01/02. Generate coverage targets for the supported catalog schema vocabulary.
 * An unsupported shape requires review. Dynamic targets require recursive runtime checks.
 * This inventory does not authorize a call or execute its privacy tests.
 */
export function privacyCases(catalog: readonly Pick<CatalogEntry, 'name' | 'input'>[]): PrivacyCaseTarget[] {
    const cases: PrivacyCaseTarget[] = [];
    const seen = new Set<string>();
    const names = new Set<string>();

    function walk(schema: unknown, path: string, parentType?: string): void {
        function fail(): never {
            throw new Error('Review schema at ' + path);
        }
        function emit(kind: PrivacyCaseTarget['kind']): void {
            if (seen.has(path)) fail();
            seen.add(path);
            cases.push({ path, kind, tests: ['safe', 'private source', 'injected value'] });
        }

        if (schema === false) return;
        if (schema === true) return emit('dynamic');
        if (!record(schema) || Object.keys(schema).some((key) => !SCHEMA_KEYS.has(key))) {
            return fail();
        }

        const objectShape = 'properties' in schema || 'additionalProperties' in schema;
        const arrayShape = 'prefixItems' in schema || 'items' in schema;
        if (objectShape && arrayShape) fail();
        const type = 'type' in schema ? schema.type : objectShape ? 'object' : arrayShape ? 'array' : undefined;
        if ((objectShape && type !== 'object') || (arrayShape && type !== 'array')) fail();
        if ('required' in schema && (!Array.isArray(schema.required)
            || schema.required.some((key) => typeof key !== 'string'))) fail();

        // Shared fields and variants are both visited. Distinct branch paths never hide each other.
        if ('oneOf' in schema) {
            if (!Array.isArray(schema.oneOf) || !schema.oneOf.length) return fail();
            for (const [i, alternative] of schema.oneOf.entries()) {
                walk(alternative, path + '@' + i, typeof type === 'string' ? type : parentType);
            }
        }

        switch (type) {
            case 'string':
                return emit('string');
            case 'array':
                if ('prefixItems' in schema) {
                    if (!Array.isArray(schema.prefixItems) || !schema.prefixItems.length) return fail();
                    for (const [i, item] of schema.prefixItems.entries()) {
                        walk(item, path + '[' + i + ']');
                    }
                }
                // "items" only applies to the repeating tail after the fixed prefix.
                return walk('items' in schema ? schema.items : true, path + '[]');
            case 'object':
                if ('properties' in schema && !record(schema.properties)) return fail();
                for (const [key, child] of Object.entries(record(schema.properties) ? schema.properties : {})) {
                    if (!key || /[.@\[\]]/.test(key)) fail();
                    walk(child, path + '.' + key);
                }
                if ('additionalProperties' in schema && typeof schema.additionalProperties !== 'boolean') fail();
                if (schema.additionalProperties !== false) emit('dynamic');
                return;
            case undefined:
                // Conditions on a typed parent do not introduce another field. Open schemas
                // (including approval_request.payload) need every runtime string inspected.
                if ('oneOf' in schema || (parentType && Object.keys(schema).every((key) => key === 'required'))) return;
                return emit('dynamic');
            case 'boolean':
            case 'number':
            case 'integer':
            case 'null':
                return;
            default:
                return fail();
        }
    }

    for (const tool of catalog) {
        if (!/^[a-z][a-z0-9_]*$/.test(tool.name) || names.has(tool.name)) {
            throw new Error('Review schema at ' + tool.name);
        }
        names.add(tool.name);
        walk(tool.input, tool.name);
    }
    return cases;
}

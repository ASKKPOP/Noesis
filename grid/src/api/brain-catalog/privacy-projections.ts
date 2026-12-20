import { privacyCases } from './privacy-cases.js';
import type { CatalogEntry } from './types.js';

type Schema = Record<string, unknown>;
type Sample = null | boolean | number | string | Sample[] | { [key: string]: Sample };

function object(value: unknown): Schema {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected schema object');
    return value as Schema;
}

function variant(parent: Schema, child: unknown): Schema {
    const { oneOf: _variants, ...shared } = parent;
    const selected = child === true || child === false ? {} : object(child);
    const result = { ...shared, ...selected };
    if ('properties' in shared || 'properties' in selected) {
        result.properties = { ...object(shared.properties ?? {}), ...object(selected.properties ?? {}) };
    }
    return result;
}

function strings(shape: Schema): readonly [string, string, boolean] {
    const fixed = 'const' in shape ? [shape.const] : Array.isArray(shape.enum) ? shape.enum : null;
    if (fixed) {
        const values = fixed.filter((value): value is string => typeof value === 'string');
        if (!values.length) throw new Error('Expected string constraint');
        const alternative = values.find((value) => value !== values[0]);
        return [values[0]!, alternative ?? 'injected-value', alternative !== undefined];
    }
    const minimum = typeof shape.minLength === 'number' ? shape.minLength : 0;
    const maximum = typeof shape.maxLength === 'number' ? shape.maxLength : 128;
    const candidates = ['public-value', 'injected-value', 'public_value', 'injected_value',
        '#112233', '#445566', 'a', 'b', '1', '2'].map((value) =>
        value.padEnd(minimum, 'a').slice(0, maximum));
    const valid = [...new Set(candidates)].filter((value) =>
        value.length >= minimum && value.length <= maximum
        && (typeof shape.pattern !== 'string' || new RegExp(shape.pattern).test(value)));
    if (shape.format !== undefined) throw new Error('Review string format: ' + shape.format);
    if (!valid.length) throw new Error('Review string fixture: ' + JSON.stringify(shape));
    return [valid[0]!, valid[1] ?? 'injected-value', valid.length > 1];
}

function schemaAt(source: unknown, path: string): Schema {
    const shape = object(source);
    if (!path) return shape;
    const field = /^\.([^.[@\]]+)/.exec(path);
    if (field) return schemaAt(object(shape.properties)[field[1]!], path.slice(field[0].length));
    const branch = /^@(\d+)/.exec(path);
    if (branch) return schemaAt(variant(shape, (shape.oneOf as unknown[])[Number(branch[1])]), path.slice(branch[0].length));
    const index = /^\[(\d*)\]/.exec(path);
    if (index) {
        const prefix = Array.isArray(shape.prefixItems) ? shape.prefixItems : [];
        const position = index[1] ? Number(index[1]) : prefix.length;
        return schemaAt(position < prefix.length ? prefix[position] : shape.items, path.slice(index[0].length));
    }
    throw new Error('Unsupported schema target ' + path);
}

// These values exercise the real relay's string paths, body and query rendering.
// They are synthetic, never live Grid requests or authorization receipts.
function sample(schema: unknown): Sample {
    if (schema === true) return {};
    if (schema === false) return null;
    const shape = object(schema);
    if ('const' in shape) return shape.const as Sample;
    if (Array.isArray(shape.enum) && shape.enum.length) return shape.enum[0] as Sample;
    if (Array.isArray(shape.oneOf)) return sample(variant(shape, shape.oneOf[0]));
    switch (shape.type) {
        case 'string': return strings(shape)[0];
        case 'number':
        case 'integer': {
            const minimum = typeof shape.minimum === 'number' ? shape.minimum : 1;
            const exclusive = typeof shape.exclusiveMinimum === 'number' ? shape.exclusiveMinimum + 1 : minimum;
            const value = Math.max(minimum, exclusive);
            const result = shape.type === 'integer' ? Math.ceil(value) : value;
            if ((typeof shape.maximum === 'number' && result > shape.maximum)
                || (typeof shape.exclusiveMaximum === 'number' && result >= shape.exclusiveMaximum)) {
                throw new Error('Review numeric fixture: ' + JSON.stringify(shape));
            }
            return result;
        }
        case 'boolean': return true;
        case 'null': return null;
        case 'array': {
            const items = Array.isArray(shape.prefixItems) ? shape.prefixItems.map(sample) : [];
            const minimum = typeof shape.minItems === 'number' ? shape.minItems : 0;
            const maximum = typeof shape.maxItems === 'number' ? shape.maxItems : 400;
            const repeat = shape.items !== false;
            const length = Math.max(minimum, items.length + (repeat && items.length < maximum ? 1 : 0));
            if (length > maximum || (!repeat && length > items.length)) throw new Error('Review array fixture');
            while (items.length < length) items.push(sample(shape.items ?? true));
            return items;
        }
        case 'object':
            return Object.fromEntries(Object.entries(object(shape.properties ?? {})).map(([key, child]) => [key, sample(child)]));
        case undefined: return {};
        default: throw new Error('Unsupported privacy projection schema');
    }
}

function replaceAt(schema: unknown, value: Sample, path: string, replacement: Sample): Sample {
    if (!path) {
        if (replacement !== null && typeof replacement === 'object' && !Array.isArray(replacement)
            && value !== null && typeof value === 'object' && !Array.isArray(value)) {
            return { ...value, ...replacement };
        }
        return replacement;
    }
    const shape = object(schema);
    const branch = /^@(\d+)/.exec(path);
    if (branch) {
        const choices = shape.oneOf as unknown[];
        const selected = variant(shape, choices[Number(branch[1])]);
        return replaceAt(selected, sample(selected), path.slice(branch[0].length), replacement);
    }
    const field = /^\.([^.[@\]]+)/.exec(path);
    if (field) {
        const key = field[1]!;
        return {
            ...object(value) as Record<string, Sample>,
            [key]: replaceAt(object(shape.properties)[key], object(value)[key] as Sample, path.slice(field[0].length), replacement),
        };
    }
    const index = /^\[(\d*)\]/.exec(path);
    if (index) {
        const prefix = Array.isArray(shape.prefixItems) ? shape.prefixItems : [];
        const position = index[1] ? Number(index[1]) : prefix.length;
        const child = position < prefix.length ? prefix[position] : shape.items ?? true;
        const items = Array.isArray(value) ? [...value] : [];
        while (items.length <= position) items.push(null);
        items[position] = replaceAt(child, sample(child), path.slice(index[0].length), replacement);
        return items;
    }
    throw new Error('Unsupported privacy target path ' + path);
}

export function privacyProjectionFixture(catalog: readonly CatalogEntry[]) {
    const tools = catalog.map((entry) => {
        const [method, path] = entry.route.split(' ');
        return { name: entry.name, kind: entry.kind, method, path, input_schema: entry.input,
            ...(entry.wire_action ? { wire_action: entry.wire_action } : {}) };
    });
    const cases = privacyCases(catalog).map((target) => {
        const name = target.path.split(/[.@\[]/)[0]!;
        const entry = catalog.find((candidate) => candidate.name === name)!;
        const template = sample(entry.input);
        const tail = target.path.slice(name.length);
        const pair = target.kind === 'string' ? strings(schemaAt(entry.input, tail)) : null;
        const base = pair ? pair[0] : { public_key: [{ label: 'public-value' }] };
        const injected: Sample[] = pair ? [pair[1]] : [
            { private_key: [{ label: 'public-value' }] },
            { public_key: [{ label: 'injected-value' }] },
        ];
        return { name, path: target.path, kind: target.kind,
            safe: replaceAt(entry.input, template, tail, base),
            injectedSchemaValid: pair?.[2] ?? true,
            injected: injected.map((value) => replaceAt(entry.input, template, tail, value)),
        };
    });
    return { tools, cases };
}

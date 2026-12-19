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
        case 'string': return 'public-value';
        case 'number':
        case 'integer': return 1;
        case 'boolean': return true;
        case 'null': return null;
        case 'array': return [
            ...(Array.isArray(shape.prefixItems) ? shape.prefixItems.map(sample) : []),
            ...('items' in shape && shape.items !== false ? [sample(shape.items)] : []),
        ];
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
        const base = target.kind === 'string' ? 'public-value' : { public_key: [{ label: 'public-value' }] };
        const injected: Sample[] = target.kind === 'string' ? ['injected-value'] : [
            { private_key: [{ label: 'public-value' }] },
            { public_key: [{ label: 'injected-value' }] },
        ];
        return { name, path: target.path, kind: target.kind,
            safe: replaceAt(entry.input, template, tail, base),
            injected: injected.map((value) => replaceAt(entry.input, template, tail, value)),
        };
    });
    return { tools, cases };
}

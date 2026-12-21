import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { ROUTE_CLASS } from '../../src/api/route-class.js';
import { ROUTE_DID_POLICY } from '../../src/api/policy.js';
import { CATALOG } from '../../src/api/brain-catalog/index.js';
import {
    STAGE0_DIRECT_POLICY, STATEFUL_GET_ROUTES, directRouteFrontier,
    stage0DirectDisposition, stage0DirectPolicyViolations,
} from '../../src/api/brain-catalog/stage0-direct-policy.js';

const seed = Number(process.env.PBT_SEED ?? '1729');
const numRuns = Number(process.env.PBT_RUNS ?? '1000');
console.log(`[P-GOALDIRECT-01/02] seed=${seed} runs=${numRuns}`);
const generated = { seed, numRuns };
const routes = Object.keys(ROUTE_CLASS);
const covered = new Set(CATALOG.map(tool => tool.route));

function normalizePath(path: string): string {
    return path.replace(/\{[^/}]*\}|:[A-Za-z0-9_]+/g, ':').replace(/\.$/, '');
}

const repository = resolve(__dirname, '../../..');

// These are existing non-transport references in the Brain sources. They remain visible to this
// lexical check; they do not create authority or establish that a corresponding write was sent.
const referenceOnly: Readonly<Record<string, readonly string[]>> = {
    'POST /api/v1/brain/token/register': ['brain/src/noesis_brain/whisper/keyring.py'], // key documentation
    'POST /api/v1/brain/events/batch': ['brain/src/noesis_brain/wire/queue.py'], // documentation of queue receiver
    'PATCH /api/v1/civic/inbox/ack': ['brain-rs/server/src/grid.rs'], // activity classification
    'POST /api/v1/civic/presence': [
        'brain-rs/server/src/autonomy_peer/invitations.rs', // read
        'brain-rs/server/src/grid_explorer.rs', // desktop read
        'brain/src/noesis_brain/__main__.py', // heartbeat documentation
    ],
};

function* brainSources(directory: string, suffix: string): Generator<string> {
    for (const entry of readdirSync(resolve(repository, directory), { withFileTypes: true })) {
        const relative = `${directory}/${entry.name}`;
        if (entry.isDirectory()) yield* brainSources(relative, suffix);
        else if (entry.name.endsWith(suffix) && !entry.name.includes('test')) yield relative;
    }
}

describe('P-GOALDIRECT-01 direct route coverage', () => {
    it('classifies the assembled route frontier independently of catalog logic', () => {
        const expected = routes.filter(route => {
            const [method] = route.split(' ');
            const policy = ROUTE_DID_POLICY[route] ?? 'civic_did_required';
            return (!['GET', 'HEAD'].includes(method!) || STATEFUL_GET_ROUTES.includes(route)) &&
                ['public', 'civic_did_required', 'visitor_pass_or_civic_did', 'business_did_required'].includes(policy) &&
                !covered.has(route);
        });
        expect(stage0DirectPolicyViolations()).toEqual([]);
        expect(expected).toHaveLength(73);
        expect(STAGE0_DIRECT_POLICY.map(row => row.route).sort()).toEqual(expected.sort());
        expect(STAGE0_DIRECT_POLICY.filter(row => row.route.startsWith('GET '))).toHaveLength(3);
        expect(stage0DirectDisposition('POST /api/v1/brain/actions', 'civic_did_required')).toBe('unclassified');
        expect(stage0DirectDisposition('POST /api/v1/brain/h4-delivery/claim', 'civic_did_required')).toBe('restricted-service');
        expect(stage0DirectDisposition('POST /api/v1/brain/h4-delivery/:requestId/receipt', 'civic_did_required')).toBe('restricted-service');
        expect(stage0DirectDisposition('POST /api/v1/civic/message', 'civic_did_required')).toBe('blocked');
        expect(stage0DirectDisposition('POST /api/v1/portal/nous-alert', 'public')).toBe('non-brain');
    });

    it('checks current direct transport source anchors and detects new literal Brain references without review', () => {
        const directPaths = new Map(STAGE0_DIRECT_POLICY.map(row => [normalizePath(row.route.split(' ')[1]!), row]));
        const seen = new Set<string>();
        for (const row of STAGE0_DIRECT_POLICY) {
            for (const [file, needle] of row.sources) {
                expect(readFileSync(resolve(repository, file), 'utf8')).toContain(needle);
            }
        }
        for (const file of [
            ...brainSources('brain-rs/server/src', '.rs'), ...brainSources('brain/src/noesis_brain', '.py'),
        ]) {
            for (const line of readFileSync(resolve(repository, file), 'utf8').split('\n')) {
                if (/^\s*(\/\/|#|\*)/.test(line)) continue;
                for (const match of line.matchAll(/(?:\/portal)?\/api\/v1\/[a-zA-Z0-9_\/{:}.\-]+/g)) {
                    const row = directPaths.get(normalizePath(match[0]));
                    if (!row) continue;
                    seen.add(row.route);
                    expect(row.sources.some(([source]) => source === file) || referenceOnly[row.route]?.includes(file) === true,
                        `${row.route}: new Brain reference in ${file} requires source review`).toBe(true);
                }
            }
        }
        expect(seen.has('POST /api/v1/brain/events/batch')).toBe(true);
        expect(seen.has('GET /api/v1/p2p/signal/inbox')).toBe(true);
    });

    it('rejects additions, omissions, duplicates, policy changes and catalog overlap', () => {
        fc.assert(fc.property(fc.constantFrom(...STAGE0_DIRECT_POLICY), fc.uuid(), fc.integer({ min: 0, max: 4 }),
            (row, id, op) => {
                const testRoute = `POST /api/v1/unknown/${id}`;
                const errors = [
                    () => stage0DirectPolicyViolations([...routes, testRoute], { ...ROUTE_DID_POLICY, [testRoute]: 'public' }),
                    () => stage0DirectPolicyViolations(routes, ROUTE_DID_POLICY, CATALOG, STAGE0_DIRECT_POLICY.filter(r => r !== row)),
                    () => stage0DirectPolicyViolations(routes, ROUTE_DID_POLICY, CATALOG, [...STAGE0_DIRECT_POLICY, row]),
                    () => stage0DirectPolicyViolations(routes, { ...ROUTE_DID_POLICY, [row.route]: row.policy === 'public' ? 'civic_did_required' : 'public' }),
                    () => stage0DirectPolicyViolations(routes, ROUTE_DID_POLICY, [...CATALOG, { ...CATALOG[0]!, route: row.route }]),
                ][op]!();
                expect(errors.length).toBeGreaterThan(0);
            }), generated);
    });

    it('requires explicit classification for new reviewed effectful GET routes', () => {
        fc.assert(fc.property(fc.uuid(), id => {
            const route = `GET /api/v1/side-effect/${id}`;
            expect(directRouteFrontier([...routes, route], ROUTE_DID_POLICY, CATALOG, [...STATEFUL_GET_ROUTES, route])).toContain(route);
            expect(stage0DirectPolicyViolations([...routes, route], ROUTE_DID_POLICY, CATALOG, STAGE0_DIRECT_POLICY,
                [...STATEFUL_GET_ROUTES, route])).toContain(`unclassified direct route: ${route}`);
        }), generated);
    });
});

describe('P-GOALDIRECT-02 exact direct dispositions', () => {
    it('only recognizes reviewed route and exact policy, never inheriting catalog or unknown permissions', () => {
        fc.assert(fc.property(fc.constantFrom(...STAGE0_DIRECT_POLICY), fc.uuid(), (row, id) => {
            expect(stage0DirectDisposition(row.route, row.policy)).toBe(row.classification);
            expect(stage0DirectDisposition(row.route, `changed-${id}`)).toBe('unclassified');
            expect(stage0DirectDisposition(`${row.route}/${id}`, row.policy)).toBe('unclassified');
        }), generated);
        for (const value of ['constructor', 'toString', '__proto__', '']) {
            expect(stage0DirectDisposition(value, 'public')).toBe('unclassified');
        }
        for (const route of covered) expect(stage0DirectDisposition(route, ROUTE_DID_POLICY[route] ?? 'civic_did_required')).toBe('unclassified');
    });
});

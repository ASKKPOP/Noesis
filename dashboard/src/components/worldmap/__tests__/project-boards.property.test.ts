import fc from 'fast-check';
import { expect, it } from 'vitest';
import { acceptsBoardIntent } from '../board-intent';

const seed = Number(process.env.PBT_SEED ?? 121214);
const numRuns = Number(process.env.PBT_RUNS ?? 2000);

it('P-GBRD-04 opens only the current authorized display from the exact viewer', () => {
    console.log('P-GBRD-04', { seed, numRuns });
    const origin = 'https://noesiis.com';
    const valid = { source: 'noesis-grid-viewer', type: 'open_board', grid: 'genesis', space: 'commons-archive', slot: 'board-1' };
    fc.assert(fc.property(fc.boolean(), fc.boolean(), fc.boolean(), fc.boolean(),
        fc.oneof(fc.constant(valid), fc.jsonValue(),
            fc.tuple(fc.constantFrom(...Object.keys(valid), 'projectId'), fc.string()).map(([k, v]) => ({ ...valid, [k]: v }))),
        (trusted, fromViewer, inRoom, admitted, data) => {
            const ev = { origin: trusted ? origin : origin + '.invalid', fromViewer, data };
            const match = data !== null && typeof data === 'object' && Object.keys(data).length === 5 &&
                Object.entries(valid).every(([k, v]) => Reflect.get(data, k) === v);
            expect(acceptsBoardIntent(ev, origin, 'genesis', inRoom ? valid.space : null, admitted))
                .toBe(trusted && fromViewer && inRoom && admitted && match);
        }), { seed, numRuns });
    expect(acceptsBoardIntent({ origin, fromViewer: true, data: valid }, origin, 'other', valid.space, true)).toBe(false);
});

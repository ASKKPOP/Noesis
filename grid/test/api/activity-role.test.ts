import { expect, it } from 'vitest';
import fc from 'fast-check';
import type { Pool } from 'mysql2/promise';
import type { GridServices } from '../../src/api/server.js';
import { MovementComparisonStore } from '../../src/economy/movement-comparison.js';
import { PhysicsComparisonStore } from '../../src/economy/physics-comparison.js';
import { SpatialMap } from '../../src/space/map.js';

const civic = 'did:civic:noesis:member';

async function scopes(existence: string, status: string | null = 'active', frozen = 0, overdue = false, actor = civic, full = false) {
    const pool = {
        async query(sql: string, [grid, did]: string[]) {
            if (grid !== 'genesis' || did !== actor) throw new Error('Unscoped activity query');
            if (sql.includes('civic_did_registry')) return [status === null ? [] : [{ existence_did: existence, status, frozen }], []];
            if (sql.includes('FROM civic_dues')) return [overdue ? [{ status: 'delinquent', open_due: 1 }] : [], []];
            throw new Error('Unexpected activity scope query');
        },
    } as unknown as Pool;
    const space = new SpatialMap();
    for (const id of ['agora', 'library']) {
        space.addRegion({ id, name: id, description: '', regionType: 'public', capacity: 1, properties: {} });
    }
    space.addConnection({ fromRegion: 'agora', toRegion: 'library', travelCost: 2, bidirectional: true });
    space.placeNous(existence, 'agora');
    if (full) space.placeNous('did:noesis:occupant', 'library');
    const services = {
        gridName: 'genesis', space,
        registry: { get: (did: string) => did === existence ? { status: 'active', region: 'agora' } : undefined },
        coordinator: { getRunnerByCivicDid: () => ({ nousDid: existence, executeComparisonMove: () => true }) },
    } as unknown as GridServices;
    const physics = await new PhysicsComparisonStore(pool).scope('genesis', actor);
    const movement = await new MovementComparisonStore(pool, services).scope(actor, 'act_move', 'library');
    return [physics?.eligible, movement?.eligible];
}

it('P-ACTROLE-01 accepts the registered founding form in both activity scopes', async () => {
    expect(await scopes('did:noesis:founder-0')).toEqual([true, true]);
});

it('P-ACTROLE-01 preserves role, registration, freeze and dues gates for both Nous forms', async () => {
    const seed = Number(process.env.PBT_SEED ?? 1729);
    const numRuns = Number(process.env.PBT_RUNS ?? 1000);
    console.log(`[P-ACTROLE-01] seed=${seed} runs=${numRuns}`);
    await fc.assert(fc.asyncProperty(
        fc.nat(), fc.boolean(), fc.boolean(), fc.boolean(),
        async (suffix, canonical, frozen, overdue) => {
            const did = canonical ? `did:noesis:nous:member:${suffix}` : `did:noesis:founder-${suffix}`;
            const eligible = !frozen && !overdue;
            expect(await scopes(did, 'active', Number(frozen), overdue)).toEqual([eligible, eligible]);
            expect(await scopes(did, 'active', 0, false, civic, true)).toEqual([true, false]);
            const denied = [undefined, undefined];
            expect(await scopes(did, null)).toEqual(denied);
            expect(await scopes(did, 'active', 0, false, 'invalid')).toEqual(denied);
            expect(await scopes(did, 'revoked')).toEqual(denied);
            expect(await scopes(did, 'active', 2)).toEqual(denied);
            expect(await scopes(`did:noesis:human:${suffix}`)).toEqual(denied);
            expect(await scopes(`did:noesis:other:${suffix}`)).toEqual(denied);
            expect(await scopes(did, 'active', 0, false, `did:civic:noesis:human:${suffix}`)).toEqual(denied);
        },
    ), { seed, numRuns });
});

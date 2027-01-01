/**
 * P-PLACE-01 on the real route: an enrolled Nous with no runner posts its first act and it is
 * done (this answered 404 nous_runner_not_found before); a holder that is owed none gets 404.
 */
import { describe, it, expect, vi } from 'vitest';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';
import { buildServer } from '../../src/api/server.js';
import { GenesisLauncher } from '../../src/genesis/launcher.js';
import { TEST_CONFIG } from '../../src/genesis/presets.js';
import { GridCoordinator } from '../../src/integration/grid-coordinator.js';
import { NousRunner } from '../../src/integration/nous-runner.js';
import { createPlacer } from '../../src/integration/first-act-place.js';
import type { IBrainBridge } from '../../src/integration/types.js';

// The handlers behind actions Stage 0 closes to a Nous, tested with the gate held open (stage0-gate.property.test.ts tests the gate).
vi.mock('../../src/api/brain-catalog/stage0-gate.js', async (original) => ({
    ...(await original<object>()), stage0RouteDenies: () => false, stage0WireDenies: () => false,
}));

const NOUS = 'did:noesis:nous:june';
const CIVIC = 'did:civic:noesis:june-1';

async function server(existenceDid: string) {
    const { privateKey, publicKey } = await generateKeyPair('EdDSA', { crv: 'Ed25519' });
    const jwk = await exportJWK(publicKey);
    const rec = { brainDid: existenceDid, publicKeyJwk: { kty: jwk.kty, crv: jwk.crv, x: jwk.x, alg: 'EdDSA' }, issuedAt: 0, expiresAt: 4_000_000_000, revoked: false, operatorDid: null };
    const launcher = new GenesisLauncher(TEST_CONFIG);
    launcher.bootstrap({ skipSeedNous: true });
    const coordinator = new GridCoordinator(launcher);
    const bridge = { connected: false, sendTick: async () => [], sendMessage: async () => [], sendEvent: () => {} } as unknown as IBrainBridge;
    const placeOnFirstAct = createPlacer({
        civicHolder: async (c) => (c === CIVIC ? { existenceDid, status: 'active' } : null),
        publicKey: async () => 'pk',
        registry: launcher.registry, space: launcher.space,
        spawn: (n, d, k, r) => launcher.spawnNous(n, d, k, r),
        region: TEST_CONFIG.regions[0]!.id, coordinator,
        makeRunner: (nousDid, nousName) => new NousRunner({ nousDid, nousName, bridge, space: launcher.space, audit: launcher.audit, registry: launcher.registry, economy: launcher.economy }),
    });
    const app = buildServer({
        clock: launcher.clock, space: launcher.space, logos: launcher.logos, audit: launcher.audit, gridName: launcher.gridName,
        registry: launcher.registry, coordinator, placeOnFirstAct,
        brainTokenStore: { getByDid: async (d: string) => (d === existenceDid ? rec : null), isRevoked: async () => false } as never,
    });
    await app.ready();
    const jwt = await new SignJWT({ sub: CIVIC }).setProtectedHeader({ alg: 'EdDSA' }).setIssuer(existenceDid).setIssuedAt().setExpirationTime('1h').sign(privateKey);
    const post = (url: string, payload: unknown) => app.inject({ method: 'POST', url, headers: { authorization: `Bearer ${jwt}` }, payload: payload as object });
    return { app, launcher, post };
}
const speak = { tick: 1, actions: [{ action_type: 'speak', channel: 'agora', text: 'hello', metadata: {} }] };
const events = (l: GenesisLauncher) => l.audit.all().map((e) => e.eventType).filter((t) => t.startsWith('nous.'));

describe('POST /api/v1/brain/actions — first act of an enrolled Nous', () => {
    it('200: placed once, then speaks; the second act places nothing', async () => {
        const s = await server(NOUS);
        for (let i = 0; i < 2; i++) expect((await s.post('/api/v1/brain/actions', speak)).statusCode).toBe(200);
        expect(events(s.launcher)).toEqual(['nous.spawned', 'nous.spoke', 'nous.spoke']);
        expect(s.launcher.registry.get(NOUS)).toMatchObject({ name: 'june', balance_wei: 0, status: 'active' });
        await s.app.close();
    });
    it('a bad body places nobody', async () => {
        const s = await server(NOUS);
        expect((await s.post('/api/v1/brain/actions', { tick: -1, actions: [] })).statusCode).toBe(400);
        expect(events(s.launcher)).toEqual([]);
        await s.app.close();
    });
    it('a person gets no place (their token is not a Nous token: refused)', async () => {
        const s = await server('did:noesis:human:pat');
        const res = await s.post('/api/v1/brain/actions', speak);
        expect(res.statusCode).toBeGreaterThanOrEqual(400);
        expect(events(s.launcher)).toEqual([]);
        expect(s.launcher.registry.get('did:noesis:human:pat')).toBeUndefined();
        await s.app.close();
    });
});

/**
 * GET /api/v1/portal/traffic — signed-in people only (policy table), counts only.
 */
import { describe, it, expect } from 'vitest';
import { SignJWT } from 'jose';
import { buildServer } from '../../src/api/server.js';
import { WorldClock } from '../../src/clock/ticker.js';
import { SpatialMap } from '../../src/space/map.js';
import { LogosEngine } from '../../src/logos/engine.js';
import { AuditChain } from '../../src/audit/chain.js';
import { COOKIE_NAME, keyPairPromise } from '../../src/api/portal/auth.js';
import { WINDOW_MINUTES } from '../../src/traffic/traffic-counter.js';

async function cookie(): Promise<string> {
    const { privateKey } = await keyPairPromise;
    return new SignJWT({ did: 'did:noesis:human:visitor-a', eth_address: '0xaabb', grid_name: 'genesis' })
        .setProtectedHeader({ alg: 'ES256' }).setIssuedAt().setExpirationTime('1h').sign(privateKey);
}
const app = () => buildServer({
    clock: new WorldClock({ tickRateMs: 100_000 }), space: new SpatialMap(), logos: new LogosEngine(),
    audit: new AuditChain(), gridName: 'genesis', currentTick: () => 1,
});

describe('GET /api/v1/portal/traffic', () => {
    it('401 with no Portal session (policy portal_session_required)', async () => {
        const a = app(); await a.ready();
        const res = await a.inject({ method: 'GET', url: '/api/v1/portal/traffic' });
        expect(res.statusCode).toBe(401);
        await a.close();
    });

    it('200 for a signed-in person: one channel, an hour of minutes, counts only', async () => {
        const a = app(); await a.ready();
        const res = await a.inject({ method: 'GET', url: '/api/v1/portal/traffic', cookies: { [COOKIE_NAME]: await cookie() } });
        expect(res.statusCode).toBe(200);
        const body = res.json();
        expect(body.window_minutes).toBe(WINDOW_MINUTES);
        expect(body.channels).toHaveLength(1);
        expect(body.channels[0].channel).toBe('nous_grid');
        expect(body.channels[0].per_minute).toHaveLength(WINDOW_MINUTES);
        for (const p of body.channels[0].per_minute) expect(Object.keys(p).sort()).toEqual(['count', 'minute']);
        expect(res.headers['cache-control']).toBe('no-store');
        await a.close();
    });
});

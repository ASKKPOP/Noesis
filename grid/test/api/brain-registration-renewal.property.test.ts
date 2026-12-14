import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { describe, expect, it, vi } from 'vitest';
import fc from 'fast-check';
import { randomBytes } from 'node:crypto';
import { COOKIE_NAME, startSession } from '../../src/api/portal/auth.js';
import { InMemoryGovBillStore } from '../../src/gov/gov-bill-store.js';
import { brainJwt, pqKey, type TestKey } from '../helpers/brain-pq.js';
import { buildServer, type GridServices } from '../../src/api/server.js';
import * as rateLimits from '../../src/api/rate-limit/visitor-bucket.js';
import { logger } from '../../src/util/logger.js';
import { AuditChain } from '../../src/audit/chain.js';
import { CivicDidStore } from '../../src/civic-registry/civic-did-store.js';
import { WorldClock } from '../../src/clock/ticker.js';
import { BrainTokenStore } from '../../src/db/stores/brain-token-store.js';
import { LogosEngine } from '../../src/logos/engine.js';
import { SpatialMap } from '../../src/space/map.js';
import { sqlitePool } from '../helpers/sqlite-pool.js';

const gridName = 'Genesis';
const brain = 'did:noesis:sophia';
const civic = 'did:civic:noesis:sophia';
const manager = 'did:noesis:human:0x00000000000000000000000000000000000000a1';
const route = '/api/v1/civic/presence';
const day = 86_400;
const windowSeconds = 30 * day;
const unix = (year: number, month: number, date: number) => Date.UTC(year, month, date, 15, 28, 33) / 1000;

function expectedTerm(now: number) {
    const date = new Date(now * 1000);
    const target = (date.getUTCMonth() + 6) % 12;
    for (let d = date.getUTCDate(); d > 0; --d) {
        const candidate = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 6, d,
            date.getUTCHours(), date.getUTCMinutes(), date.getUTCSeconds()));
        if (candidate.getUTCMonth() === target) return candidate.getTime() / 1000;
    }
    throw new Error('No UTC date found');
}

async function fixture() {
    let now = unix(2030, 7, 31);
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now * 1000);
    const { db, pool } = sqlitePool();
    pool.execute ??= pool.query;
    db.function('UNIX_TIMESTAMP', () => now);
    db.exec('ALTER TABLE civic_did_registry ADD COLUMN frozen INTEGER DEFAULT 0; ALTER TABLE civic_dues ADD COLUMN due_tick INTEGER;');
    db.exec('CREATE TABLE operator_settings (grid_name TEXT, operator_did TEXT, settings TEXT);');
    const bound = await generateKeyPair('EdDSA');
    const wrong = await generateKeyPair('EdDSA');
    const publicJwk = JSON.stringify({ ...await exportJWK(bound.publicKey), alg: 'EdDSA' });
    const otherJwk = JSON.stringify({ ...await exportJWK(wrong.publicKey), alg: 'EdDSA' });
    db.prepare('INSERT INTO civic_did_registry VALUES (?,?,?,?,?,?,?,?)').run(gridName, civic, brain, '{}', 'active', 0, null, 0);
    db.prepare('INSERT INTO civic_did_registry VALUES (?,?,?,?,?,?,?,?)').run('elsewhere', civic, brain, '{}', 'active', 0, null, 0);
    db.prepare('INSERT INTO brain_tokens VALUES (?,?,?,?,?,?,?,?,?,?,?)')
        .run(gridName, brain, publicJwk, null, null, null, 1, now + day, 0, null, manager);
    db.prepare('INSERT INTO brain_tokens VALUES (?,?,?,?,?,?,?,?,?,?,?)')
        .run('elsewhere', brain, publicJwk, null, null, null, 1, now + day, 0, null, null);
    const baseStore = new BrainTokenStore({ gridName, pool });
    const svc = {
        gridName, pool, humanPool: pool, clock: new WorldClock({ tickRateMs: 100_000 }), space: new SpatialMap(),
        logos: new LogosEngine(), audit: new AuditChain(), civicDidStore: new CivicDidStore(pool),
        brainTokenStore: baseStore, currentTick: () => 10, govStore: new InMemoryGovBillStore(gridName),
        operatorAllowlist: new Map([[manager, { operatorId: 'op:11111111-1111-4111-8111-111111111111', tier: 1, source: 'db' }]]),
        presenceService: {
            async isFrozen(did: string) { return !!db.prepare('SELECT frozen FROM civic_did_registry WHERE grid_name=? AND civic_did=?').pluck().get(gridName, did); },
            async onHeartbeat() { return null; },
        },
    } as unknown as GridServices;
    const app = buildServer(svc);
    const auth = async (kind: 'correct' | 'none' | 'wrong' | 'wrongSub' | 'expiredBearer' | 'expMissing' = 'correct') => {
        if (kind === 'none') return {};
        const signer = new SignJWT({ sub: kind === 'wrongSub' ? 'did:civic:noesis:themis' : civic })
            .setIssuer(brain).setProtectedHeader({ alg: 'EdDSA' });
        if (kind !== 'expMissing') signer.setExpirationTime(kind === 'expiredBearer' ? 100 : now + 100);
        return { authorization: 'Bearer ' + await signer.sign(kind === 'wrong' ? wrong.privateKey : bound.privateKey) };
    };
    let requests = 0;
    const remoteAddress = () => '10.24.' + Math.floor(requests / 256) + '.' + (requests++ % 256);
    const snapshot = () => db.prepare('SELECT * FROM brain_tokens ORDER BY grid_name').all() as Record<string, unknown>[];
    return {
        db, svc, baseStore, otherJwk, snapshot,
        async asPq(method: 'POST' | 'GET', url: string, key: TestKey, payload?: object) {
            const token = await brainJwt(key, { iss: brain, sub: civic, exp: now + 100 });
            return app.inject({ method, url, headers: { authorization: 'Bearer ' + token }, payload });
        },
        async heartbeatWithSession() {
            const session = await startSession({ sub: civic }, 3600);
            return app.inject({ method: 'POST', url: route, headers: { authorization: 'Bearer ' + session }, payload: {} });
        },
        async overview() {
            const session = await startSession({ did: manager, grid_name: gridName }, 3600);
            return app.inject({ method: 'GET', url: '/api/v1/grid-manager/overview', cookies: { [COOKIE_NAME]: session } });
        },
        async heartbeat(kind?: Parameters<typeof auth>[0]) {
            return app.inject({ method: 'POST', url: route, headers: await auth(kind), payload: {}, remoteAddress: remoteAddress() });
        },
        setNow(t: number) { now = t; },
        setRow({ expires, revoked = false, frozen = false, active = true }:
        { expires: number; revoked?: boolean; frozen?: boolean; active?: boolean }) {
            db.prepare('UPDATE brain_tokens SET expires_at=?, revoked=?, public_key_jwk=? WHERE grid_name=? AND brain_did=?')
                .run(expires, Number(revoked), publicJwk, gridName, brain);
            db.prepare('UPDATE brain_tokens SET pq_public_key_jwk=NULL, pq_rebind_kid=NULL WHERE grid_name=? AND brain_did=?').run(gridName, brain);
            db.prepare('UPDATE civic_did_registry SET frozen=?,status=? WHERE grid_name=? AND civic_did=?')
                .run(Number(frozen), active ? 'active' : 'revoked', gridName, civic);
        },
        async close() { await app.close(); db.close(); clock.mockRestore(); },
    };
}

describe('registered Brain heartbeats', () => {
    it('extends current registration, even with concurrent heartbeats, without changing another row', async () => {
        const fixtureState = await fixture();
        try {
            const now = unix(2031, 7, 31);
            fixtureState.setNow(now);
            fixtureState.setRow({ expires: now + day });
            const before = fixtureState.snapshot();
            const replies = await Promise.all([fixtureState.heartbeat(), fixtureState.heartbeat()]);
            expect(replies.map(r => r.statusCode)).toEqual([200, 200]);
            expect(fixtureState.snapshot()).toEqual(before.map(row => row.grid_name === gridName
                ? { ...row, expires_at: unix(2032, 1, 29) } : row));
            fixtureState.setNow(now + day + 1);
            expect((await fixtureState.heartbeat()).statusCode).toBe(200);
            expect(fixtureState.snapshot()[0]?.expires_at).toBe(unix(2032, 1, 29));
        } finally { await fixtureState.close(); }
    });

    it('keeps the joined ML-DSA Brain active after its former expiry and allows settings to reload', async () => {
        const f = await fixture();
        try {
            const now = unix(2031, 7, 31);
            const oldExpiry = now + day;
            const pq = pqKey(randomBytes(32));
            f.setNow(now);
            f.setRow({ expires: oldExpiry });
            f.db.prepare('UPDATE brain_tokens SET pq_public_key_jwk=? WHERE grid_name=? AND brain_did=?')
                .run(JSON.stringify(pq.jwk), gridName, brain);
            expect((await f.heartbeat()).statusCode).toBe(401); // Classical token cannot renew a PQ binding.
            expect((await f.asPq('POST', route, pq, {})).statusCode).toBe(200);
            expect(f.snapshot()[0]?.expires_at).toBe(unix(2032, 1, 29));
            f.setNow(oldExpiry + 1);
            const settings = await f.asPq('GET', '/api/v1/operator/me/brain-settings', pq);
            expect(settings.statusCode, settings.body).toBe(200);
            const work = await f.asPq('GET', '/api/v1/civic/operations', pq);
            expect(work.statusCode, work.body).toBe(200);
            const result = await f.asPq('POST', '/api/v1/civic/operations', pq, { check_id: work.json().check_id, focus: 'idle' });
            expect(result.statusCode, result.body).toBe(200);
            expect((await f.overview()).json().genesis_duty).toContainEqual({
                name: 'Sophia', checked_at_ms: (oldExpiry + 1) * 1000, focus: 'idle', active: true,
            });
            f.setNow(unix(2032, 1, 29));
            expect((await f.asPq('POST', route, pq, {})).statusCode).toBe(200);
            expect(f.snapshot()[0]?.expires_at).toBe(unix(2032, 1, 29));
            const expired = await f.asPq('GET', '/api/v1/operator/me/brain-settings', pq);
            expect(expired.json()).toEqual({ error: 'brain_token_expired' });
        } finally { await f.close(); }
    });

    it.each(['key', 'pq_rebind', 'revoke', 'freeze', 'membership', 'elapsed'] as const)(
        'refuses renewal after a concurrent change to %s', async what => {
            const f = await fixture();
            try {
                const now = unix(2031, 7, 31);
                f.setNow(now);
                f.setRow({ expires: now + 1 });
                const original = f.baseStore.renewRegistration.bind(f.baseStore);
                const renew = vi.spyOn(f.baseStore, 'renewRegistration').mockImplementation(p => {
                    if (what === 'key') {
                        f.db.prepare('UPDATE brain_tokens SET public_key_jwk=? WHERE grid_name=? AND brain_did=?').run(f.otherJwk, gridName, brain);
                    } else if (what === 'pq_rebind') {
                        f.db.prepare('UPDATE brain_tokens SET pq_rebind_kid=? WHERE grid_name=? AND brain_did=?').run('held', gridName, brain);
                    } else if (what === 'revoke') {
                        f.db.prepare('UPDATE brain_tokens SET revoked=1 WHERE grid_name=? AND brain_did=?').run(gridName, brain);
                    } else if (what === 'freeze') {
                        f.db.prepare('UPDATE civic_did_registry SET frozen=1 WHERE grid_name=? AND civic_did=?').run(gridName, civic);
                    } else if (what === 'membership') {
                        f.db.prepare("UPDATE civic_did_registry SET status='revoked' WHERE grid_name=? AND civic_did=?").run(gridName, civic);
                    } else {
                        f.setNow(now + 1);
                    }
                    return original(p);
                });
                expect((await f.heartbeat()).statusCode).toBe(200);
                expect(renew).toHaveBeenCalledOnce();
                expect(f.snapshot()[0]?.expires_at).toBe(now + 1);
            } finally { await f.close(); }
        },
    );

    it('a Civic-DID session heartbeat cannot renew a Brain registration', async () => {
        const f = await fixture();
        try {
            const before = f.snapshot();
            expect((await f.heartbeatWithSession()).statusCode).toBe(200);
            expect(f.snapshot()).toEqual(before);
        } finally { await f.close(); }
    });

    it('P-BREN-01 and P-BREN-02. Signed, current, near-expiry registrations alone extend six UTC calendar months', async () => {
        // Generated dates jump backward across decades. The runtime rate limit is tested separately.
        const rateLimit = vi.spyOn(rateLimits, 'registerDidRateLimit').mockImplementation(() => {});
        const log = vi.spyOn(logger, 'info').mockImplementation(() => {});
        const fixtureState = await fixture();
        const seed = Number(process.env.PBT_SEED ?? 20261214);
        const numRuns = Number(process.env.PBT_RUNS ?? 10_000);
        console.info({ seed, numRuns });
        try {
            await fc.assert(fc.asyncProperty(fc.integer({ min: 2030, max: 2050 }), fc.integer({ min: 0, max: 11 }),
                fc.integer({ min: 1, max: 31 }),
                fc.constantFrom(-1, 0, 1, day, windowSeconds - 1, windowSeconds, windowSeconds + 1, 300 * day),
                fc.constantFrom('correct', 'correct', 'correct', 'none', 'wrong', 'wrongSub', 'expiredBearer', 'expMissing'),
                fc.boolean(), fc.boolean(), fc.boolean(), fc.constantFrom(0, 1, 30 * day, 160 * day, 182 * day),
                async (year, month, date, remaining, kind, revoked, frozen, active, elapsed) => {
                    const now = unix(year, month, date);
                    fixtureState.setNow(now);
                    fixtureState.setRow({ expires: now + remaining, revoked, frozen, active });
                    const before = fixtureState.snapshot();
                    let expires = now + remaining;
                    for (const instant of [now, now + elapsed]) {
                        fixtureState.setNow(instant);
                        const response = await fixtureState.heartbeat(kind);
                        const remainingTerm = expires - instant;
                        const canRenew = kind === 'correct' && !revoked && !frozen && active
                            && remainingTerm > 0 && remainingTerm <= windowSeconds;
                        if (canRenew) {
                            expect(response.statusCode, response.body).toBe(200);
                            expires = expectedTerm(instant);
                        }
                        expect(fixtureState.snapshot()).toEqual(before.map(row => row.grid_name === gridName
                            ? { ...row, expires_at: expires } : row));
                    }
                }), { seed, numRuns });
        } finally {
            await fixtureState.close();
            rateLimit.mockRestore();
            log.mockRestore();
        }
    }, 60_000);
});

/**
 * Test helpers for the border (D-V3-48 Area B): a Grid server with an injected border, a
 * controllable Portal standing, Brain keys and Portal session cookies.
 */
import { generateKeyPairSync, sign as cryptoSign } from 'node:crypto';
import { SignJWT } from 'jose';
import type { FastifyInstance } from 'fastify';
import { buildServer, type GridServices } from '../../src/api/server.js';
import { WorldClock } from '../../src/clock/ticker.js';
import { SpatialMap } from '../../src/space/map.js';
import { LogosEngine } from '../../src/logos/engine.js';
import { AuditChain } from '../../src/audit/chain.js';
import { GridRegistry, type GridVisibility } from '../../src/registry/grid-registry.js';
import { EARTH_ORBIT } from '../../src/registry/grid-environments.js';
import { COOKIE_NAME, keyPairPromise } from '../../src/api/portal/auth.js';
import { createImmigration, type Immigration, type ImmigrationMode } from '../../src/immigration/service.js';
import { InMemoryPassStore } from '../../src/immigration/pass-store.js';
import { challengeMessage } from '../../src/immigration/challenge.js';
import type { ForeignConfirmer } from '../../src/immigration/border-deps.js';
import type { PassportStanding, PortalIdentityService } from '../../src/portal-identity/types.js';
import { PortalIdentityError, passportKindOf } from '../../src/portal-identity/standing.js';

export const GRID = 'Genesis';

export const NOBODY: PassportStanding = { exists: false, kind: null, citizenOf: [], frozenIn: [], exiledFrom: [] };

/** A Portal standing the test sets per DID; `fail` makes every lookup throw (or hang). */
export class FakeStanding implements PortalIdentityService {
    readonly map = new Map<string, Partial<PassportStanding>>();
    fail: false | 'throw' | 'hang' = false;
    calls = 0;
    set(did: string, s: Partial<PassportStanding>): void { this.map.set(did, s); }
    async standing(did: string): Promise<PassportStanding> {
        this.calls++;
        const kind = passportKindOf(did); // throws PortalIdentityError('invalid_did') as the real one
        if (this.fail === 'throw') throw new Error('portal identity down');
        if (this.fail === 'hang') return new Promise(() => undefined);
        const s = this.map.get(did);
        if (!s) return NOBODY;
        return { exists: true, kind, citizenOf: [], frozenIn: [], exiledFrom: [], ...s };
    }
}
export { PortalIdentityError };

export interface BrainKey { x: string; jwk: Record<string, unknown>; sign(msg: Buffer): string }
export function brainKey(): BrainKey {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    const jwk = publicKey.export({ format: 'jwk' }) as Record<string, unknown>;
    return { x: String(jwk['x']), jwk: { kty: 'OKP', crv: 'Ed25519', x: jwk['x'] }, sign: (m) => cryptoSign(null, m, privateKey).toString('base64url') };
}

export class FakeBrainTokens {
    readonly keys = new Map<string, { publicKeyJwk: Record<string, unknown>; revoked: boolean }>();
    add(did: string, k: BrainKey, revoked = false): void { this.keys.set(did, { publicKeyJwk: k.jwk, revoked }); }
    async isRevoked(did: string): Promise<boolean> { return this.keys.get(did)?.revoked ?? false; }
    async getByDid(did: string) {
        const r = this.keys.get(did);
        return r ? { brainDid: did, publicKeyJwk: r.publicKeyJwk, issuedAt: 0, expiresAt: 9e9, revoked: r.revoked, operatorDid: null } : null;
    }
    async insert(): Promise<void> { /* first-registration-only; tests pre-seed keys */ }
}

export async function sessionCookie(did: string): Promise<string> {
    const { privateKey } = await keyPairPromise;
    return new SignJWT({ did, eth_address: '0xaabb', grid_name: GRID })
        .setProtectedHeader({ alg: 'ES256' }).setIssuedAt().setExpirationTime('1h').sign(privateKey);
}
export { COOKIE_NAME };

export interface Harness {
    app: FastifyInstance;
    immigration: Immigration;
    standing: FakeStanding;
    brains: FakeBrainTokens;
    audit: AuditChain;
    passStore: InMemoryPassStore;
    advance(ms: number): void;
    logs: string[];
}

export function makeHarness(o: {
    mode?: ImmigrationMode;
    visibility?: GridVisibility;
    foreign?: ForeignConfirmer;
    services?: Partial<GridServices>;
} = {}): Harness {
    let now = 1_800_000_000_000;
    const standing = new FakeStanding();
    const brains = new FakeBrainTokens();
    const audit = new AuditChain();
    const passStore = new InMemoryPassStore();
    const immigration = createImmigration({
        gridName: GRID, audit, tick: () => 7, now: () => now,
        standing, brainTokenStore: brains as never, passStore,
        mode: o.mode ?? 'enforce',
        lookupTimeoutMs: 150,
        ...(o.foreign ? { foreign: o.foreign } : {}),
    });
    const registry = new GridRegistry();
    registry.register({
        gridId: 'genesis', name: GRID, gridDomain: 'genesis.noesis', polisName: 'Genesis Polis',
        description: 'The first Grid.', status: 'active', environment: EARTH_ORBIT, visibility: o.visibility ?? 'public',
    });
    const app = buildServer({
        clock: new WorldClock({ tickRateMs: 100_000 }),
        space: new SpatialMap(),
        logos: new LogosEngine(),
        audit,
        gridName: GRID,
        gridRegistry: registry as never,
        immigration,
        brainTokenStore: brains as never,
        ...(o.services ?? {}),
    } as GridServices);
    return { app, immigration, standing, brains, audit, passStore, advance: (ms) => { now += ms; }, logs: [] };
}

/** A Nous passes the border by challenge: returns the admit response. */
export async function nousAdmit(h: Harness, did: string, key: BrainKey, opts: { replay?: { nonce: string; sig: string } } = {}) {
    let nonce: string; let sig: string;
    if (opts.replay) ({ nonce, sig } = opts.replay);
    else {
        const ch = await h.app.inject({ method: 'POST', url: '/api/v1/immigration/challenge', payload: { existence_did: did } });
        nonce = ch.json().nonce;
        sig = key.sign(challengeMessage('genesis', did, nonce));
    }
    const res = await h.app.inject({ method: 'POST', url: '/api/v1/immigration/admit', payload: { existence_did: did, proof: { kind: 'brain_sig', nonce, sig } } });
    return { res, nonce, sig };
}

/** The tables the info wall's residents count reads (P-IMMINFO-02), served by a fake pool (I/O only). */
export interface InfoTables {
    housed?: { grid_name: string; civic_did: unknown }[];
    civic?: { grid_name: string; civic_did: unknown; existence_did: unknown; status: unknown }[];
    /** Every query throws (the database is down). */
    down?: boolean;
}
export function infoPool(t: InfoTables): import('mysql2/promise').Pool {
    return {
        async query(sql: string, params: unknown[] = []) {
            if (t.down) throw new Error('db down');
            const s = sql.replace(/\s+/g, ' ');
            if (s.includes('FROM residence_assignments')) {
                return [(t.housed ?? []).filter((r) => r.grid_name === params[0]).map((r) => ({ civic_did: r.civic_did })), []];
            }
            if (s.includes('FROM civic_did_registry')) {
                return [(t.civic ?? []).filter((r) => r.grid_name === params[0])
                    .map((r) => ({ civic_did: r.civic_did, existence_did: r.existence_did, status: r.status })), []];
            }
            if (s.includes('FROM grid_zones') || s.includes('FROM zone_config')) return [[], []];
            throw new Error(`unexpected SQL: ${s}`);
        },
    } as unknown as import('mysql2/promise').Pool;
}

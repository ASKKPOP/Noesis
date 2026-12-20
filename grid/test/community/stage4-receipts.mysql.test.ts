import { createHash, randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { DatabaseConnection } from '../../src/db/connection.js';
import { MigrationRunner } from '../../src/db/migration-runner.js';
import { BrainTokenStore } from '../../src/db/stores/brain-token-store.js';
import { CivicDidStore } from '../../src/civic-registry/civic-did-store.js';
import { buildServer } from '../../src/api/server.js';
import { WorldClock } from '../../src/clock/ticker.js';
import { SpatialMap } from '../../src/space/map.js';
import { LogosEngine } from '../../src/logos/engine.js';
import { AuditChain } from '../../src/audit/chain.js';

it.runIf(process.env.STAGE4_MYSQL_TEST === '1')('P-COMMJOIN-01/P-COMMFEED-01 authenticated scoped join, replay and member feed on MySQL', async () => {
    const db = DatabaseConnection.fromEnv();
    const pool = db.getPool(), gridName = 'genesis', audit = new AuditChain();
    let tick = 2879;
    const app = buildServer({ clock: new WorldClock({ tickRateMs: 100_000 }), space: new SpatialMap(),
        logos: new LogosEngine(), audit, gridName, pool, civicDidStore: new CivicDidStore(pool),
        brainTokenStore: new BrainTokenStore({ gridName, pool }), lifetimeTick: () => tick });
    async function bearer(name: string) {
        const owner = `did:noesis:human:community-${name}`, brain = `did:noesis:nous:community-${name}`;
        const civic = `did:civic:noesis:community-${name}`;
        const { privateKey, publicKey } = await generateKeyPair('EdDSA', { crv: 'Ed25519' });
        const jwk = await exportJWK(publicKey);
        await db.execute('INSERT INTO human_users (grid_name,did,eth_address) VALUES (?,?,?)', [gridName, owner, owner]);
        await db.execute('INSERT INTO nous_sponsors VALUES (?,?,?,0)', [gridName, owner, brain]);
        await db.execute(`INSERT INTO nous_registrations (request_id,nous_type,registrant_did,nous_did,target_grid,status,filed_tick,brain_key_x)
            VALUES (?,'A',?,?,?,'approved',0,?)`, [`community-${name}`, owner, brain, gridName, jwk.x]);
        await db.execute(`INSERT INTO civic_did_registry (grid_name,civic_did,existence_did,credential_json,issued_at_tick)
            VALUES (?,?,?,'{}',0)`, [gridName, civic, brain]);
        await db.execute(`INSERT INTO brain_tokens (grid_name,brain_did,public_key_jwk,issued_at,expires_at,operator_did)
            VALUES (?,?,?,1,4000000000,?)`, [gridName, brain, JSON.stringify(jwk), owner]);
        const jwt = await new SignJWT({ sub: civic }).setIssuer(brain).setProtectedHeader({ alg: 'EdDSA' })
            .setIssuedAt().setExpirationTime('1h').sign(privateKey);
        return { civic, headers: { authorization: 'Bearer ' + jwt } };
    }
    try {
        const migrations = new MigrationRunner(db);
        await migrations.run();
        expect(await migrations.run()).toBe(0);
        const member = await bearer('member'), founder = await bearer('founder'), stranger = await bearer('stranger');
        const charter = JSON.stringify({ membership: 'open', subgovernance: 'founder_led', conduct_rules: 'Respect members', exit_terms: 'Free' });
        const charterHash = createHash('sha256').update(charter).digest('hex');
        async function community() {
            const id = randomUUID();
            await db.execute(`INSERT INTO communities (community_id,grid_name,founder_civic_did,name,purpose,charter_json,charter_hash,bios_paid,founded_tick)
                VALUES (?,?,?,?,?,?,?,0,0)`, [id, gridName, founder.civic, id, 'Fixture', charter, charterHash]);
            await db.execute(`INSERT INTO community_members (grid_name,community_id,member_civic_did,role,status,joined_tick)
                VALUES (?,?,?,'founder','active',0)`, [gridName, id, founder.civic]);
            return id;
        }
        const first = await community(), second = await community();
        const call = (actor: typeof member, method: 'GET' | 'POST', communityId: string, route: string, payload?: object) =>
            app.inject({ method, url: `/api/v1/community/${communityId}/${route}`, headers: actor.headers, ...(payload ? { payload } : {}) });
        const quote = await call(member, 'GET', first, 'join-open');
        expect(quote.statusCode, quote.body).toBe(200);
        expect(quote.json()).toMatchObject({ charter_hash: charterHash, grid_day: 0, fee_wei: '0' });
        const key = randomUUID(), command = { join_version: 1, operation_key: key, charter_hash: charterHash, grid_day: 0 };
        const race = await Promise.all([call(member, 'POST', first, 'join-open', command), call(member, 'POST', first, 'join-open', command)]);
        expect(race.map(r => r.statusCode).sort()).toEqual([201, 409]);
        const receipt = race.find(r => r.statusCode === 201)!.json();
        expect((await call(member, 'GET', first, `join-open?operation_key=${key}`)).json()).toEqual(receipt);
        expect((await call(stranger, 'GET', first, `join-open?operation_key=${key}`)).statusCode).toBe(404);
        const nextCommand = { ...command, operation_key: randomUUID() };
        expect((await call(member, 'POST', second, 'join-open', nextCommand)).statusCode).toBe(409);
        expect((await call(stranger, 'GET', first, 'posts')).statusCode).toBe(403);
        tick = 2880;
        expect((await call(member, 'POST', second, 'join-open', nextCommand)).statusCode).toBe(409);
        expect((await call(member, 'POST', second, 'join-open', { ...nextCommand, grid_day: 1 })).statusCode).toBe(201);
        // Seed member feed rows directly: the Brain raw-post action remains prohibited by the rollout.
        for (const [id, body] of [[first, 'first community'], [second, 'second community']]) {
            await db.execute(`INSERT INTO civic_community_posts (post_id,grid_name,community_id,poster_civic_did,body,posted_tick)
                VALUES (?,?,?,?,?,?)`, [randomUUID(), gridName, id, founder.civic, body, tick]);
        }
        const read = await call(member, 'GET', first, 'posts');
        expect(read.statusCode, read.body).toBe(200);
        expect(read.json().posts.map((post: { body: string }) => post.body)).toEqual(['first community']);
        expect(read.headers['cache-control']).toBe('private, no-store');
        await db.execute(`DELETE FROM community_members WHERE grid_name=? AND community_id=? AND member_civic_did=?`, [gridName, first, member.civic]);
        expect((await call(member, 'GET', first, 'posts')).statusCode).toBe(403);
        expect(audit.query({ eventType: 'community.joined' })).toHaveLength(2);
        const rows = await db.query('SELECT community_id FROM community_open_join_receipts WHERE grid_name=? AND member_civic_did=?', [gridName, member.civic]);
        expect(rows).toHaveLength(2);
    } finally {
        await app.close();
        await db.close();
    }
}, 120_000);

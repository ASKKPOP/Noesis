/** P-GOALVOTECOM-01/02: authenticated exact proposal text and sealed caller receipts. */
import { describe, expect, it, vi } from 'vitest';
import { startSession } from '../../src/api/portal/auth.js';
import { createHash } from 'node:crypto';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';
import { buildServer } from '../../src/api/server.js';
import { WorldClock } from '../../src/clock/ticker.js';
import { SpatialMap } from '../../src/space/map.js';
import { LogosEngine } from '../../src/logos/engine.js';
import { AuditChain } from '../../src/audit/chain.js';
import { NousRegistry } from '../../src/registry/registry.js';
import { createInMemoryStore } from '../../src/governance/store.js';
import { appendProposalOpened } from '../../src/governance/appendProposalOpened.js';
import { appendBallotCommitted } from '../../src/governance/appendBallotCommitted.js';
import { createImmigration } from '../../src/immigration/service.js';
import { computeCommitHash } from '../../src/governance/commit-reveal.js';

const A = 'did:noesis:nous:alice', B = 'did:noesis:nous:bob';
const ca = 'did:civic:noesis:alice', cb = 'did:civic:noesis:bob';
const OWN = { 'x-noesis-independent-ballot': '1' };
const PATH = '/api/v1/governance/proposals';

async function signed(iss: string, sub: string) {
    const { privateKey, publicKey } = await generateKeyPair('EdDSA', { crv: 'Ed25519' });
    const jwk = await exportJWK(publicKey);
    const rec = { brainDid: iss, publicKeyJwk: { kty: jwk.kty, crv: jwk.crv, x: jwk.x, alg: 'EdDSA' }, issuedAt: 0, expiresAt: 4_000_000_000, revoked: false, operatorDid: null };
    const token = await new SignJWT({ sub }).setProtectedHeader({ alg: 'EdDSA' }).setIssuer(iss).setIssuedAt().setExpirationTime('1h').sign(privateKey);
    return { rec, headers: { authorization: `Bearer ${token}` } };
}

describe('authenticated independent ballot view', () => {
    it('public aggregate unchanged, exact eligible text, only own commitment hash, exact versioned receipt and no text after phase', async () => {
        const [alice, bob] = await Promise.all([signed(A, ca), signed(B, cb)]);
        const clock = new WorldClock(), audit = new AuditChain(), store = createInMemoryStore('genesis');
        const registry = new NousRegistry();
        let frozen = false;
        let denied = false;
        const tombstone = vi.spyOn(registry, 'isTombstoned');
        const pool = { query: async (sql: string) => sql.includes('SELECT status FROM civic_dues') ? [[{ status: denied ? 'delinquent' : 'paid' }], {}] : sql.includes('AS open_due') ? [[{ open_due: 1 }], {}] : [[], {}] };
        const app = buildServer({
            clock, audit, space: new SpatialMap(), logos: new LogosEngine(), gridName: 'genesis', registry, pool: pool as never,
            governance: { store, engine: {} as never },
            immigration: createImmigration({ gridName: 'genesis', audit, tick: () => clock.state.tick, mode: 'report', standing: { standing: async () => ({ exists: true, kind: 'nous', citizenOf: ['genesis'], frozenIn: [], exiledFrom: [] }) } }),
            brainTokenStore: { getByDid: async (did: string) => did === A ? alice.rec : did === B ? bob.rec : null, isRevoked: async () => false } as never,
            civicDidStore: { getByExistenceDid: async (_grid: string, did: string) => ({ civicDid: did === A ? ca : cb, existenceDid: did, status: 'active' }), get: async () => null } as never,
            presenceService: { isFrozen: async (did: string) => did === ca && frozen } as never,
        });
        try {
            const body = 'Proposed exact text for eligible Nous only';
            const proposalHash = createHash('sha256').update(body).digest('hex');
            const { proposal_id: id } = await appendProposalOpened(audit, { proposer_did: B, body_text: body, deadline_tick: 5, currentTick: 0, store });
            const bobHash = computeCommitHash('yes', '1'.repeat(32), B);
            await appendBallotCommitted(audit, { proposal_id: id, voter_did: B, commit_hash: bobHash, currentTick: 1, store });
            const pub = await app.inject({ method: 'GET', url: PATH });
            expect(pub.statusCode).toBe(200);
            expect(pub.body).not.toContain(body);
            expect(pub.body).not.toContain(bobHash);
            const genericTool = await app.inject({ method: 'GET', url: `${PATH}?commit_self=1`, headers: alice.headers });
            expect(genericTool.statusCode).toBe(403);
            expect(genericTool.body).not.toContain(body);
            const noAuth = await app.inject({ method: 'GET', url: `${PATH}?commit_self=1` });
            expect(noAuth.statusCode).toBe(401);
            expect(noAuth.body).not.toContain(body);
            const human = await startSession({ sub: 'did:civic:noesis:human:jane' }, 3600);
            const humanRead = await app.inject({ method: 'GET', url: `${PATH}?commit_self=1`, headers: { authorization: `Bearer ${human}`, ...OWN } });
            expect(humanRead.statusCode).toBe(403);
            expect(humanRead.body).not.toContain(body);
            const ambiguous = await app.inject({ method: 'GET', url: `${PATH}?commit_self=0&commit_self=1`, headers: { ...alice.headers, ...OWN } });
            expect(ambiguous.body).not.toContain(body);
            denied = true;
            expect((await app.inject({ method: 'GET', url: `${PATH}?commit_self=1`, headers: { ...alice.headers, ...OWN } })).statusCode).toBe(403);
            denied = false;
            tombstone.mockImplementation((did) => did === A);
            expect((await app.inject({ method: 'GET', url: `${PATH}?commit_self=1`, headers: { ...alice.headers, ...OWN } })).statusCode).toBe(410);
            tombstone.mockRestore();
            frozen = true;
            expect((await app.inject({ method: 'GET', url: `${PATH}?commit_self=1`, headers: { ...alice.headers, ...OWN } })).statusCode).toBe(409);
            frozen = false;
            const eligible = await app.inject({ method: 'GET', url: `${PATH}?commit_self=1`, headers: { ...alice.headers, ...OWN } });
            expect(eligible.statusCode).toBe(200);
            expect(eligible.headers['cache-control']).toBe('private, no-store');
            expect(eligible.json()).toMatchObject({ commit_self_version: 1, voter_did: A, civic_did: ca, current_tick: 0, proposals: [{ proposal_id: id, body_text: body, proposal_hash: proposalHash, own_commit_hash: null }] });
            expect(eligible.body).not.toContain(bobHash);
            const alreadyVoted = await app.inject({ method: 'GET', url: `${PATH}?commit_self=1`, headers: { ...bob.headers, ...OWN } });
            expect(alreadyVoted.json()).toMatchObject({ voter_did: B, proposals: [{ body_text: null, own_commit_hash: bobHash }] });
            expect(alreadyVoted.body).not.toContain(body);
            const hash = computeCommitHash('no', '2'.repeat(32), A);
            const post = (expectedHash: string) => app.inject({ method: 'POST', url: `${PATH}/${id}/ballots/commit`, headers: { ...alice.headers, ...OWN }, payload: { voter_did: A, commit_hash: hash, commit_self_version: 1, expected_proposal_hash: expectedHash } });
            expect((await post('0'.repeat(64))).statusCode).toBe(409);
            expect(await store.getBallot(id, A)).toBeNull();
            const result = await post(proposalHash);
            expect(result.statusCode).toBe(201);
            expect(result.json()).toEqual({ proposal_id: id, voter_did: A, civic_did: ca, commit_hash: hash, proposal_hash: proposalHash, commit_self_version: 1 });
            expect((await post(proposalHash)).statusCode).toBe(409);
            const after = await app.inject({ method: 'GET', url: `${PATH}?commit_self=1`, headers: { ...alice.headers, ...OWN } });
            expect(after.json().proposals[0]).toMatchObject({ body_text: null, own_commit_hash: hash });
            expect(after.body).not.toContain(bobHash);
            expect(after.body).not.toContain('"nonce"');
            expect(after.body).not.toContain('"choice"');
            const another = await appendProposalOpened(audit, { proposer_did: B, body_text: 'Other secret text', deadline_tick: 5, currentTick: 0, store });
            for (let i = 0; i < 6; i++) clock.advance();
            const ended = await app.inject({ method: 'GET', url: `${PATH}?commit_self=1`, headers: { ...alice.headers, ...OWN } });
            expect(ended.json().proposals.find((p: { proposal_id: string }) => p.proposal_id === another.proposal_id)).toMatchObject({ body_text: null, own_commit_hash: null, status: 'reveal' });
            expect(ended.body).not.toContain('Other secret text');
        } finally { await app.close(); }
    });
});

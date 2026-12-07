/**
 * D-PQC-11 test helpers: credentials as each era of the Grid stored them, and the stateful sequence
 * (P-REISSUE-02, -03) that runs the real reissueCredentials against a registry and an independent
 * model. The vitest suite runs it on an in-memory registry with the stores' SQL rules
 * (MemRegistries); grid/scripts/check-credential-reissue-real-mysql.ts runs the same sequence on
 * the MySQL stores.
 */
import { isDeepStrictEqual } from 'node:util';
import type { KeyObject } from 'node:crypto';
import { CompactSign } from 'jose';
import * as fc from 'fast-check';
import {
    SUITES, keyringFromJwk, generatePrivateJwk, generateNodeKeyPair, verifyProofSet, suiteSetOf, type Keyring,
} from '../../src/crypto/suite.js';
import { proofOver, GRID_REGISTRY_DID } from '../../src/civic-registry/vc-builder.js';
import { reissueCredentials, type ReissueRegistry, type CredentialRow, type ReissueReport } from '../../src/civic-registry/reissue.js';

export type Reg = 'civic' | 'business';
/** p1: one ES256 proof with a kid (P1 .. D-PQC-03); preP1: one ES256 proof, no kid, by a key the
 *  Grid lost at its restart (before P1); ed: one EdDSA proof (credential=ed25519); set: the D-PQC-03
 *  proof set; pq: one ML-DSA-65 proof (credential=ml-dsa-65); tampered: a p1 proof over another
 *  body; garbage: an unreadable proof; none: no proof. */
export type Kind = 'p1' | 'preP1' | 'ed' | 'set' | 'pq' | 'tampered' | 'garbage' | 'none';
export const OLD_KINDS: readonly Kind[] = ['p1', 'preP1', 'ed'];

export interface Keys {
    /** What the Grid signs credentials with now (es256 + ml-dsa-65); it also holds p1's key. */
    ring: Keyring;
    p1: Keyring;
    ed: Keyring;
    pqOnly: Keyring;
    /** A key the Grid no longer has (pre-P1 credentials were signed with a per-process key). */
    lost: KeyObject;
}

export async function makeKeys(): Promise<Keys> {
    const p1 = await keyringFromJwk('credential', await generatePrivateJwk('credential', 'es256'));
    const now = await keyringFromJwk('credential',
        await generatePrivateJwk('credential', 'es256'), await generatePrivateJwk('credential', 'ml-dsa-65'));
    // Key files only accumulate (D-PQC-02): the Grid's credential ring still holds the P1 key.
    const ring: Keyring = { ...now, byKid: new Map([...now.byKid, ...p1.byKid]) };
    const ed = await keyringFromJwk('credential', await generatePrivateJwk('credential', 'ed25519'));
    const pqOnly = await keyringFromJwk('credential', await generatePrivateJwk('credential', 'ml-dsa-65'));
    return { ring, p1, ed, pqOnly, lost: generateNodeKeyPair('credential', 'es256').privateKey };
}

export interface Claims {
    id: string;
    validFrom: string;
    did: string;
    tick: number;
    /** civic: the existence DID; business: the owner's Civic-DID */
    other: string;
    name: string;
    category: string;
    jwk: boolean;
}

/** A credential body exactly as vc-builder builds it (same members, same order). */
export function bodyOf(reg: Reg, c: Claims): Record<string, unknown> {
    const subject = reg === 'civic'
        ? {
            id: c.did, existenceDid: c.other, civicRole: 'resident', issuedAtTick: c.tick,
            ...(c.jwk ? { existencePublicKeyJwk: { kty: 'OKP', crv: 'Ed25519', x: 'x'.repeat(43) } } : {}),
        }
        : { id: c.did, ownerCivicDid: c.other, businessName: c.name, category: c.category, issuedAtTick: c.tick };
    return {
        '@context': ['https://www.w3.org/ns/credentials/v2'],
        id: c.id,
        type: ['VerifiableCredential', reg === 'civic' ? 'CivicDIDCredential' : 'BusinessDIDCredential'],
        issuer: GRID_REGISTRY_DID,
        validFrom: c.validFrom,
        credentialSubject: subject,
        credentialStatus: {
            id: `${GRID_REGISTRY_DID}/status/${c.did}`,
            type: 'RegistryStatus',
            registryEndpoint: `/api/v1/registry/${reg === 'civic' ? 'civic' : 'business'}-did/${c.did}`,
        },
    };
}

/** The malformed proofs a row could hold: each one is unreadable (bad_proof). */
export const GARBAGE: readonly unknown[] = [
    'not-an-object', 7, null, true, {}, { type: 'JsonWebSignature2020' }, { jws: 42 },
    { jws: '' }, { jws: 'a.b' }, { jws: 'a.b.c.d' }, { jws: '!!!.e30.sig' },
    { jws: `${b64({ alg: 7 })}.e30.sig` }, { jws: `${b64({ kid: 'k' })}.e30.sig` }, { jws: `${b64([1])}.e30.sig` },
    { jws: `bm90IGpzb24.${b64({})}.sig` },
    { jws: `${b64({ alg: SUITES.es256.alg })}.bm90IGpzb24.sig` },
    { jws: `${b64({ alg: SUITES.es256.alg })}.${b64([1, 2])}.sig` },
    { jws: `${b64({ alg: SUITES.es256.alg })}..sig` },
];

function b64(v: unknown): string {
    return Buffer.from(JSON.stringify(v)).toString('base64url');
}

export interface Made {
    credential: Record<string, unknown>;
    /** The bytes the proof signed, when it is one readable proof. */
    payload: Uint8Array | null;
}

/** A credential of `kind`: its body, its proof as that era made it. `garbage` picks GARBAGE[g]. */
export async function credentialOf(keys: Keys, reg: Reg, c: Claims, kind: Kind, g = 0): Promise<Made> {
    const body = bodyOf(reg, c);
    const bytes = new TextEncoder().encode(JSON.stringify(body));
    switch (kind) {
        case 'p1': return { credential: { ...body, proof: await proofOver(keys.p1, bytes) }, payload: bytes };
        case 'ed': return { credential: { ...body, proof: await proofOver(keys.ed, bytes) }, payload: bytes };
        case 'pq': return { credential: { ...body, proof: await proofOver(keys.pqOnly, bytes) }, payload: bytes };
        case 'set': return { credential: { ...body, proof: await proofOver(keys.ring, bytes) }, payload: bytes };
        case 'preP1': {
            const jws = await new CompactSign(bytes).setProtectedHeader({ alg: SUITES.es256.alg }).sign(keys.lost);
            return { credential: { ...body, proof: { type: 'JsonWebSignature2020', jws } }, payload: bytes };
        }
        case 'tampered': {
            // The proof is over the true body; the row holds another tick.
            const proof = await proofOver(keys.p1, bytes);
            const other = bodyOf(reg, { ...c, tick: c.tick + 1 });
            return { credential: { ...other, proof }, payload: bytes };
        }
        case 'garbage': return { credential: { ...body, proof: GARBAGE[g % GARBAGE.length] }, payload: null };
        case 'none': return { credential: body, payload: null };
    }
}

export const claimsArb = (reg: Reg, did: fc.Arbitrary<string>): fc.Arbitrary<Claims> => fc.record({
    id: fc.uuid().map((u) => `urn:noesis:vc:${u}`),
    validFrom: fc.date({ min: new Date('2026-01-01T00:00:00Z'), max: new Date('2027-01-01T00:00:00Z'), noInvalidDate: true })
        .map((d) => d.toISOString()),
    did,
    tick: fc.oneof(fc.constantFrom(0, 1, 2 ** 31 - 1, 2 ** 32 - 2), fc.nat({ max: 2 ** 32 - 2 })),
    other: fc.oneof(fc.uuid().map((u) => (reg === 'civic' ? `did:noesis:nous:${u.slice(0, 8)}` : `did:civic:noesis:${u}`)),
        fc.constant(reg === 'civic' ? 'did:noesis:human:7d0b0c8e-1111-4222-8333-944455556666' : 'did:civic:noesis:human:x')),
    name: fc.string({ unit: 'grapheme', minLength: 1, maxLength: 24 }),
    category: fc.constantFrom('retail', 'services', 'café ☕', '製造'),
    jwk: fc.boolean(),
});

/** True when `proof` is a proof set the ring accepts with every suite of its set, over exactly `payload`. */
export async function isReissuedOver(ring: Keyring, proof: unknown, payload: Uint8Array): Promise<boolean> {
    if (!Array.isArray(proof)) return false;
    try {
        const out = await verifyProofSet(ring, proof.map((p: { jws?: unknown }) => p?.jws), suiteSetOf(ring));
        return Buffer.compare(Buffer.from(out), Buffer.from(payload)) === 0;
    } catch {
        return false;
    }
}

// ── The environment the sequence acts on ─────────────────────────────────────────────────────────

export interface StoredRow { status: string; frozen: boolean; credential: Record<string, unknown> }

/** What the sequence needs from a database: the two registries, an insert, the stores' own status
 *  changes, a read of one row, and the rows of the Grid. */
export interface Db {
    registries: Record<Reg, ReissueRegistry>;
    insert(reg: Reg, did: string, credential: Record<string, unknown>): Promise<void>;
    revoke(reg: Reg, did: string): Promise<void>;
    freeze(did: string): Promise<void>;
    unfreeze(did: string): Promise<void>;
    read(reg: Reg, did: string): Promise<StoredRow | null>;
    dids(): Promise<string[]>;
}

/** In memory, by the rules of the stores' SQL: rows are kept as JSON text (a database round trip);
 *  singleProofRows = proof not an array; replaceProof = JSON_SET on `$.proof` WHERE in force AND
 *  credential_json equals the credential read. */
export function memDb(): Db {
    const rows = new Map<string, { reg: Reg; status: string; frozen: boolean; json: string }>();
    const registry = (reg: Reg): ReissueRegistry => ({
        async singleProofRows(): Promise<CredentialRow[]> {
            const out: CredentialRow[] = [];
            for (const [did, r] of rows) {
                if (r.reg !== reg) continue;
                const credential = JSON.parse(r.json) as Record<string, unknown>;
                if (Array.isArray(credential['proof'])) continue;
                out.push({ did, inForce: r.status === 'active' && !r.frozen, credential });
            }
            return out;
        },
        async replaceProof(_g, did, credential, proof): Promise<boolean> {
            const r = rows.get(did);
            if (!r || r.reg !== reg || r.status !== 'active' || r.frozen) return false;
            const stored = JSON.parse(r.json) as Record<string, unknown>;
            if (!isDeepStrictEqual(stored, JSON.parse(JSON.stringify(credential)))) return false;
            r.json = JSON.stringify({ ...stored, proof });
            return true;
        },
    });
    return {
        registries: { civic: registry('civic'), business: registry('business') },
        async insert(reg, did, credential) { rows.set(did, { reg, status: 'active', frozen: false, json: JSON.stringify(credential) }); },
        async revoke(reg, did) { const r = rows.get(did)!; if (r.status === 'active') r.status = reg === 'civic' ? 'revoked' : 'dissolved'; },
        async freeze(did) { rows.get(did)!.frozen = true; },
        async unfreeze(did) { rows.get(did)!.frozen = false; },
        async read(_reg, did) {
            const r = rows.get(did);
            return r ? { status: r.status, frozen: r.frozen, credential: JSON.parse(r.json) as Record<string, unknown> } : null;
        },
        async dids() { return [...rows.keys()]; },
    };
}

/** The registries a run sees: each write may first crash (the process stops) or let a racing
 *  change land; successful writes are counted per DID. */
class Wire {
    writes = new Map<string, number>();
    crashAfter: number | null = null;
    race: { did: string; act: () => Promise<void> } | null = null;
    constructor(private readonly db: Db) {}
    registries(): Record<Reg, ReissueRegistry> {
        const wrap = (reg: Reg): ReissueRegistry => ({
            singleProofRows: (g) => this.db.registries[reg].singleProofRows(g),
            replaceProof: async (g, did, credential, proof) => {
                if (this.crashAfter !== null) {
                    if (this.crashAfter === 0) throw new Error('crash');
                    this.crashAfter -= 1;
                }
                if (this.race && this.race.did === did) { const r = this.race; this.race = null; await r.act(); }
                const ok = await this.db.registries[reg].replaceProof(g, did, credential, proof);
                if (ok) this.writes.set(did, (this.writes.get(did) ?? 0) + 1);
                return ok;
            },
        });
        return { civic: wrap('civic'), business: wrap('business') };
    }
}

interface MRow {
    reg: Reg; did: string; kind: Kind; original: Record<string, unknown>; payload: Uint8Array | null;
    status: 'active' | 'out'; frozen: boolean; outProof: unknown;
}
interface Model { rows: MRow[] }
interface Real { db: Db; wire: Wire; keys: Keys; grid: string; next: () => string }

const inForce = (m: MRow): boolean => m.status === 'active' && !m.frozen;
const eligible = (m: MRow): boolean => OLD_KINDS.includes(m.kind) && inForce(m);
const run = (r: Real): Promise<ReissueReport> => reissueCredentials({ gridName: r.grid, ring: r.keys.ring, registries: r.wire.registries() });

/** Every invariant of P-REISSUE-01..03, after every step. */
async function check(m: Model, r: Real): Promise<void> {
    const dids = new Set(await r.db.dids());
    if (dids.size !== m.rows.length || m.rows.some((x) => !dids.has(x.did))) throw new Error('a row was added or removed');
    for (const x of m.rows) {
        const s = (await r.db.read(x.reg, x.did))!;
        const { proof, ...body } = s.credential;
        const { proof: was, ...wasBody } = x.original;
        if (!isDeepStrictEqual(body, wasBody)) throw new Error(`${x.did}: the body changed`);
        const status = x.status === 'active' ? 'active' : (x.reg === 'civic' ? 'revoked' : 'dissolved');
        if (s.status !== status || s.frozen !== x.frozen) throw new Error(`${x.did}: status or freeze changed`);
        if ((r.wire.writes.get(x.did) ?? 0) > 1) throw new Error(`${x.did}: re-issued twice`);
        if (!inForce(x) && !isDeepStrictEqual(proof, x.outProof)) throw new Error(`${x.did}: written while out of force`);
        if (isDeepStrictEqual(proof, was)) continue;
        if (!OLD_KINDS.includes(x.kind) || !(await isReissuedOver(r.keys.ring, proof, x.payload!))) {
            throw new Error(`${x.did} (${x.kind}): the proof changed to something else`);
        }
    }
}

type Cmd = fc.AsyncCommand<Model, Real>;

class Add implements Cmd {
    constructor(readonly reg: Reg, readonly kind: Kind, readonly c: Claims, readonly g: number) {}
    check(): boolean { return true; }
    async run(m: Model, r: Real): Promise<void> {
        const did = `${this.reg === 'civic' ? 'did:civic:noesis' : 'did:biz:noesis'}:${r.next()}`;
        const made = await credentialOf(r.keys, this.reg, { ...this.c, did }, this.kind, this.g);
        await r.db.insert(this.reg, did, made.credential);
        m.rows.push({ reg: this.reg, did, kind: this.kind, original: made.credential, payload: made.payload, status: 'active', frozen: false, outProof: null });
        await check(m, r);
    }
    toString(): string { return `Add(${this.reg},${this.kind})`; }
}

async function proofNow(r: Real, x: MRow): Promise<unknown> {
    return (await r.db.read(x.reg, x.did))!.credential['proof'];
}

class Revoke implements Cmd {
    constructor(readonly i: number) {}
    check(m: Model): boolean { return m.rows.some((x) => x.status === 'active'); }
    async run(m: Model, r: Real): Promise<void> {
        const live = m.rows.filter((x) => x.status === 'active');
        const x = live[this.i % live.length]!;
        await r.db.revoke(x.reg, x.did);
        if (inForce(x)) x.outProof = await proofNow(r, x);
        x.status = 'out';
        await check(m, r);
    }
    toString(): string { return `Revoke(${this.i})`; }
}

class Freeze implements Cmd {
    constructor(readonly i: number, readonly on: boolean) {}
    private pick(m: Model): MRow[] { return m.rows.filter((x) => x.reg === 'civic' && x.frozen !== this.on && (this.on ? x.status === 'active' : true)); }
    check(m: Model): boolean { return this.pick(m).length > 0; }
    async run(m: Model, r: Real): Promise<void> {
        const xs = this.pick(m);
        const x = xs[this.i % xs.length]!;
        if (this.on) { await r.db.freeze(x.did); x.outProof = await proofNow(r, x); } else await r.db.unfreeze(x.did);
        x.frozen = this.on;
        await check(m, r);
    }
    toString(): string { return `${this.on ? 'Freeze' : 'Unfreeze'}(${this.i})`; }
}

/** A clean run: every eligible row gets its proof set, nothing else changes, and a second run then
 *  does nothing (P-REISSUE-03). */
class Run implements Cmd {
    check(): boolean { return true; }
    async run(m: Model, r: Real): Promise<void> {
        const before = new Map<string, unknown>();
        for (const x of m.rows) before.set(x.did, await proofNow(r, x));
        const want = m.rows.filter((x) => eligible(x) && !Array.isArray(before.get(x.did))).length;
        const rep = await run(r);
        if (rep.reissued !== want || rep.lost !== 0) throw new Error(`run: reissued ${rep.reissued} lost ${rep.lost}, want ${want}`);
        const refused = m.rows.filter((x) => inForce(x) && ['tampered', 'garbage', 'none'].includes(x.kind)).length;
        if (rep.refused.length !== refused) throw new Error(`run: refused ${rep.refused.length}, want ${refused}`);
        await check(m, r);
        for (const x of m.rows.filter(eligible)) {
            if (!(await isReissuedOver(r.keys.ring, await proofNow(r, x), x.payload!))) throw new Error(`${x.did}: not re-issued by a clean run`);
        }
        const again = await run(r);
        if (again.reissued !== 0 || again.lost !== 0) throw new Error('a second run wrote something');
        await check(m, r);
    }
    toString(): string { return 'Run'; }
}

/** A run during which, just before its write of one row, that row is revoked, frozen, or written by
 *  another run: the write does not happen and nothing is lost (P-REISSUE-02/03). */
class Race implements Cmd {
    constructor(readonly i: number, readonly what: 'revoke' | 'freeze' | 'other') {}
    private pick(m: Model): MRow[] {
        return m.rows.filter((x) => eligible(x) && !Array.isArray(x.original['proof']) && (this.what !== 'freeze' || x.reg === 'civic'));
    }
    check(): boolean { return true; }
    async run(m: Model, r: Real): Promise<void> {
        const xs = (await Promise.all(this.pick(m).map(async (x) => ({ x, p: await proofNow(r, x) })))).filter((y) => !Array.isArray(y.p)).map((y) => y.x);
        if (xs.length === 0) return;
        const x = xs[this.i % xs.length]!;
        r.wire.race = {
            did: x.did,
            act: async () => {
                if (this.what === 'revoke') { x.outProof = await proofNow(r, x); await r.db.revoke(x.reg, x.did); x.status = 'out'; }
                else if (this.what === 'freeze') { x.outProof = await proofNow(r, x); await r.db.freeze(x.did); x.frozen = true; }
                else await run(r); // another Grid process (its run sees no race: it is disarmed)
            },
        };
        const rep = await run(r);
        r.wire.race = null;
        if (rep.lost < 1) throw new Error(`race ${this.what}: the stale write was not refused`);
        await check(m, r);
    }
    toString(): string { return `Race(${this.i},${this.what})`; }
}

/** The process stops before its n-th write; then a fresh run completes the work. */
class Crash implements Cmd {
    constructor(readonly n: number) {}
    check(): boolean { return true; }
    async run(m: Model, r: Real): Promise<void> {
        r.wire.crashAfter = this.n;
        await run(r).catch((err: Error) => { if (err.message !== 'crash') throw err; });
        r.wire.crashAfter = null;
        await check(m, r);
    }
    toString(): string { return `Crash(${this.n})`; }
}

/** Two runs at once (two Grid processes): each row is written once, by one of them. */
class Concurrent implements Cmd {
    check(): boolean { return true; }
    async run(m: Model, r: Real): Promise<void> {
        const want = (await Promise.all(m.rows.filter(eligible).map((x) => proofNow(r, x)))).filter((p) => !Array.isArray(p)).length;
        const [a, b] = await Promise.all([run(r), run(r)]);
        if (a.reissued + b.reissued !== want) throw new Error(`concurrent: ${a.reissued}+${b.reissued}, want ${want}`);
        await check(m, r);
    }
    toString(): string { return 'Concurrent'; }
}

export function commandsArb(maxCommands: number): fc.Arbitrary<Iterable<Cmd>> {
    const reg = fc.constantFrom<Reg>('civic', 'business');
    const kind = fc.constantFrom<Kind>('p1', 'p1', 'preP1', 'ed', 'set', 'pq', 'tampered', 'garbage', 'none');
    const add = fc.tuple(reg, kind, fc.nat({ max: GARBAGE.length - 1 })).chain(([g, k, n]) =>
        claimsArb(g, fc.constant('')).map((c) => new Add(g, k, c, n) as Cmd));
    return fc.commands([
        add, add, add, add,
        fc.nat().map((i) => new Revoke(i) as Cmd),
        fc.tuple(fc.nat(), fc.boolean()).map(([i, on]) => new Freeze(i, on) as Cmd),
        fc.constant(new Run() as Cmd),
        fc.tuple(fc.nat(), fc.constantFrom<'revoke' | 'freeze' | 'other'>('revoke', 'freeze', 'other')).map(([i, w]) => new Race(i, w) as Cmd),
        fc.nat({ max: 3 }).map((n) => new Crash(n) as Cmd),
        fc.constant(new Concurrent() as Cmd),
    ], { maxCommands, size: 'max' });
}

/** One generated sequence on a fresh database: `fresh` makes it (a new grid name on MySQL). */
export async function runSequence(keys: Keys, cmds: Iterable<Cmd>, fresh: () => Promise<{ db: Db; grid: string }>): Promise<void> {
    const { db, grid } = await fresh();
    let n = 0;
    await fc.asyncModelRun(() => ({
        model: { rows: [] } as Model,
        real: { db, wire: new Wire(db), keys, grid, next: () => `${grid}-${(n += 1)}` } as Real,
    }), cmds);
}

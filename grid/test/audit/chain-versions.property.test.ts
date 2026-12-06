/**
 * Audit chain hash versions (D-AUDIT-01): P-AUDIT-01, P-AUDIT-02, P-AUDIT-03, on the real
 * AuditChain against an independent model of the two hash texts.
 *
 * Chains are built from generated events (canonical, by `append`) and from generated legacy rows
 * (hashed here, in the recorded key order, then stored in MySQL's key order as prod holds them).
 * Every generated change to a chain must be found at the exact entry. FC_SEED repeats a run
 * (printed either way); FC_RUNS sets the cases per property (default 1000).
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { AuditChain, LEGACY_KEY_ORDER, LEGACY_LAST_CREATED_AT } from '../../src/audit/chain.js';
import type { AuditEntry } from '../../src/audit/types.js';

const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : Math.floor(Math.random() * 2 ** 31);
const RUNS = process.env.FC_RUNS ? Number(process.env.FC_RUNS) : 1000;
console.log(`[audit chain version properties] seed=${SEED} runs=${RUNS}`);
const opts = { seed: SEED, numRuns: RUNS };

const GENESIS = '0'.repeat(64);
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

// ── independent model of the two hash texts ──────────────────────────────────
const sorted = (v: unknown): string => {
    if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
    if (Array.isArray(v)) return '[' + v.map(sorted).join(',') + ']';
    const o = v as Record<string, unknown>;
    return '{' + Object.keys(o).sort().map(k => JSON.stringify(k) + ':' + sorted(o[k])).join(',') + '}';
};
const canonHash = (prev: string, ty: string, actor: string, payload: unknown, t: number) =>
    sha(`${prev}|${ty}|${actor}|${sorted(payload)}|${t}`);
const legacyHash = (prev: string, ty: string, actor: string, payload: Record<string, unknown>, t: number, order: readonly string[]) => {
    const o: Record<string, unknown> = {};
    for (const k of order) o[k] = payload[k];
    return sha(`${prev}|${ty}|${actor}|${JSON.stringify(o)}|${t}`);
};

/** What a MySQL JSON column does to key order: values kept, order changed (shorter keys first). */
const mysqlOrder = (v: unknown): unknown => {
    if (v === null || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.map(mysqlOrder);
    const o = v as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(o).sort((a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0))) out[k] = mysqlOrder(o[k]);
    return out;
};
const stored = (e: AuditEntry): AuditEntry => ({ ...e, payload: mysqlOrder(e.payload) as Record<string, unknown> });

// ── generators ───────────────────────────────────────────────────────────────
const scalar = fc.oneof(fc.integer({ min: -1000, max: 1_000_000 }), fc.string({ maxLength: 12 }), fc.boolean(), fc.constant(null));
const jsonValue: fc.Arbitrary<unknown> = fc.letrec(tie => ({
    v: fc.oneof({ depthSize: 'small', maxDepth: 3 }, scalar,
        fc.array(tie('v'), { maxLength: 3 }),
        fc.dictionary(fc.string({ minLength: 1, maxLength: 8 }), tie('v'), { maxKeys: 4 })),
})).v;
const payloadArb = fc.dictionary(fc.string({ minLength: 1, maxLength: 8 }), jsonValue, { maxKeys: 5 }) as fc.Arbitrary<Record<string, unknown>>;
const typeArb = fc.oneof(fc.constantFrom('tick', 'nous.spawned', 'bios.birth', 'grid.started'), fc.string({ minLength: 1, maxLength: 10 }));
const eventArb = fc.record({ ty: typeArb, actor: fc.constantFrom('system', 'did:noesis:a', 'did:noesis:b'), payload: payloadArb });

const canonChain = (events: { ty: string; actor: string; payload: Record<string, unknown> }[]) => {
    const c = new AuditChain();
    for (const e of events) c.append(e.ty, e.actor, e.payload);
    return c;
};
const reload = (entries: AuditEntry[]) => { const c = new AuditChain(); c.loadEntries(entries); return c; };

/** A legacy-hashed row of a recorded type, created at or before the boundary. */
const legacyRowArb = (prev: string) => fc.record({
    ty: fc.constantFrom(...Object.keys(LEGACY_KEY_ORDER)),
    actor: fc.constantFrom('system', 'did:noesis:a'),
    t: fc.integer({ min: 1_780_000_000_000, max: LEGACY_LAST_CREATED_AT }),
    vals: fc.array(scalar, { minLength: 4, maxLength: 4 }),
}).map(({ ty, actor, t, vals }) => {
    const order = LEGACY_KEY_ORDER[ty];
    const payload: Record<string, unknown> = {};
    order.forEach((k, i) => { payload[k] = vals[i]; });
    return { ty, actor, t, payload, hash: legacyHash(prev, ty, actor, payload, t, order) };
});

/** A chain of n legacy rows followed by m canonical rows; entries returned in stored (MySQL) form. */
const mixedChainArb = fc.tuple(fc.integer({ min: 0, max: 6 }), fc.array(eventArb, { maxLength: 6 })).chain(([n, later]) =>
    fc.array(fc.record({ ty: fc.constantFrom(...Object.keys(LEGACY_KEY_ORDER)), actor: fc.constantFrom('system', 'did:noesis:a'),
        t: fc.integer({ min: 1_780_000_000_000, max: LEGACY_LAST_CREATED_AT }), vals: fc.array(scalar, { minLength: 4, maxLength: 4 }) }),
        { minLength: n, maxLength: n }).map(legacy => {
        const entries: AuditEntry[] = [];
        let prev = GENESIS;
        for (const r of legacy) {
            const order = LEGACY_KEY_ORDER[r.ty];
            const payload: Record<string, unknown> = {}; order.forEach((k, i) => { payload[k] = r.vals[i]; });
            const h = legacyHash(prev, r.ty, r.actor, payload, r.t, order);
            entries.push({ id: entries.length + 1, eventType: r.ty, actorDid: r.actor, payload, prevHash: prev, eventHash: h, createdAt: r.t });
            prev = h;
        }
        let t = LEGACY_LAST_CREATED_AT;
        for (const e of later) {
            t += 1;
            const h = canonHash(prev, e.ty, e.actor, e.payload, t);
            entries.push({ id: entries.length + 1, eventType: e.ty, actorDid: e.actor, payload: e.payload, prevHash: prev, eventHash: h, createdAt: t });
            prev = h;
        }
        return entries.map(stored);
    }));

describe('P-AUDIT-01 — a canonical chain verifies, and every change to it is found', () => {
    it('an untouched chain verifies, with no legacy rows, also after the MySQL key reorder', () => {
        fc.assert(fc.property(fc.array(eventArb, { maxLength: 8 }), events => {
            const c = canonChain(events);
            expect(c.verify()).toEqual({ valid: true, legacyHashed: 0 });
            expect(reload(c.all().map(stored)).verify()).toEqual({ valid: true, legacyHashed: 0 });
        }), opts);
    });

    it('changing the type, actor, time, a payload value or either hash of one entry is found at that entry', () => {
        const change = fc.constantFrom('type', 'actor', 'time', 'payload', 'eventHash', 'prevHash');
        fc.assert(fc.property(fc.array(eventArb, { minLength: 1, maxLength: 8 }), fc.nat(), change, fc.string({ minLength: 1, maxLength: 6 }), (events, pick, what, salt) => {
            const entries = canonChain(events).all();
            const i = pick % entries.length;
            const e = { ...entries[i] };
            if (what === 'type') e.eventType = e.eventType + salt;
            if (what === 'actor') e.actorDid = e.actorDid + salt;
            if (what === 'time') e.createdAt += 1 + (salt.length % 5);
            if (what === 'payload') e.payload = { ...e.payload, [`k_${salt}`]: salt };
            if (what === 'eventHash') e.eventHash = sha(salt);
            if (what === 'prevHash') e.prevHash = sha(salt);
            entries[i] = e;
            const r = reload(entries).verify();
            expect(r.valid).toBe(false);
            expect(r.brokenAt).toBe(i);
            expect(r.brokenId).toBe(e.id);
            expect(r.reason).toBe(what === 'prevHash' ? 'prev_hash' : 'event_hash');
        }), opts);
    });

    it('removing an entry that is not the last, or swapping two, is found where the chain first disagrees', () => {
        fc.assert(fc.property(fc.array(eventArb, { minLength: 3, maxLength: 8 }), fc.nat(), fc.boolean(), (events, pick, doSwap) => {
            const entries = canonChain(events).all();
            const i = pick % (entries.length - 1);
            if (doSwap) { [entries[i], entries[i + 1]] = [entries[i + 1], entries[i]]; }
            else entries.splice(i, 1);
            const r = reload(entries).verify();
            expect(r.valid).toBe(false);
            expect(r.brokenAt).toBe(i);
        }), opts);
    });
});

describe('P-AUDIT-02 — the legacy version is a closed rule', () => {
    it('a legacy chain (recorded types, by the boundary, in the recorded order, stored in MySQL order) verifies and is counted', () => {
        fc.assert(fc.property(mixedChainArb, entries => {
            const legacyCount = entries.filter(e => e.createdAt <= LEGACY_LAST_CREATED_AT).length;
            expect(reload(entries).verify()).toEqual({ valid: true, legacyHashed: legacyCount });
        }), opts);
    });

    const base = fc.constantFrom(...Object.keys(LEGACY_KEY_ORDER));
    const refused = (mutate: (ty: string, payload: Record<string, unknown>, t: number) => { ty: string; payload: Record<string, unknown>; t: number; order: readonly string[] }) =>
        fc.assert(fc.property(base, fc.array(scalar, { minLength: 4, maxLength: 4 }), (ty, vals) => {
            const order = LEGACY_KEY_ORDER[ty];
            const payload: Record<string, unknown> = {}; order.forEach((k, i) => { payload[k] = vals[i]; });
            const m = mutate(ty, payload, LEGACY_LAST_CREATED_AT - 5);
            const h = legacyHash(GENESIS, m.ty, 'system', m.payload, m.t, m.order);
            // Where the legacy text happens to equal the canonical one the row is a valid canonical row.
            fc.pre(h !== canonHash(GENESIS, m.ty, 'system', m.payload, m.t));
            const entry = stored({ id: 1, eventType: m.ty, actorDid: 'system', payload: m.payload, prevHash: GENESIS, eventHash: h, createdAt: m.t });
            const r = reload([entry]).verify();
            expect(r.valid).toBe(false);
            expect(r.brokenAt).toBe(0);
        }), opts);

    it('a legacy hash on an entry created after the boundary is refused', () => {
        refused((ty, payload) => ({ ty, payload, t: LEGACY_LAST_CREATED_AT + 1, order: LEGACY_KEY_ORDER[ty] }));
    });
    it('a legacy hash on a type the table does not record is refused', () => {
        refused((ty, payload) => ({ ty: ty + '.x', payload, t: LEGACY_LAST_CREATED_AT - 5, order: LEGACY_KEY_ORDER[ty] }));
    });
    it('a legacy hash on a payload with an extra key is refused', () => {
        refused((ty, payload) => ({ ty, payload: { ...payload, extra: 1 }, t: LEGACY_LAST_CREATED_AT - 5, order: [...LEGACY_KEY_ORDER[ty], 'extra'] }));
    });
    it('a legacy hash on a payload missing a key is refused', () => {
        refused((ty, payload) => {
            const order = LEGACY_KEY_ORDER[ty].slice(1);
            const p = { ...payload }; delete p[LEGACY_KEY_ORDER[ty][0]];
            return { ty, payload: p, t: LEGACY_LAST_CREATED_AT - 5, order };
        });
    });
    it('a legacy hash over a nested value is refused', () => {
        refused((ty, payload) => ({ ty, payload: { ...payload, [LEGACY_KEY_ORDER[ty][0]]: { n: 1 } }, t: LEGACY_LAST_CREATED_AT - 5, order: LEGACY_KEY_ORDER[ty] }));
    });
    it('a legacy hash in any other key order than the recorded one (and not the canonical one) is refused', () => {
        fc.assert(fc.property(base, fc.array(scalar, { minLength: 4, maxLength: 4 }), fc.shuffledSubarray([0, 1, 2, 3], { minLength: 4, maxLength: 4 }), (ty, vals, perm) => {
            const rec = LEGACY_KEY_ORDER[ty];
            const order = perm.slice(0, rec.length).map(i => rec[i % rec.length]);
            fc.pre(new Set(order).size === rec.length);
            fc.pre(order.join() !== rec.join() && order.join() !== [...rec].sort().join());
            const payload: Record<string, unknown> = {}; rec.forEach((k, i) => { payload[k] = vals[i]; });
            const t = LEGACY_LAST_CREATED_AT - 5;
            const entry = stored({ id: 1, eventType: ty, actorDid: 'system', payload, prevHash: GENESIS, eventHash: legacyHash(GENESIS, ty, 'system', payload, t, order), createdAt: t });
            expect(reload([entry]).verify().valid).toBe(false);
        }), opts);
    });
});

describe('P-AUDIT-03 — a verdict is exact and does not depend on key order', () => {
    it('the first failure is reported with its index, id and reason, and the legacy rows before it are counted', () => {
        fc.assert(fc.property(mixedChainArb.filter(e => e.length >= 2), fc.nat(), (entries, pick) => {
            const i = 1 + (pick % (entries.length - 1));
            const bad = entries.map(e => ({ ...e }));
            bad[i].eventHash = sha('x' + pick);
            const r = reload(bad).verify();
            expect(r.valid).toBe(false);
            expect(r.brokenAt).toBe(i);
            expect(r.brokenId).toBe(i + 1);
            expect(r.reason).toBe('event_hash');
            expect(r.legacyHashed).toBe(bad.slice(0, i).filter(e => e.createdAt <= LEGACY_LAST_CREATED_AT).length);
        }), opts);
    });

    it('the verdict is the same for any key order of the stored payloads', () => {
        fc.assert(fc.property(mixedChainArb, fc.boolean(), (entries, flip) => {
            const reorder = (v: unknown): unknown => (v === null || typeof v !== 'object') ? v : Array.isArray(v) ? v.map(reorder)
                : Object.fromEntries(Object.entries(v as object).sort((a, b) => (flip ? -1 : 1) * (a[0] < b[0] ? -1 : 1)).map(([k, x]) => [k, reorder(x)]));
            const other = entries.map(e => ({ ...e, payload: reorder(e.payload) as Record<string, unknown> }));
            expect(reload(other).verify()).toEqual(reload(entries).verify());
        }), opts);
    });

    it('the first 12 rows of the prod Genesis chain (ids 1-12, as MySQL stored them) verify, 8 of them legacy', () => {
        const rows = JSON.parse(readFileSync(new URL('../fixtures/prod-audit-first-12.json', import.meta.url), 'utf8')) as AuditEntry[];
        expect(reload(rows).verify()).toEqual({ valid: true, legacyHashed: 8 });
        const bad = rows.map(r => ({ ...r })); bad[7].payload = { ...bad[7].payload, tick: 2 };
        expect(reload(bad).verify()).toMatchObject({ valid: false, brokenAt: 7, brokenId: 8, reason: 'event_hash' });
    });
});

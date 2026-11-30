/**
 * D-V3-48 (operator 2026-11-29): a home is public or private, the owner's choice.
 * P-HOME-01…05 — verification/PROPERTIES.md, verification/tla/HomeEntry.tla,
 * verification/lean/Verification/HomeEntry.lean. Class A (behaviour over time): a stateful
 * test runs random sequences of the TLA+ actions against the REAL ParcelRegistry and compares
 * every step with a plain model. Generated inputs; FC_SEED or random, printed.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { ParcelRegistry, mayEnter } from '../../src/civic/parcel-registry.js';

const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : Math.floor(Math.random() * 2 ** 31);
const RUNS = process.env.PBT_RUNS ? Number(process.env.PBT_RUNS) : 2_000;
console.log(`[home-entry properties] seed=${SEED} runs=${RUNS}`);
const opts = { seed: SEED, numRuns: RUNS };

const ADDR = 'genesis:residential:0001';
const OWNER = 'did:noesis:nous:owner';
const DIDS = [OWNER, 'did:noesis:nous:a', 'did:noesis:nous:b', 'did:noesis:nous:c', 'did:noesis:nous:d'] as const;
const did = fc.constantFrom(...DIDS);
const list = fc.uniqueArray(did, { maxLength: 4 });
const vis = fc.constantFrom('open' as const, 'private' as const);
const pol = fc.constantFrom('open' as const, 'allowlist' as const);

/** The plain model of one home: the same fields the TLA+ spec has. */
interface Model { open: boolean; allow: Set<string>; inside: Set<string>; derelict: boolean }
const modelMayEnter = (m: Model, d: string) => d === OWNER || m.open || m.allow.has(d);

type Step =
    | { t: 'set'; by: string; policy: 'open' | 'allowlist'; allowlist: string[] }
    | { t: 'invite'; who: string }
    | { t: 'join'; who: string }
    | { t: 'leave'; who: string }
    | { t: 'decay' }
    | { t: 'repair' };
const step: fc.Arbitrary<Step> = fc.oneof(
    fc.record({ t: fc.constant('set' as const), by: did, policy: pol, allowlist: list }),
    fc.record({ t: fc.constant('invite' as const), who: did }),
    fc.record({ t: fc.constant('join' as const), who: did }),
    fc.record({ t: fc.constant('leave' as const), who: did }),
    fc.record({ t: fc.constant('decay' as const) }),
    fc.record({ t: fc.constant('repair' as const) }),
);

function home(visibility: 'open' | 'private'): ParcelRegistry {
    const r = new ParcelRegistry('genesis');
    r.seedZone({ zoneId: 'residential', count: 1, priceWei: 1 });
    expect(r.purchase(ADDR, OWNER, 10).ok).toBe(true);
    expect(r.build(ADDR, OWNER, { name: 'Home', type: 'home', visibility }, 1).ok).toBe(true);
    return r;
}

describe('P-HOME-01…05: a home is public or private, the owner’s choice', () => {
    it('every invariant holds after every step of a random sequence on the real registry', () => {
        fc.assert(fc.property(vis, fc.array(step, { maxLength: 40 }), (v0, steps) => {
            const r = home(v0);
            const m: Model = { open: v0 === 'open', allow: new Set(), inside: new Set(), derelict: false };
            for (const s of steps) {
                if (s.t === 'set') {
                    const before = r.get(ADDR)!;
                    const res = r.setEntryPolicy(ADDR, s.by, { policy: s.policy, allowlist: s.allowlist });
                    if (s.by !== OWNER) {
                        // P-HOME-01: anyone but the owner changes nothing
                        expect(res).toEqual({ ok: false, reason: 'not_owner' });
                        expect(r.get(ADDR)).toEqual(before);
                    } else {
                        m.open = s.policy === 'open';
                        m.allow = new Set(s.allowlist);
                        const out = [...m.inside].filter((d) => !modelMayEnter(m, d));
                        for (const d of out) m.inside.delete(d);
                        expect(res.ok).toBe(true);
                        // P-HOME-04: exactly those who may no longer enter were sent out
                        if (res.ok) expect([...res.ejected].sort()).toEqual(out.sort());
                    }
                } else if (s.t === 'invite') {
                    const before = r.get(ADDR)!.structure!.visibility;
                    expect(r.admitToAllowlist(ADDR, s.who).ok).toBe(true);
                    m.allow.add(s.who);
                    // P-HOME-05: an invitation never changes public/private
                    expect(r.get(ADDR)!.structure!.visibility).toBe(before);
                } else if (s.t === 'join') {
                    const res = r.join(ADDR, s.who);
                    // P-HOME-03: admitted exactly when the model says so
                    const closed = m.derelict && s.who !== OWNER;
                    const want = !closed && modelMayEnter(m, s.who);
                    expect(res.ok).toBe(want);
                    if (!res.ok) expect(res.reason).toBe(closed ? 'closed_to_visitors' : 'not_permitted');
                    if (want) m.inside.add(s.who);
                } else if (s.t === 'leave') {
                    expect(r.leave(ADDR, s.who).ok).toBe(m.inside.has(s.who));
                    m.inside.delete(s.who);
                } else if (s.t === 'decay') {
                    if (!m.derelict) { r.advanceCondition(ADDR, 1); r.advanceCondition(ADDR, 2); m.derelict = true; }
                } else {
                    r.resetCondition(ADDR); m.derelict = false;
                }
                const p = r.get(ADDR)!;
                // P-HOME-02: the structure is public exactly when the model says so, and after the
                // owner's own change the stored policy says the same
                expect(p.structure!.visibility).toBe(m.open ? 'open' : 'private');
                if (s.t === 'set' && s.by === OWNER) expect(p.entryPolicy.policy === 'open').toBe(m.open);
                expect([...p.entryPolicy.allowlist].sort()).toEqual([...m.allow].sort());
                // P-HOME-04: nobody is inside a private home who may not enter it
                expect(r.occupants(ADDR).sort()).toEqual([...m.inside].sort());
                for (const d of r.occupants(ADDR)) expect(mayEnter(p, d)).toBe(true);
                // the owner may always enter its own home
                expect(mayEnter(p, OWNER)).toBe(true);
            }
        }), opts);
    });

    it('P-HOME-03: mayEnter is owner, or public, or on the list, for any home', () => {
        fc.assert(fc.property(vis, list, did, did, (v, allowlist, owner, d) => {
            const parcel = {
                ownerDid: owner,
                structure: { name: 'h', type: 'home' as const, visibility: v, builtAtTick: 0, namedAddress: null },
                entryPolicy: { policy: 'open' as const, allowlist },
            };
            expect(mayEnter(parcel, d)).toBe(d === owner || v === 'open' || allowlist.includes(d));
            expect(mayEnter({ ...parcel, structure: null }, d)).toBe(false);
        }), opts);
    });
});

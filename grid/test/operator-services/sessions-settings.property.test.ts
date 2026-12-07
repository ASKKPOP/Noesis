/**
 * D-SITE-03 — a system user's sessions, preferences and the system settings, on the real code (the
 * full server, the session store, the routes) against an independent model:
 *
 *   P-SESS-01  the session list holds exactly the caller's own live sessions, by the 12-character
 *              prefix of the id hash (never a token), newest expiry first, `current` on the
 *              request's own; whoami names the caller's grant.
 *   P-SESS-02  revoke ends exactly the one own session the id names, and only one of the caller's
 *              own (another account's id is 404); a malformed id is 400; that session's token reads
 *              as signed out from then on; each revoke appends one operator.session_revoked.
 *   P-SESS-03  revoke-others ends every own session but the request's own, returns how many, appends
 *              one event when it ended any and none otherwise; no other account's session changes.
 *   P-SYSSET-01  the registry is exactly maintenance_notice (≤ 280) and help_contact (≤ 200), both
 *              default ''; a body with an unknown key or a bad value is refused and writes nothing.
 *   P-SYSSET-02  only a super user (a GRID_OPERATOR_DIDS grant) changes system settings; any other
 *              caller is refused and nothing changes.
 *   P-SYSSET-03  a change appends exactly one operator.system_settings_changed naming the changed
 *              keys and records who and when; a PUT that changes nothing appends none.
 *   P-SYSSET-04  preferences are each operator's own: muted kinds from the registry only (kept once,
 *              registry order), an IANA time zone; defaults until first set.
 *
 * FC_SEED repeats a run (printed either way); FC_RUNS sets the cases (default 1000).
 */
import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import * as fc from 'fast-check';
import { makeHarness, ACC, OPS, grantOf, EMAIL, FC_SEED, FC_RUNS, type Acc, type Harness } from '../helpers/operator-services-app.js';
import { decideRevoke, othersOf, sessionViews, SESSION_ID_LENGTH } from '../../src/operator-services/sessions.js';
import { changedKeys, DEFAULT_SYSTEM_SETTINGS, parsePreferences, parseSettingsPatch, SYSTEM_SETTING_KEYS } from '../../src/operator-services/settings.js';
import { NOTIFICATION_KIND_NAMES } from '../../src/operator-services/notification-kinds.js';
import { sessionIdHashOf } from '../../src/api/portal/session-store.js';
import type { StoredSession } from '../../src/api/portal/session-store.js';

console.log(`[operator sessions+settings properties] seed=${FC_SEED} runs=${FC_RUNS}`);
const opts = { seed: FC_SEED, numRuns: FC_RUNS };

let h: Harness;
beforeAll(async () => { h = await makeHarness(); });
afterAll(async () => { await h.close(); });

// ── pure ────────────────────────────────────────────────────────────────────────────────────────

const hexArb = fc.stringMatching(/^[0-9a-f]{64}$/);
// Hashes that often share a 12-character prefix, to reach the ambiguous case.
const hashArb = fc.oneof(hexArb, fc.tuple(fc.constantFrom('abcdefabcdef', '012345678901'), fc.stringMatching(/^[0-9a-f]{52}$/)).map(([a, b]) => a + b));
const sessionArb: fc.Arbitrary<StoredSession> = fc.record({
    idHash: hashArb,
    claims: fc.record({ did: fc.constant(ACC.S1), iat: fc.option(fc.integer({ min: 0, max: 2_000_000_000 }), { nil: undefined }) }, { requiredKeys: ['did'] }),
    expiresAtMs: fc.integer({ min: 0, max: 4_000_000_000_000 }),
});
const ownArb = fc.uniqueArray(sessionArb, { selector: (s) => s.idHash, maxLength: 8 });

describe('P-SESS-01..03 — the pure decisions', () => {
    it('sessionViews: one view per own session, by prefix, newest expiry first, current marked', () => {
        fc.assert(fc.property(ownArb, fc.option(fc.nat(9), { nil: null }), (own, ci) => {
            const cur = ci !== null && ci < own.length ? own[ci]!.idHash : null;
            const v = sessionViews(own, cur);
            expect(v).toHaveLength(own.length);
            for (const x of v) expect(x.id).toMatch(new RegExp(`^[0-9a-f]{${SESSION_ID_LENGTH}}$`));
            for (let i = 1; i < v.length; i++) expect(v[i - 1]!.expires_at_ms).toBeGreaterThanOrEqual(v[i]!.expires_at_ms);
            expect(v.filter((x) => x.current)).toHaveLength(cur ? 1 : 0);
            // The same sessions, as (prefix, created, expiry, current) — compared as multisets.
            const key = (x: unknown[]) => JSON.stringify(x);
            const want = own.map((s) => key([s.idHash.slice(0, 12), typeof s.claims['iat'] === 'number' ? (s.claims['iat'] as number) * 1000 : null, s.expiresAtMs, s.idHash === cur])).sort();
            expect(v.map((x) => key([x.id, x.created_at_ms, x.expires_at_ms, x.current])).sort()).toEqual(want);
        }), opts);
    });
    it('decideRevoke: exactly one own session or a refusal; never a hash outside the list', () => {
        fc.assert(fc.property(ownArb, fc.oneof(hashArb.map((x) => x.slice(0, 12)), fc.string({ maxLength: 14 })), (own, id) => {
            const v = decideRevoke(own, id);
            const hits = own.filter((s) => s.idHash.startsWith(id));
            if (!/^[0-9a-f]{12}$/.test(id)) expect(v).toEqual({ kind: 'refuse', status: 400, error: 'invalid_session_id' });
            else if (hits.length === 0) expect(v).toEqual({ kind: 'refuse', status: 404, error: 'session_not_found' });
            else if (hits.length > 1) expect(v).toEqual({ kind: 'refuse', status: 409, error: 'session_id_ambiguous' });
            else expect(v).toEqual({ kind: 'revoke', idHash: hits[0]!.idHash });
        }), opts);
    });
    it('othersOf: every own session but the current one', () => {
        fc.assert(fc.property(ownArb, fc.nat(9), (own, ci) => {
            const cur = own[ci]?.idHash ?? null;
            expect(othersOf(own, cur).sort()).toEqual(own.map((s) => s.idHash).filter((x) => x !== cur).sort());
        }), opts);
    });
});

describe('P-SYSSET-01/04 — the registries and the body parsers', () => {
    it('the system settings registry is exactly the two keys, defaults empty', () => {
        expect(SYSTEM_SETTING_KEYS).toEqual(['maintenance_notice', 'help_contact']);
        expect(DEFAULT_SYSTEM_SETTINGS).toEqual({ maintenance_notice: '', help_contact: '' });
    });
    const valueArb = fc.oneof(fc.string({ maxLength: 300 }), fc.constantFrom('a'.repeat(200), 'a'.repeat(201), 'a'.repeat(280), 'a'.repeat(281)), fc.integer(), fc.constant(null), fc.boolean());
    const keyArb = fc.oneof(fc.constantFrom('maintenance_notice', 'help_contact', 'theme', 'toString', 'constructor'), fc.string({ maxLength: 8 }));
    it('parseSettingsPatch accepts exactly registry keys with values within their bounds', () => {
        fc.assert(fc.property(fc.oneof(fc.dictionary(keyArb, valueArb, { maxKeys: 4 }).map((s) => ({ settings: s })), fc.anything()), (body) => {
            const v = parseSettingsPatch(body);
            const s = (body as { settings?: unknown } | null)?.settings;
            if (typeof s !== 'object' || s === null || Array.isArray(s)) { expect(v).toEqual({ kind: 'refuse', error: 'invalid_body' }); return; }
            const max: Record<string, number> = { maintenance_notice: 280, help_contact: 200 };
            const bad = Object.entries(s).find(([k, x]) => !Object.prototype.hasOwnProperty.call(max, k) || typeof x !== 'string' || x.length > max[k]!);
            if (!bad) { expect(v).toEqual({ kind: 'ok', patch: s }); return; }
            expect(v.kind).toBe('refuse');
            expect(v.kind === 'refuse' && v.key).toBe(bad[0]);
            expect(v.kind === 'refuse' && v.error).toBe(Object.prototype.hasOwnProperty.call(max, bad[0]) ? 'invalid_setting' : 'unknown_setting');
        }), opts);
    });
    it('changedKeys is the registry keys whose value differs', () => {
        fc.assert(fc.property(fc.record({ maintenance_notice: fc.string(), help_contact: fc.string() }), fc.record({ maintenance_notice: fc.string(), help_contact: fc.string() }, { requiredKeys: [] }), (cur, patch) => {
            expect(changedKeys(cur, patch)).toEqual(SYSTEM_SETTING_KEYS.filter((k) => k in patch && patch[k] !== cur[k]));
        }), opts);
    });
    it('parsePreferences: registry kinds once each in registry order, an IANA zone; else refused', () => {
        const kindArb = fc.oneof(fc.constantFrom(...NOTIFICATION_KIND_NAMES), fc.constantFrom('grid.stopped', '__proto__', ''), fc.integer());
        const zoneArb = fc.oneof(fc.constantFrom('UTC', 'Asia/Seoul', 'America/Los_Angeles', 'Europe/Berlin'), fc.constantFrom('Mars/Base', '', 'x'.repeat(65)), fc.integer());
        fc.assert(fc.property(fc.record({ muted_kinds: fc.oneof(fc.array(kindArb, { maxLength: 8 }), fc.anything()), timezone: zoneArb }, { requiredKeys: [] }), (b) => {
            const v = parsePreferences(b);
            const okKinds = Array.isArray(b.muted_kinds) && b.muted_kinds.every((k) => (NOTIFICATION_KIND_NAMES as unknown[]).includes(k));
            if (!okKinds) { expect(v).toEqual({ kind: 'refuse', error: 'invalid_muted_kinds' }); return; }
            const okZone = ['UTC', 'Asia/Seoul', 'America/Los_Angeles', 'Europe/Berlin'].includes(b.timezone as string);
            if (!okZone) { expect(v).toEqual({ kind: 'refuse', error: 'invalid_timezone' }); return; }
            expect(v).toEqual({ kind: 'ok', prefs: { muted_kinds: NOTIFICATION_KIND_NAMES.filter((k) => (b.muted_kinds as unknown[]).includes(k)), timezone: b.timezone } });
        }), opts);
    });
});

// ── stateful: the routes against the model ──────────────────────────────────────────────────────

interface MSession { acc: Acc; token: string; hash: string; exp: number; live: boolean }
type Cmd =
    | { k: 'signIn'; a: Acc; ttl: number }
    | { k: 'advance'; ms: number }
    | { k: 'whoami'; s: number }
    | { k: 'list'; s: number }
    | { k: 'revoke'; s: number; target: 'own' | 'foreign' | 'bad' | 'unknown'; t: number }
    | { k: 'revokeOthers'; s: number }
    | { k: 'getSettings'; s: number }
    | { k: 'putSettings'; s: number; body: unknown }
    | { k: 'getPrefs'; s: number }
    | { k: 'putPrefs'; s: number; muted: string[]; tz: string };

const accArb = fc.oneof({ arbitrary: fc.constantFrom<Acc>(...OPS), weight: 6 }, { arbitrary: fc.constant<Acc>('X'), weight: 1 });
const sArb = fc.nat(30);
const settingsBodyArb = fc.oneof(
    { weight: 6, arbitrary: fc.record({ maintenance_notice: fc.constantFrom('', 'Down at 02:00 UTC', 'n'.repeat(280)), help_contact: fc.constantFrom('', '/system/help', 'h'.repeat(200)) }, { requiredKeys: [] }).map((s) => ({ settings: s })) },
    { weight: 1, arbitrary: fc.constantFrom<unknown>({ settings: { theme: 'dark' } }, { settings: { maintenance_notice: 'n'.repeat(281) } }, { settings: { help_contact: 7 } }, { settings: [] }, {}, { settings: { maintenance_notice: 'ok', bogus: 1 } }) },
);
const cmdArb: fc.Arbitrary<Cmd> = fc.oneof(
    { weight: 3, arbitrary: fc.record({ k: fc.constant('signIn' as const), a: accArb, ttl: fc.constantFrom(60, 3600, 86_400) }) },
    { weight: 1, arbitrary: fc.record({ k: fc.constant('advance' as const), ms: fc.constantFrom(1_000, 59_000, 3_600_000) }) },
    { weight: 1, arbitrary: fc.record({ k: fc.constant('whoami' as const), s: sArb }) },
    { weight: 2, arbitrary: fc.record({ k: fc.constant('list' as const), s: sArb }) },
    { weight: 3, arbitrary: fc.record({ k: fc.constant('revoke' as const), s: sArb, target: fc.constantFrom<'own' | 'foreign' | 'bad' | 'unknown'>('own', 'own', 'own', 'foreign', 'bad', 'unknown'), t: fc.nat(30) }) },
    { weight: 1, arbitrary: fc.record({ k: fc.constant('revokeOthers' as const), s: sArb }) },
    { weight: 1, arbitrary: fc.record({ k: fc.constant('getSettings' as const), s: sArb }) },
    { weight: 3, arbitrary: fc.record({ k: fc.constant('putSettings' as const), s: sArb, body: settingsBodyArb }) },
    { weight: 1, arbitrary: fc.record({ k: fc.constant('getPrefs' as const), s: sArb }) },
    { weight: 2, arbitrary: fc.record({ k: fc.constant('putPrefs' as const), s: sArb, muted: fc.subarray([...NOTIFICATION_KIND_NAMES]), tz: fc.constantFrom('UTC', 'Asia/Seoul', 'Mars/Base') }) },
);

describe('P-SESS-01..03, P-SYSSET-02..04 — stateful: the routes against the model', () => {
    it('every call answers as the model says', async () => {
        await fc.assert(fc.asyncProperty(fc.array(cmdArb, { minLength: 1, maxLength: 30 }), async (cmds) => {
            h.reset();
            const sessions: MSession[] = [];
            const add = async (a: Acc, ttl: number) => {
                const token = await h.signIn(a, ttl);
                sessions.push({ acc: a, token, hash: sessionIdHashOf(token)!, exp: h.now() + ttl * 1000, live: true });
            };
            for (const a of [...OPS, 'X'] as Acc[]) await add(a, 3600);
            let system = { settings: { ...DEFAULT_SYSTEM_SETTINGS }, updated_at_ms: null as number | null, updated_by: null as string | null };
            const prefs = new Map<string, { muted_kinds: string[]; timezone: string }>();
            const alive = (s: MSession) => s.live && s.exp > h.now();

            for (const cmd of cmds) {
                const auditBefore = h.audit.length;
                const fresh = () => h.audit.all().slice(auditBefore);
                if (cmd.k === 'signIn') { await add(cmd.a, cmd.ttl); continue; }
                if (cmd.k === 'advance') { h.advance(cmd.ms); continue; }
                const me = sessions[cmd.s % sessions.length]!;
                const url = {
                    whoami: ['GET', '/api/v1/operator/whoami'], list: ['GET', '/api/v1/operator/sessions'],
                    revokeOthers: ['POST', '/api/v1/operator/sessions/revoke-others'], getSettings: ['GET', '/api/v1/operator/system-settings'],
                    putSettings: ['PUT', '/api/v1/operator/system-settings'], getPrefs: ['GET', '/api/v1/operator/me/preferences'],
                    putPrefs: ['PUT', '/api/v1/operator/me/preferences'], revoke: ['POST', ''],
                }[cmd.k] as ['GET' | 'POST' | 'PUT', string];
                let target: MSession | undefined;
                let id = '';
                if (cmd.k === 'revoke') {
                    const own = sessions.filter((s) => s.acc === me.acc && alive(s));
                    const foreign = sessions.filter((s) => s.acc !== me.acc && alive(s));
                    if (cmd.target === 'own' && own.length) { target = own[cmd.t % own.length]; id = target!.hash.slice(0, 12); }
                    else if (cmd.target === 'foreign' && foreign.length) { id = foreign[cmd.t % foreign.length]!.hash.slice(0, 12); }
                    else if (cmd.target === 'bad') id = 'NOT-A-SESSION';
                    else id = 'ffffffffffff';
                    url[1] = `/api/v1/operator/sessions/${id}/revoke`;
                }
                const payload = cmd.k === 'putSettings' ? cmd.body : cmd.k === 'putPrefs' ? { muted_kinds: cmd.muted, timezone: cmd.tz } : undefined;
                const res = await h.call(me.token, url[0], url[1], payload);

                // The gate: a dead session is signed out; a live one with no grant is not an operator.
                if (!alive(me)) { expect(res.statusCode).toBe(401); expect(fresh()).toEqual([]); continue; }
                const g = grantOf(me.acc);
                if (!g) { expect(res.statusCode).toBe(403); expect(fresh()).toEqual([]); continue; }
                const ev = fresh();

                if (cmd.k === 'whoami') {
                    expect(res.json()).toEqual({ operator_id: g.operatorId, did: ACC[me.acc], email: EMAIL[me.acc] ?? null, tier: g.tier, super_user: g.source === 'env' });
                } else if (cmd.k === 'list') {
                    const own = sessions.filter((s) => s.acc === me.acc && alive(s)).sort((a, b) => b.exp - a.exp || (a.hash.slice(0, 12) < b.hash.slice(0, 12) ? -1 : 1));
                    const items = res.json().items as { id: string; expires_at_ms: number; current: boolean }[];
                    expect(items.map((x) => [x.id, x.expires_at_ms, x.current])).toEqual(own.map((s) => [s.hash.slice(0, 12), s.exp, s === me]));
                    expect(JSON.stringify(res.json())).not.toContain(me.token);
                } else if (cmd.k === 'revoke') {
                    if (id === 'NOT-A-SESSION') { expect(res.statusCode).toBe(400); expect(res.json().error).toBe('invalid_session_id'); expect(ev).toEqual([]); continue; }
                    if (!target) { expect(res.statusCode).toBe(404); expect(res.json().error).toBe('session_not_found'); expect(ev).toEqual([]); continue; }
                    expect(res.json()).toEqual({ ok: true });
                    target.live = false;
                    expect(ev).toHaveLength(1);
                    expect(ev[0]).toMatchObject({ eventType: 'operator.session_revoked', payload: { tier: `H${g.tier}`, action: 'revoke', operator_id: g.operatorId, count: 1 } });
                } else if (cmd.k === 'revokeOthers') {
                    const others = sessions.filter((s) => s.acc === me.acc && alive(s) && s !== me);
                    expect(res.json()).toEqual({ ok: true, revoked: others.length });
                    for (const s of others) s.live = false;
                    if (others.length === 0) expect(ev).toEqual([]);
                    else {
                        expect(ev).toHaveLength(1);
                        expect(ev[0]).toMatchObject({ eventType: 'operator.session_revoked', payload: { action: 'revoke_others', operator_id: g.operatorId, count: others.length } });
                    }
                } else if (cmd.k === 'getSettings') {
                    expect(res.json()).toEqual(system);
                } else if (cmd.k === 'putSettings') {
                    if (g.source !== 'env') { expect(res.statusCode).toBe(403); expect(res.json().error).toBe('super_user_required'); expect(ev).toEqual([]); continue; }
                    const v = parseSettingsPatch(cmd.body);
                    if (v.kind === 'refuse') { expect(res.statusCode).toBe(400); expect(res.json().error).toBe(v.error); expect(ev).toEqual([]); continue; }
                    const patch = (cmd.body as { settings: Record<string, string> }).settings;
                    const changed = SYSTEM_SETTING_KEYS.filter((k) => k in patch && patch[k] !== system.settings[k]);
                    if (changed.length === 0) { expect(res.json()).toEqual(system); expect(ev).toEqual([]); continue; }
                    const at = res.json().updated_at_ms as number;
                    system = { settings: { ...system.settings, ...patch }, updated_at_ms: at, updated_by: g.operatorId };
                    expect(res.json()).toEqual(system);
                    expect(ev).toHaveLength(1);
                    expect(ev[0]).toMatchObject({ eventType: 'operator.system_settings_changed', payload: { tier: `H${g.tier}`, action: 'changed', operator_id: g.operatorId, keys: changed } });
                } else if (cmd.k === 'getPrefs') {
                    expect(res.json()).toEqual(prefs.get(g.operatorId) ?? { muted_kinds: [], timezone: 'UTC' });
                } else {
                    if (cmd.tz === 'Mars/Base') { expect(res.statusCode).toBe(400); expect(res.json().error).toBe('invalid_timezone'); continue; }
                    const p = { muted_kinds: NOTIFICATION_KIND_NAMES.filter((k) => cmd.muted.includes(k)), timezone: cmd.tz };
                    prefs.set(g.operatorId, p);
                    expect(res.json()).toEqual(p);
                }
                if (!['revoke', 'revokeOthers', 'putSettings'].includes(cmd.k)) expect(ev).toEqual([]);
                expect(res.statusCode).toBe(200);
            }
        }), opts);
    }, 600_000);
});

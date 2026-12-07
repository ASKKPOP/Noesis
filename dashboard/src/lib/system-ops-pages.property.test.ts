/**
 * The admin site's Settings and Support pages, their pure rules (verification/PROPERTIES.md),
 * on generated inputs, seed printed (FC_SEED):
 *
 *   P-SITEOPS-06  the reply box takes exactly what the Grid takes: after trimming, 1 to 4,000
 *                characters; the counter shows the trimmed length and what is left (negative when
 *                over), and Send is allowed only then.
 *   P-SITEOPS-07  Settings shows the System section to a super user and to no one else; every other
 *                system user sees Profile, Preferences and Sessions, in that order; a path naming a
 *                section the user may not see shows Profile.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { REPLY_MAX, replyCheck } from './system-support';
import { settingsTabs, shownTab, type SettingsTab } from './system-settings';

const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : Math.floor(Math.random() * 2 ** 31);
const RUNS = process.env.FC_RUNS ? Number(process.env.FC_RUNS) : 1000;
console.log(`[system ops pages] seed=${SEED} runs=${RUNS}`);
const opts = { seed: SEED, numRuns: RUNS };

const ws = fc.string({ unit: fc.constantFrom(' ', '\n', '\t', '\r', ' ', ' ', '﻿'), maxLength: 6 });
const body = fc.oneof(
    fc.string({ maxLength: 60 }),
    fc.string({ unit: 'grapheme', maxLength: 30 }),
    fc.integer({ min: REPLY_MAX - 3, max: REPLY_MAX + 3 }).map((n) => 'x'.repeat(n)),
    fc.integer({ min: REPLY_MAX - 3, max: REPLY_MAX + 3 }).map((n) => 'é'.repeat(n)),
    fc.constant(''),
);
const reply = fc.tuple(ws, body, ws).map(([a, b, c]) => a + b + c);

describe('P-SITEOPS-06 — the reply box takes what the Grid takes', () => {
    it('ok exactly when the trimmed text has 1..4000 characters (the Grid: body.trim(), 1 ≤ length ≤ REPLY_MAX)', () => {
        fc.assert(fc.property(reply, (text) => {
            const c = replyCheck(text);
            const grid = text.trim().length;                       // grid/src/api/operator/operator-services.ts, step('reply')
            const gridTakes = grid >= 1 && grid <= 4000;
            expect(c.ok).toBe(gridTakes);
            expect(c.length).toBe(grid);
            expect(c.remaining).toBe(4000 - grid);
            if (!c.ok) expect(c.problem).toBe(grid === 0 ? 'empty' : 'too_long');
        }), opts);
    });
});

const ALL: SettingsTab[] = ['profile', 'preferences', 'sessions', 'system'];
const me = fc.record({ super_user: fc.boolean() });
const asked = fc.option(fc.oneof(fc.constantFrom<string>(...ALL, 'notifications'), fc.string({ maxLength: 12 })), { nil: null });

describe('P-SITEOPS-07 — the System section is for super users only', () => {
    it('settingsTabs: System iff super user; the rest in order', () => {
        fc.assert(fc.property(me, (m) => {
            const t = settingsTabs(m);
            expect(t.includes('system')).toBe(m.super_user);
            expect(t.filter((x) => x !== 'system')).toEqual(['profile', 'preferences', 'sessions']);
            expect(new Set(t).size).toBe(t.length);
        }), opts);
    });

    it('shownTab: never a section the user may not see; the named one when allowed; Profile otherwise', () => {
        fc.assert(fc.property(me, asked, (m, a) => {
            const s = shownTab(m, a);
            expect(settingsTabs(m)).toContain(s);
            const name = a === 'notifications' ? 'preferences' : a;
            const allowed = name !== null && settingsTabs(m).includes(name as SettingsTab);
            expect(s).toBe(allowed ? name : 'profile');
        }), opts);
    });
});

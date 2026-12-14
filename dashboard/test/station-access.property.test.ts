import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import fc from 'fast-check';
import { it } from 'vitest';

type State = { version: number; phase: 'closed' | 'checking' | 'open' };
type Request = { type: 'check' | 'leave' } | { type: 'answer'; version: unknown; status: unknown };
const source = readFileSync(resolve(__dirname, '../../docs/grids/navigation-access.js'), 'utf8');
const stationAccess: (state: State, event: Request) => State = new Function(source + '\nreturn stationAccess;')();
const opts = { seed: Number(process.env.PBT_SEED ?? Math.floor(Math.random() * 2 ** 31)), numRuns: Number(process.env.PBT_RUNS ?? 1000) };
console.log('[station access]', opts);

const answer = fc.record({
    offset: fc.oneof(fc.constant(0), fc.integer({ min: -32, max: 1 }), fc.constantFrom(-1, 0, 1)),
    text: fc.boolean(),
    status: fc.oneof(fc.constant(204), fc.constantFrom(0, 200, 401, 403, 503, '204', null, NaN), fc.integer(), fc.string({ unit: 'grapheme' })),
});
const sequence = fc.array(fc.oneof(fc.constant('check' as const), fc.constant('leave' as const), answer, answer), { maxLength: 64, size: 'max' });

it('P-STATION-04: only the first answer to the most recent pending Immigration check can open routes', () => {
    fc.assert(fc.property(sequence, actions => {
        let state: State = { version: 0, phase: 'closed' };
        let version = 0;
        let pending: number | null = null;
        let granted = false;
        for (const action of actions) {
            let event: Request;
            if (typeof action === 'string') {
                event = { type: action };
                version++;
                pending = action === 'check' ? version : null;
                granted = false;
            } else {
                const ticket = version + action.offset;
                event = { type: 'answer', version: action.text ? String(ticket) : ticket, status: action.status };
                if (pending !== null && event.version === pending) {
                    pending = null;
                    granted = action.status === 204;
                }
            }
            state = stationAccess(Object.freeze(state), Object.freeze(event));
            assert.deepEqual(state, { version, phase: pending !== null ? 'checking' : granted ? 'open' : 'closed' });
        }
    }), opts);
});

// Seed 2026121401, version guard removed. A string ticket canceled or granted a pending check.
it('P-STATION-04: an answer with a text ticket cannot consume the pending check', () => {
    const pending = stationAccess({ version: 0, phase: 'closed' }, { type: 'check' });
    assert.deepEqual(stationAccess(pending, { type: 'answer', version: '1', status: 0 }), pending);
    assert.deepEqual(stationAccess(pending, { type: 'answer', version: '1', status: 204 }), pending);
});

const stationRoom: (state: State, version: unknown, room: unknown, open: unknown, inside: unknown) => unknown[] | null =
    new Function(source + '\nreturn stationRoom;')();
const fault = fc.constantFrom(
    'valid', 'hidden', 'stale', 'pending', 'noSelection', 'roomHome', 'roomClosed', 'definitionHome',
    'modelHome', 'residential', 'shell', 'modelClosed', 'stateClosed', 'missingRoom', 'duplicateRoom', 'badOpen',
    'badCommit', 'badGrid', 'missingInside', 'wrongVersion', 'wrongGrid', 'wrongCommit', 'missingPlan',
    'duplicatePlan', 'noItems', 'badParcel', 'badSibling', 'oversized',
);
const insideOnly = new Set(['missingInside', 'wrongVersion', 'wrongGrid', 'wrongCommit']);

it('P-STATION-05: reveal a unique authorized plan from the correct publication only', () => {
    fc.assert(fc.property(sequence, fc.boolean(), fc.boolean(), fc.array(fc.jsonValue(), { maxLength: 3 }), fault,
        (actions, immigration, hall, items, issue) => {
            const id = immigration ? 'immigration' : 'A-01-d1';
            const room = { id, home: issue === 'roomHome', closed: issue === 'roomClosed' };
            const zone = issue === 'modelHome' ? 'home' : issue === 'residential' ? 'residential'
                : issue === 'shell' ? null : issue === 'modelClosed' ? 'closed' : 'business';
            const rooms = issue === 'missingRoom' ? [] : [{ id, zone, state: issue === 'stateClosed' ? 'closed' : null }];
            const plan = { parcel: id, items: issue === 'noItems' ? null : items };
            const plans: unknown[] = issue === 'missingPlan' ? [] : [plan];
            if (issue === 'duplicatePlan') plans.push(plan);
            if (issue === 'badParcel') plans.push({ parcel: '💥', items: [] });
            if (issue === 'badSibling') plans.push(null);
            if (issue === 'oversized') plans.length = 5001;
            const decoy = [{ parcel: id, items: ['wrong source'] }];
            const build = { version: 1, grid: 'genesis', commit: 'a'.repeat(40) };
            const open = {
                ...build,
                version: issue === 'badOpen' ? 2 : 1,
                commit: issue === 'badCommit' ? null : build.commit,
                grid: issue === 'badGrid' ? 99 : build.grid,
                definitions: [{ parcel: id, zoneKind: issue === 'definitionHome' ? 'home' : 'business' }],
                model: { halls: hall || issue === 'duplicateRoom' ? rooms : [],
                    parcels: !hall || issue === 'duplicateRoom' ? rooms : [], interiors: immigration ? plans : decoy },
            };
            const inside = issue === 'missingInside' ? null : {
                version: issue === 'wrongVersion' ? 2 : 1,
                grid: issue === 'wrongGrid' ? 'other' : build.grid,
                commit: issue === 'wrongCommit' ? 'b'.repeat(40) : build.commit,
                model: { interiors: immigration ? decoy : plans },
            };
            let state: State = { version: 0, phase: 'closed' };
            const check = () => {
                state = stationAccess(state, { type: 'check' });
                state = stationAccess(state, { type: 'answer', version: state.version, status: 204 });
            };
            check();
            const captured = state.version;
            if (issue === 'stale') check();
            if (issue === 'hidden') state = stationAccess(state, { type: 'leave' });
            if (issue === 'pending') state = stationAccess(state, { type: 'check' });
            const read = () => stationRoom(state, captured, issue === 'noSelection' ? null : room, open, inside);
            const expected = issue === 'valid' || (immigration && insideOnly.has(issue)) ? items : null;
            assert.equal(read(), expected);
            let revoked = false;
            for (const action of actions) {
                if (typeof action === 'string') {
                    revoked = true;
                    state = stationAccess(state, { type: action });
                } else {
                    state = stationAccess(state, { type: 'answer', version: state.version + action.offset, status: action.status });
                }
                assert.equal(read(), revoked ? null : expected);
            }
        }), opts);
});

// Seed 2026121401, commit guard removed. Shrunk to [[],false,false,[],"wrongCommit"].
it('P-STATION-05: even an empty plan from another commit is withheld', () => {
    const room = { id: 'A-01-d1', zone: 'business' };
    const open = { version: 1, grid: 'genesis', commit: 'a'.repeat(40), model: { parcels: [room] } };
    const inside = { ...open, commit: 'b'.repeat(40), model: { interiors: [{ parcel: room.id, items: [] }] } };
    assert.equal(stationRoom({ version: 1, phase: 'open' }, 1, room, open, inside), null);
});

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
    nextFriendState, parseFriendCommand, projectFriend, type Friendship,
} from '../../src/civic-presence/room-friends.js';

const seed = Number(process.env.PBT_SEED ?? 181511);
const options = { seed, numRuns: 1_000 };
console.log('Room friendship property tests', options);

describe('private room friendship', () => {
    it('P-ROOMSOCIAL-01 preserves addressed current assent over generated histories', () => {
        const event = fc.record({
            action: fc.constantFrom('accept', 'decline', 'withdraw', 'remove'),
            role: fc.constantFrom('proposer', 'recipient', 'outsider'),
            sameReceipts: fc.boolean(),
            current: fc.boolean(),
            fresh: fc.boolean(),
        });
        fc.assert(fc.property(fc.array(event, { minLength: 1, maxLength: 40 }), history => {
            let state: Friendship['state'] = 'offered';
            let accepted = false;
            for (const { action, role, sameReceipts, current, fresh } of history) {
                const next = nextFriendState(state, action, role, sameReceipts, current, fresh);
                if (role === 'outsider' || !current) expect(next).toBeNull();
                if (next === 'removed') {
                    expect(state).toBe('friends');
                    expect(action).toBe('remove');
                }
                expect(next === 'friends').toBe(state === 'offered' && action === 'accept'
                    && role === 'recipient' && sameReceipts && current && fresh);
                if (next === 'friends') accepted = true;
                if (next) state = next;
                if (state === 'friends') expect(accepted).toBe(true);
            }
        }), options);
    });

    it('P-ROOMSOCIAL-02 projects reciprocal Grid addresses only while friends', () => {
        const event = fc.record({
            action: fc.constantFrom('accept', 'decline', 'withdraw', 'remove'),
            role: fc.constantFrom('proposer', 'recipient', 'outsider'),
            sameReceipts: fc.boolean(),
            current: fc.boolean(),
            fresh: fc.boolean(),
        });
        const did = fc.stringMatching(/^[a-z]{1,12}$/).map(name => 'did:civic:noesis:' + name);
        fc.assert(fc.property(
            fc.uuid(), fc.uniqueArray(did, { minLength: 3, maxLength: 3 }), fc.boolean(),
            fc.array(event, { minLength: 1, maxLength: 40 }),
            (id, values, offeredByLower, history) => {
                const [lower, upper] = values.slice(0, 2).sort();
                const outsider = values[2]!;
                const row: Friendship = {
                    id, version: 1, state: 'offered', lower_did: lower!, upper_did: upper!,
                    offered_by_lower: offeredByLower, expires_at_ms: 5,
                };
                for (const { action, role, sameReceipts, current, fresh } of history) {
                    const next = nextFriendState(row.state, action, role, sameReceipts, current, fresh);
                    if (next) {
                        row.state = next;
                        row.version++;
                    }
                    const now = fresh ? 4 : 5;
                    expect(projectFriend(row, outsider, 'genesis', now)).toBeNull();
                    for (const [viewer, peer] of [[row.lower_did, row.upper_did], [row.upper_did, row.lower_did]]) {
                        const view = projectFriend(row, viewer!, 'genesis', now)!;
                        const sent = (viewer === row.lower_did) === offeredByLower;
                        const state = !fresh && row.state === 'offered' ? 'expired' : row.state;
                        expect(view).toEqual({
                            id, version: row.version, peer, direction: sent ? 'sent' : 'received', state,
                            ...(state === 'friends' ? { contact: { civic_did: peer, grid: 'genesis' } } : {}),
                        });
                    }
                }
            },
        ), options);
    });

    it('P-ROOMSOCIAL-02 rejects undeclared request fields and trailing characters', () => {
        fc.assert(fc.property(fc.uuid(), fc.constantFrom('email', 'phone', 'actor', 'address', 'card', 'room'), fc.jsonValue(),
            (id, key, value) => {
                const command = { action: 'accept', id, version: 1 };
                expect(parseFriendCommand(command)).toEqual(command);
                expect(parseFriendCommand({ ...command, [key]: value })).toBeNull();
                expect(parseFriendCommand({ ...command, id: id + '\n' })).toBeNull();
                expect(parseFriendCommand({ action: 'offer', peer: 'did:civic:noesis:sophia\n' })).toBeNull();
            }), options);
    });
});

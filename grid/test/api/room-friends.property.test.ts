import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
    nextFriendState, parseFriendCommand, projectFriend, roomGreetingDecision, type Friendship, type GreetingCommand, type RoomGreeting,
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

it('P-ROOMSOCIAL-10 accepts only the addressed live greeting and never replaces a current one', () => {
    const event = fc.record({
        actor: fc.constantFrom('lower', 'upper', 'outsider'),
        act: fc.constantFrom('greet', 'ack_greeting'),
        currentGreeting: fc.boolean(), currentFriend: fc.boolean(),
        shared: fc.option(fc.integer({ min: 0, max: 4 }), { nil: null }),
        friends: fc.boolean(),
    });
    fc.assert(fc.property(fc.array(event, { minLength: 1, maxLength: 40 }), history => {
        let greeting: RoomGreeting | null = null;
        let next = 0;
        const row: Friendship = {
            id: 'relation', version: 2, lower_did: 'lower', upper_did: 'upper',
            offered_by_lower: true, state: 'friends', expires_at_ms: null,
        };
        for (const event of history) {
            row.state = event.friends ? 'friends' : 'removed';
            const target = { id: row.id, version: event.currentFriend ? 2 : 1 };
            const command: GreetingCommand = event.act === 'greet' ? { action: event.act, ...target } : {
                action: event.act, ...target,
                greeting_id: event.currentGreeting ? (greeting?.id ?? 'missing') : 'stale',
            };
            const visit = event.shared === null ? null : String(event.shared);
            const decision = roomGreetingDecision(row, greeting, event.actor, command, visit);
            const allowed = event.actor !== 'outsider' && event.currentFriend && event.friends && visit !== null;
            const current: boolean = greeting !== null && greeting.visitHash === visit;
            if (!allowed) expect(decision).toBe('reject');
            else if (event.act === 'greet') expect(decision).toBe(current ? 'keep' : 'offer');
            else if (!current || !event.currentGreeting || greeting?.fromLower === (event.actor === 'lower')) {
                expect(decision).toBe('reject');
            } else expect(decision).toBe(greeting?.acknowledged ? 'keep' : 'acknowledge');
            if (decision === 'offer') greeting = {
                id: String(next++), visitHash: visit!, fromLower: event.actor === 'lower', acknowledged: false,
            };
            if (decision === 'acknowledge') greeting!.acknowledged = true;
        }
    }), options);
});

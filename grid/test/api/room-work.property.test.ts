import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { nextRoomWorkState, parseRoomWorkCommand } from '../../src/civic-presence/room-work.js';

const states = ['offered', 'accepted', 'declined', 'withdrawn', 'verified'] as const;
const actions = ['accept', 'decline', 'withdraw', 'verify'] as const;
const actors = ['proposer', 'peer', 'outsider'] as const;
const seed = Number(process.env.PBT_SEED ?? 181501);
const options = { seed, numRuns: 1_000 };
console.log('Room work property tests', options);

describe('private room work', () => {
    // P-ROOMSOCIAL-03 and P-ROOMSOCIAL-06: no joint verification before the recipient agrees.
    it('requires addressed current assent and shared room evidence, throughout generated histories', () => {
        const event = fc.record({
            action: fc.constantFrom(...actions),
            actor: fc.constantFrom(...actors),
            shared: fc.boolean(),
            current: fc.boolean(),
            fresh: fc.boolean(),
        });
        fc.assert(fc.property(fc.array(event, { minLength: 1, maxLength: 45 }), history => {
            let state: typeof states[number] = 'offered';
            let peerAccepted = false;
            let terminal = false;
            for (const step of history) {
                const after = nextRoomWorkState(state, step.action, step.actor, step.shared, step.current, step.fresh);
                if (step.actor === 'outsider' || !step.current || terminal) expect(after).toBeNull();
                if (step.action === 'accept') {
                    expect(after === 'accepted').toBe(
                        state === 'offered' && step.actor === 'peer' && step.shared && step.current && step.fresh,
                    );
                }
                if (after === 'accepted') peerAccepted = true;
                if (after === 'verified') {
                    expect(peerAccepted).toBe(true);
                    expect(step.actor).toBe('proposer');
                    expect(step.shared && step.fresh).toBe(true);
                }
                if (after !== null) {
                    state = after;
                    terminal = state === 'declined' || state === 'withdrawn' || state === 'verified';
                }
            }
        }), options);
    });

    it('refuses extra material, a supplied identity, or a substitute scope', () => {
        fc.assert(fc.property(fc.constantFrom('material', 'actor', 'scope', 'attachment'), fc.string(), (key, value) => {
            expect(parseRoomWorkCommand({ action: 'offer', peer: 'did:civic:noesis:peer' })).not.toBeNull();
            expect(parseRoomWorkCommand({ action: 'offer', peer: 'did:civic:noesis:peer', [key]: value })).toBeNull();
        }), options);
    });
});

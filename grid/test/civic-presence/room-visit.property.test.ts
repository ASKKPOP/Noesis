import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { leaseMutation, ROOM_LEASE_MS, type Lease } from '../../src/civic-presence/room-visit.js';

const seed = Number(process.env.PBT_SEED ?? 18201215);
const lease = (expires_at_ms: number, lease_epoch: number, sharing_active: boolean): Lease => ({
    civic_did: 'did:civic:noesis:pilot', receipt_id: 'receipt', avatar: 4,
    expires_at_ms, lease_epoch, sharing_active,
});

describe('P-ROOMSOCIAL-04 and P-ROOMSOCIAL-05 authoritative pilot occupancy', () => {
    it('never extends a stale, expired or inadmissible lease', () => {
        console.log('P-ROOMSOCIAL-04/05', { seed, numRuns: 1000 });
        fc.assert(fc.property(fc.integer({ min: 1, max: 200 }), fc.integer({ min: -60_000, max: 60_000 }),
            fc.boolean(), fc.boolean(), fc.constantFrom('renew', 'leave', 'sharing'), fc.boolean(),
            (epoch, offset, epochMatches, admitted, action, shares) => {
                const now = 100_000;
                const before = lease(now + offset, epoch, !shares);
                const command = { action, lease_epoch: epochMatches ? epoch : epoch + 1,
                    share_avatar: shares, avatar: 1 } as const;
                const after = leaseMutation(before, command, now, admitted);
                const unavailable = !admitted && (action === 'renew' || (action === 'sharing' && shares));
                if (!epochMatches || (action !== 'leave' && (offset <= 0 || unavailable))) {
                    expect(after).toBeNull();
                    return;
                }
                expect(after?.lease_epoch).toBe(epoch);
                expect(after?.receipt_id).toBe(before.receipt_id);
                expect(after?.expires_at_ms).toBe(action === 'renew' ? now + ROOM_LEASE_MS : action === 'leave' ? Math.min(now, before.expires_at_ms) : before.expires_at_ms);
                expect(after?.sharing_active).toBe(action === 'leave' ? false : action === 'sharing' ? shares : before.sharing_active);
            }), { seed, numRuns: 1000 });
    });
});

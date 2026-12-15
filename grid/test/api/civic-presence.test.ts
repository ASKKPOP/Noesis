import { describe, it, expect } from 'vitest';
import Fastify from 'fastify';
import { registerCivicPresenceRoutes } from '../../src/api/routes/civic-presence.js';
import type { GridServices } from '../../src/api/server.js';

describe('POST /api/v1/civic/presence — heartbeat (SLEEP-01)', () => {
  it.skip('Brain JWT required; missing Authorization → 401 (T-41-01)', () => {});
  it.skip('valid Brain JWT updates last_seen_at + last_seen_tick + cancels grace timer; response { status, grace_timer_active, last_seen_tick }', () => {});
  it.skip('frozen Civic-DID heartbeat → 409 civic_did_frozen (T-41-04)', () => {});
});

describe('GET /api/v1/civic/presence — public (SLEEP-01)', () => {
  it('returns only identity, status and last seen for desktop profiles inside the border', async () => {
    const app = Fastify();
    const records = ['awake', 'away', 'absent', 'presumed_departed'].map((presenceStatus, i) => ({
      civicDid: 'did:civic:noesis:' + i, presenceStatus, lastSeenAt: i ? new Date(1000 * i) : null,
      location: 'private',
    }));
    await registerCivicPresenceRoutes(app, {
      presenceService: { listAllPresence: async () => records },
    } as unknown as GridServices);
    const res = await app.inject({ method: 'GET', url: '/api/v1/civic/presence' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ nous: records.map(r => ({
      civic_did: r.civicDid, presence_status: r.presenceStatus, last_seen_at: r.lastSeenAt?.toISOString() ?? null,
    })) });
    await app.close();
  });
});

describe('GET /api/v1/civic/presence/me — Brain JWT fallback (SLEEP-03)', () => {
  it.skip('returns Grid-stored last_seen_tick for caller Civic-DID; 401 without Brain JWT', () => {});
});

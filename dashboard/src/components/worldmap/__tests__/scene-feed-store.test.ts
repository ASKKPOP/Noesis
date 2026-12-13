import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createSceneFeedStore } from '../scene-feed-store';
import { GENESIS_SEED } from '../OrbitalGenesisMap';
import { TEMPLATE_ZONES } from '../zone-view';
import type { OrbitalHandle } from '../orbital-station-scene';

describe('createSceneFeedStore', () => {
    const fetchMock = vi.fn();

    beforeEach(() => {
        fetchMock.mockReset();
        vi.stubGlobal('fetch', fetchMock);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('fetches initial feeds on subscribe and pushes updates to the OrbitalHandle', async () => {
        const liveParcels = GENESIS_SEED.slice(0, 2);
        const setParcels = vi.fn();
        const setZones = vi.fn();
        const setObjects = vi.fn();
        const handle: Partial<OrbitalHandle> = { setParcels, setZones, setObjects };

        fetchMock.mockImplementation((url: string) => {
            if (url.endsWith('/api/v1/civic/parcels')) {
                return Promise.resolve({ ok: true, json: () => Promise.resolve({ parcels: liveParcels }) });
            }
            if (url.endsWith('/api/v1/zoning/zones')) {
                return Promise.resolve({ ok: true, json: () => Promise.resolve({ zones: TEMPLATE_ZONES }) });
            }
            if (url.endsWith('/api/v1/orbital/objects')) {
                return Promise.resolve({ ok: true, json: () => Promise.resolve({ objects: [] }) });
            }
            if (url.endsWith('/api/v1/grid/nous')) {
                return Promise.resolve({ ok: true, json: () => Promise.resolve({ nous: [] }) });
            }
            if (url.includes('/api/v1/scene/events')) {
                return Promise.resolve({ ok: true, json: () => Promise.resolve({ cursor: 1, events: [] }) });
            }
            return Promise.resolve({ ok: false, json: () => Promise.resolve({}) });
        });

        const store = createSceneFeedStore({
            origin: 'http://grid.test',
            getHandle: () => handle as OrbitalHandle,
            getDistrict: () => null,
        });

        expect(store.getServerSnapshot().source).toBe('seed');

        const listener = vi.fn();
        const unsub = store.subscribe(listener);

        await vi.waitFor(() => {
            expect(store.getSnapshot().source).toBe('live');
        });

        expect(store.getSnapshot().parcels).toEqual(liveParcels);
        expect(setParcels).toHaveBeenCalledWith(liveParcels);
        expect(setObjects).toHaveBeenCalledWith([]);
        expect(listener).toHaveBeenCalled();

        unsub();
    });
});

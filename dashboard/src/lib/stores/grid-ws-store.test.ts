import { describe, it, expect, vi } from 'vitest';
import { createGridWsStore } from './grid-ws-store';
import { FirehoseStore } from './firehose-store';
import { PresenceStore } from './presence-store';
import { HeartbeatStore } from './heartbeat-store';
import { SelectionStore } from './selection-store';

vi.mock('@/lib/transport/ws-client', () => {
    const instances: Array<{
        url: string;
        connect: ReturnType<typeof vi.fn>;
        close: ReturnType<typeof vi.fn>;
        bumpLastSeenId: ReturnType<typeof vi.fn>;
        on: ReturnType<typeof vi.fn>;
    }> = [];
    class MockWsClient {
        url: string;
        connect = vi.fn();
        close = vi.fn();
        bumpLastSeenId = vi.fn();
        on = vi.fn(() => vi.fn());
        constructor(opts: { url: string }) {
            this.url = opts.url;
            instances.push(this);
        }
    }
    return { WsClient: MockWsClient, __instances: instances };
});

describe('createGridWsStore', () => {
    it('connects on first subscribe and closes when the last subscriber unsubscribes', async () => {
        const mod = await import('@/lib/transport/ws-client');
        const instances = (mod as unknown as { __instances: Array<{ url: string; connect: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn> }> }).__instances;
        instances.length = 0;

        const stores = {
            firehose: new FirehoseStore(),
            presence: new PresenceStore(),
            heartbeat: new HeartbeatStore(),
            selection: new SelectionStore(),
        };
        const wsStore = createGridWsStore('https://grid.example.test', stores);
        expect(wsStore.getSnapshot()).toBeNull();
        expect(wsStore.getServerSnapshot()).toBeNull();

        const unsub1 = wsStore.subscribe(() => {});
        const unsub2 = wsStore.subscribe(() => {});
        expect(instances).toHaveLength(1);
        expect(instances[0].url).toBe('wss://grid.example.test/ws/events');
        expect(instances[0].connect).toHaveBeenCalledTimes(1);

        unsub1();
        expect(instances[0].close).not.toHaveBeenCalled();

        unsub2();
        expect(instances[0].close).toHaveBeenCalledTimes(1);
    });
});

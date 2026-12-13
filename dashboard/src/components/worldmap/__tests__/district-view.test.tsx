import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DistrictHandle, DistrictNous } from '../district-scene';
import { GENESIS_SEED } from '../OrbitalGenesisMap';
import { translator } from '../map-i18n';

const mountDistrictMock = vi.fn<(canvas: HTMLCanvasElement, accent: number) => DistrictHandle>();
const mountBevyDistrictMock = vi.fn();

vi.mock('../district-scene', () => ({
    mountDistrict: (canvas: HTMLCanvasElement, accent: number) => mountDistrictMock(canvas, accent),
}));

vi.mock('../orbital-bevy', () => ({
    mountBevyDistrict: (...args: unknown[]) => mountBevyDistrictMock(...args),
    rendererChoice: () => 'three' as const,
}));

import DistrictView from '../DistrictView';

function makeHandle() {
    return {
        setLots: vi.fn(),
        setNous: vi.fn(),
        act: vi.fn(),
        pulse: vi.fn(),
        dispose: vi.fn(),
    };
}

describe('DistrictView', () => {
    const t = translator('en');

    beforeEach(() => {
        mountDistrictMock.mockReset();
        mountBevyDistrictMock.mockReset();
    });

    afterEach(() => {
        cleanup();
    });

    it('mounts via ref callback, syncs lots/residents on change without remounting, remounts on zone change, and disposes on unmount', () => {
        const h1 = makeHandle();
        const h2 = makeHandle();
        mountDistrictMock.mockReturnValueOnce(h1).mockReturnValueOnce(h2);

        const onHandle = vi.fn();
        const baseParcels = GENESIS_SEED.slice(0, 10);
        const r1: DistrictNous[] = [{ did: 'did:noesis:alpha', name: 'Alpha', color: 0x3fa6bd, asleep: false }];

        const { rerender, unmount } = render(
            <DistrictView
                zoneId="business"
                zoneLabel="Business"
                color={0xc2a878}
                parcels={baseParcels}
                residents={r1}
                t={t}
                onClose={() => {}}
                onHandle={onHandle}
            />,
        );

        expect(mountDistrictMock).toHaveBeenCalledTimes(1);
        expect(onHandle).toHaveBeenCalledWith(h1);
        expect(h1.setLots).toHaveBeenCalledTimes(1);
        expect(h1.setNous).toHaveBeenCalledTimes(1);

        // Resident sleep state changes -> pushes setLots/setNous once without remounting canvas
        const r2: DistrictNous[] = [{ did: 'did:noesis:alpha', name: 'Alpha', color: 0x3fa6bd, asleep: true }];
        rerender(
            <DistrictView
                zoneId="business"
                zoneLabel="Business"
                color={0xc2a878}
                parcels={baseParcels}
                residents={r2}
                t={t}
                onClose={() => {}}
                onHandle={onHandle}
            />,
        );

        expect(mountDistrictMock).toHaveBeenCalledTimes(1);
        expect(h1.setLots).toHaveBeenCalledTimes(2);
        expect(h1.setNous).toHaveBeenCalledTimes(2);

        // Zone change -> stage key changes -> disposes h1 and mounts h2
        rerender(
            <DistrictView
                zoneId="residential"
                zoneLabel="Residential"
                color={0x5a84c4}
                parcels={GENESIS_SEED}
                residents={r2}
                t={t}
                onClose={() => {}}
                onHandle={onHandle}
            />,
        );

        expect(h1.dispose).toHaveBeenCalledTimes(1);
        expect(mountDistrictMock).toHaveBeenCalledTimes(2);
        expect(onHandle).toHaveBeenLastCalledWith(h2);
        expect(h2.setLots).toHaveBeenCalledTimes(1);
        expect(h2.setNous).toHaveBeenCalledTimes(1);

        unmount();
        expect(h2.dispose).toHaveBeenCalledTimes(1);
        expect(onHandle).toHaveBeenLastCalledWith(null);
    });
});

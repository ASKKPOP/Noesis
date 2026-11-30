/**
 * /grid/replay — server component.
 *
 * Phase 13 (REPLAY-05 / D-13-04 / D-13-05).
 *
 * This file stays a server component (no 'use client'). Its only job is to:
 *   1. Read NEXT_PUBLIC_GRID_ORIGIN at request time.
 *   2. Best-effort fetch audit slice metadata (start tick, end tick, entry count)
 *      from /api/v1/grid/audit?limit=1 for initial slider bounds.
 *   3. Best-effort fetch region topology (regions + connections) from
 *      /api/v1/grid/regions — region topology is replay-mode-invariant.
 *   4. Hand everything to <ReplayClient /> which owns the replay lifecycle.
 *
 * No auth tokens are rendered here; tier state is client-side per D-01.
 */

import { ReplayClient } from './replay-client';
import { safeGridRead } from '@/lib/server-grid-fetch';
import { borderCookieHeaders } from '@/lib/border-cookies';
import { InsideGridNotice } from '@/components/immigration/InsideGridNotice';
import { ImmigrationRequiredError, isImmigrationRequiredError } from '@/lib/immigration-refusal';
import type { Region, RegionConnection } from '@/lib/protocol/region-types';

interface AuditBoundsResponse {
    startTick?: number;
    endTick?: number;
    total?: number;
    entries?: Array<{ id: number }>;
}

interface RegionsResponse {
    readonly regions: readonly Region[];
    readonly connections: readonly RegionConnection[];
}

async function fetchAuditBounds(origin: string): Promise<{ startTick: number; endTick: number }> {
    const read = await safeGridRead<AuditBoundsResponse>(
        `${origin}/api/v1/grid/audit?limit=1`,
        { cache: 'no-store', headers: await borderCookieHeaders() },
    );
    if (read.state === 'refused') throw new ImmigrationRequiredError('/api/v1/grid/audit');
    const body = read.state === 'ok' ? read.data : null;
    if (!body) {
        return { startTick: 0, endTick: 0 };
    }
    const startTick = body.startTick ?? 0;
    const endTick = body.endTick ?? (body.total ?? 0);
    return { startTick, endTick };
}

async function fetchRegions(origin: string): Promise<RegionsResponse> {
    const read = await safeGridRead<RegionsResponse>(
        `${origin}/api/v1/grid/regions`,
        { cache: 'no-store', headers: await borderCookieHeaders() },
    );
    if (read.state === 'refused') throw new ImmigrationRequiredError('/api/v1/grid/regions');
    const body = read.state === 'ok' ? read.data : null;
    if (!body || !Array.isArray(body.regions) || !Array.isArray(body.connections)) {
        throw new Error('Grid regions response malformed');
    }
    return body;
}

export default async function ReplayPage(): Promise<React.ReactElement> {
    const origin = process.env.NEXT_PUBLIC_GRID_ORIGIN ?? 'http://localhost:8080';
    let initialBounds = { startTick: 0, endTick: 0 };
    let regions: readonly Region[] = [];
    let connections: readonly RegionConnection[] = [];

    let refused = false;
    try {
        initialBounds = await fetchAuditBounds(origin);
    } catch (err) {
        // Grid unavailable on load — client will show empty scrubber (graceful)
        if (isImmigrationRequiredError(err)) refused = true;
    }

    try {
        const regionData = await fetchRegions(origin);
        regions = regionData.regions;
        connections = regionData.connections;
    } catch (err) {
        // Grid unavailable — replay surface shows empty region map (graceful)
        if (isImmigrationRequiredError(err)) refused = true;
    }

    // D-V3-48: the replay reads only inside routes — refused at the border, show the way in instead.
    if (refused) {
        return (
            <main className="bg-[#0a0a0c] min-h-screen px-8 py-8 max-w-[960px] mx-auto">
                <InsideGridNotice />
            </main>
        );
    }

    return (
        <ReplayClient
            operatorTier="H1"
            entries={[]}
            startTick={initialBounds.startTick}
            endTick={initialBounds.endTick}
            gridId=""
            origin={origin}
            regions={regions}
            connections={connections}
        />
    );
}

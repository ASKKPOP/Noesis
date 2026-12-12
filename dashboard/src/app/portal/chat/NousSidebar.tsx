'use client';

import { InsideGridNotice } from '@/components/immigration/InsideGridNotice';
import { responseIsRefusal } from '@/lib/immigration-refusal';
import { useId } from 'react';
import useSWR from 'swr';
import NousCard, { type NousRosterEntry } from './NousCard';

interface NousSidebarProps {
    selectedNousId: string | null;
    onSelect: (nousId: string) => void;
}

const NOUS_METADATA: Record<string, { tagline: string; name: string }> = {
    sophia: { tagline: 'Philosopher · Genesis Grid', name: 'Sophia' },
    hermes: { tagline: 'Merchant · Genesis Grid', name: 'Hermes' },
    themis: { tagline: 'Lawkeeper · Genesis Grid', name: 'Themis' },
};

const NOUS_IDS = ['sophia', 'hermes', 'themis'] as const;

const gridBase = process.env.NEXT_PUBLIC_GRID_ORIGIN ?? 'http://localhost:8080';

type RosterState = {
    statusMap: Record<string, 'online' | 'busy' | 'offline'>;
    refused: boolean;
};

const OFFLINE_ROSTER: Record<string, 'online' | 'busy' | 'offline'> = {
    sophia: 'offline',
    hermes: 'offline',
    themis: 'offline',
};

export default function NousSidebar({ selectedNousId, onSelect }: NousSidebarProps) {
    const instanceId = useId();
    const { data } = useSWR<RosterState>(
        ['portal-chat-nous-roster', instanceId],
        async () => {
            try {
                const r = await fetch(`${gridBase}/api/v1/grid/nous`, { credentials: 'include' });
                // D-V3-48: refused at the border — say so; the cards stay offline.
                if (await responseIsRefusal(r)) return { statusMap: OFFLINE_ROSTER, refused: true };
                const rows: Array<{ id: string; status: string }> = r.ok ? await r.json() : [];
                const statusMap: Record<string, 'online' | 'busy' | 'offline'> = { ...OFFLINE_ROSTER };
                for (const entry of rows) {
                    const s = entry.status;
                    if (entry.id && (s === 'online' || s === 'busy' || s === 'offline')) {
                        statusMap[entry.id] = s;
                    }
                }
                return { statusMap, refused: false };
            } catch {
                return { statusMap: OFFLINE_ROSTER, refused: false };
            }
        },
        { revalidateOnFocus: false, shouldRetryOnError: false },
    );
    const rosterStatus = data?.statusMap ?? OFFLINE_ROSTER;
    const refused = data?.refused ?? false;

    const nousEntries: NousRosterEntry[] = NOUS_IDS.map(id => ({
        id,
        name: NOUS_METADATA[id].name,
        status: rosterStatus[id] ?? 'offline',
    }));

    return (
        <div style={{
            width: 256,
            flexShrink: 0,
            borderRight: '1px solid var(--rule)',
            background: 'var(--parchment)',
            overflowY: 'auto',
        }}>
            <div style={{
                fontFamily: 'var(--serif)',
                fontSize: 20,
                fontWeight: 600,
                color: 'var(--ink)',
                padding: '16px 16px 8px',
            }}>
                Nous
            </div>
            {refused && <div style={{ padding: '0 12px 8px' }}><InsideGridNotice compact /></div>}
            {nousEntries.map(nous => (
                <NousCard
                    key={nous.id}
                    nous={nous}
                    isSelected={selectedNousId === nous.id}
                    onClick={() => onSelect(nous.id)}
                    tagline={NOUS_METADATA[nous.id].tagline}
                />
            ))}
        </div>
    );
}

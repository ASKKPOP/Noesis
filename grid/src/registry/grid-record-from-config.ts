/**
 * H1 (first version) — derive a GridRegistry record from a GenesisConfig.
 *
 * Replaces the hardcoded "Genesis Polis / EARTH_ORBIT" registration in main.ts so a
 * Grid launched with a different config (e.g. MOON_CONFIG) self-registers correctly:
 * Polis name per D-V3-31 (`<GridName> Polis`) and the config's GridEnvironment.
 */
import type { GenesisConfig } from '../genesis/types.js';
import type { GridRecord } from './grid-registry.js';

/**
 * P-POLIS-01 (D-V3-31): a Grid's government is named `<GridName> Polis` with the Grid's name capitalised,
 * e.g. 'genesis' → 'Genesis Polis'. Only the first character changes; the rest of the name is kept as written.
 */
export function polisNameOf(gridName: string): string {
    return `${gridName.charAt(0).toUpperCase()}${gridName.slice(1)} Polis`;
}

export function gridRecordFromConfig(config: GenesisConfig): GridRecord {
    return {
        gridId: config.gridName.toLowerCase(),
        name: config.gridName,
        gridDomain: config.gridDomain,
        polisName: polisNameOf(config.gridName),   // D-V3-31: per-Grid government naming (P-POLIS-01)
        description: config.description ?? `The ${config.gridName} Grid.`,
        status: 'active',
        environment: config.environment,
        visibility: config.visibility ?? 'public',   // D-V3-41: creator's choice, public unless set
    };
}

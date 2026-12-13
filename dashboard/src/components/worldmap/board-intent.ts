import type { MapEvent } from './grid-model';

export const BOARD_ROOM = 'commons-archive';

// P-GBRD-04. The mount can only request the signed-in viewer's project list.
// Neither a project identifier nor an authorization credential crosses this bridge.
export function acceptsBoardIntent(e: MapEvent, origin: string, grid: string, room: string | null, admitted: boolean): boolean {
    if (!admitted || grid !== 'genesis' || room !== BOARD_ROOM || !e.fromViewer || e.origin !== origin) return false;
    const data = e.data;
    return typeof data === 'object' && data !== null && !Array.isArray(data) && Object.keys(data).length === 5 &&
        'source' in data && data.source === 'noesis-grid-viewer' && 'type' in data && data.type === 'open_board' &&
        'grid' in data && data.grid === grid && 'space' in data && data.space === room &&
        'slot' in data && data.slot === 'board-1';
}

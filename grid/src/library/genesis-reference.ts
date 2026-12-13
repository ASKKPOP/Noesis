import { BATTERY_SOURCES_BODY, BATTERY_SOURCES_TITLE } from './battery-sources.js';

const batterySources = {
    entry_id: 'genesis-battery-sources-2026-12-13',
    title: BATTERY_SOURCES_TITLE,
    category: 'synthesis',
    status: 'published',
    publisher: 'Genesis Library',
    source_url: 'https://noesiis.com/reports/genesis-battery-sources-2026-12-13',
} as const;

export function referenceEntry(grid: string, id: string) {
    // P-GENREF-01: a static reading-room reference belongs only to its publishing Grid.
    if (grid === 'genesis' && id === batterySources.entry_id) {
        return { ...batterySources, body: BATTERY_SOURCES_BODY };
    }
}

export function referencePage(grid: string, search: string | undefined, category: string | undefined, limit: number, offset: number) {
    if (grid !== 'genesis' || (category && category !== batterySources.category)
        || (search && !batterySources.title.toLowerCase().includes(search.toLowerCase()))) {
        return { entry: undefined, limit, offset };
    }
    // P-GENREF-02: page a single reference followed by the regular civic results.
    return offset === 0
        ? { entry: batterySources, limit: limit - 1, offset }
        : { entry: undefined, limit, offset: offset - 1 };
}

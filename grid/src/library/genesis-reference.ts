import { BATTERY_SOURCES_BODY, BATTERY_SOURCES_TITLE } from './battery-sources.js';

const batterySources = {
    entry_id: 'genesis-battery-sources-2026-12-13',
    title: BATTERY_SOURCES_TITLE,
    category: 'synthesis',
    status: 'published',
    publisher: 'Genesis Library',
    source_url: 'https://noesiis.com/reports/genesis-battery-sources-2026-12-13',
} as const;

// P-GENREF-03: a research query can name a topic anywhere in the phrase.
const batteryTopic = /\b(?:batter(?:y|ies)|dongguk|thin film|lipon|silicon anodes?|electrolytes?|relithiation|ncm(?:622)?|cathode regeneration|direct (?:recycling|regeneration)|kaist)\b/;

export function referenceEntry(grid: string, id: string) {
    // P-GENREF-01: a static reading-room reference belongs only to its publishing Grid.
    if (grid === 'genesis' && id === batterySources.entry_id) {
        return { ...batterySources, body: BATTERY_SOURCES_BODY };
    }
}

export function referencePage(grid: string, search: string | undefined, category: string | undefined, limit: number, offset: number) {
    const query = search?.toLowerCase();
    if (grid !== 'genesis' || (category && category !== batterySources.category)
        || (query && !batterySources.title.toLowerCase().includes(query)
            && !batteryTopic.test(query.replace(/[^a-z0-9]+/g, ' ')))) {
        return { entry: undefined, limit, offset };
    }
    // P-GENREF-02: page a single reference followed by the regular civic results.
    return offset === 0
        ? { entry: batterySources, limit: limit - 1, offset }
        : { entry: undefined, limit, offset: offset - 1 };
}

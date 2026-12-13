const hour = 3600000;
const day = 24 * hour;
const hoursPerWindow = 336;

function csvFields(line: string): string[] {
    const fields: string[] = [];
    const field = /(?:"((?:[^"]|"")*)"|([^,"]*))(,|$)/y;
    let offset = 0;
    while (true) {
        field.lastIndex = offset;
        const match = field.exec(line);
        if (!match) throw new Error('Invalid EIA CSV');
        fields.push(match[1]?.replaceAll('""', '"') ?? match[2]);
        if (!match[3]) return fields;
        offset = field.lastIndex;
    }
}

function utcHour(value: string): number {
    const parts = /^(\d{1,2})\/(\d{1,2})\/(\d{4}) (\d{1,2}):00:00 (AM|PM)$/.exec(value);
    if (!parts) throw new Error('Invalid EIA timestamp');
    const [month, date, year, clock] = parts.slice(1, 5).map(Number);
    const meridiem = parts[5];
    const time = Date.UTC(year, month - 1, date, clock % 12 + (meridiem === 'PM' ? 12 : 0));
    const parsed = new Date(time);
    if (clock < 1 || clock > 12 || parsed.getUTCFullYear() !== year
        || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== date) {
        throw new Error('Invalid EIA timestamp');
    }
    return time;
}

export async function parseDemand(lines: AsyncIterable<string>): Promise<Map<number, number | null>> {
    let columns: number[] | undefined;
    const readings = new Map<number, number | null>();
    for await (const raw of lines) {
        const line = raw.trim();
        if (!line) continue;
        if (!columns) {
            const header = csvFields(line);
            columns = ['Balancing Authority', 'UTC Time at End of Hour', 'Demand (MW)'].map(name => {
                const index = header.indexOf(name);
                if (index < 0 || index !== header.lastIndexOf(name)) throw new Error('Unexpected EIA columns');
                return index;
            });
            continue;
        }
        const [authority, utc, demand] = columns;
        if (authority === 0 && !/^(?:CISO|"CISO"),/.test(line)) continue;
        const fields = csvFields(line);
        if (fields[authority] !== 'CISO') continue;

        if (fields[utc] === undefined || fields[demand] === undefined) throw new Error('Missing EIA fields');
        const time = utcHour(fields[utc]);
        const field = fields[demand].trim();
        const mw = field === '' ? null : Number(field);
        if (mw !== null && (!/^\d+(?:\.\d+)?$/.test(field) || mw > 1e9)) throw new Error('Invalid EIA demand');
        if (readings.has(time) && readings.get(time) !== mw) throw new Error('Conflicting EIA readings');
        readings.set(time, mw);
    }
    if (!columns) throw new Error('Missing EIA header');
    return readings;
}

export function selectDemand(readings: ReadonlyMap<number, number | null>, now: number) {
    let latest = -Infinity;
    for (const [time, reading] of readings) {
        if (reading !== null && time <= now && time > latest) latest = time;
    }
    if (latest === -Infinity) return null;
    const end = Math.floor(latest / day) * day;
    const start = end - hoursPerWindow * hour;
    const values = Array.from({ length: hoursPerWindow }, (_, i) => readings.get(start + i * hour) ?? null);
    if (values.every(v => v === null)) return null;
    return { startUtc: new Date(start).toISOString().replace('.000Z', 'Z'), values };
}

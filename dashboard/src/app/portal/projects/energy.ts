type Hours = { startUtc: string; values: (number | null)[] };
export type Input = Hours & {
    series: string;
    sourceUrl: string;
    nextQuestion: string;
    isSimulation: boolean;
};

export function hour(start: string, i: number) {
    return new Date(Date.parse(start) + 3600000 * i).toISOString().replace('.000', '');
}

export function csv({ startUtc, values }: Hours) {
    return ['UTC,MW', ...values.map((mw, i) => hour(startUtc, i) + ',' + (mw ?? ''))].join('\n');
}

export function parseCsv(text: string): Hours {
    const rows = text.trim().split(/\r?\n/);
    if (rows[0].toUpperCase() === 'UTC,MW') rows.shift();
    if (rows.length !== 336) throw Error('Include 336 hourly rows. Keep the timestamp for each missing reading.');
    const startUtc = rows[0].split(',')[0].trim();
    if (!/^\d{4}-\d\d-\d\dT00:00:00Z$/.test(startUtc) || !Number.isFinite(Date.parse(startUtc)))
        throw Error('Begin at midnight UTC, for example 2026-01-05T00:00:00Z.');
    const values = rows.map((line, i) => {
        const fields = line.split(',').map(s => s.trim());
        if (fields.length !== 2 || fields[0] !== hour(startUtc, i))
            throw Error(`Expected ${hour(startUtc, i)},MW at hour ${i + 1}.`);
        const mw = fields[1];
        if (!mw) return null;
        if (!/^(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(mw) || Number(mw) > 1e9)
            throw Error(`Check hour ${i + 1}. Enter 0 to 1 billion MW or leave the value blank.`);
        return Number(mw);
    });
    return { startUtc, values };
}

export function summarize(values: Hours['values']) {
    const counts = [0, 0];
    const peaks: (number | null)[] = [null, null];
    values.forEach((mw, i) => {
        if (mw === null) return;
        const week = i < 168 ? 0 : 1;
        counts[week]++;
        const index = peaks[week];
        if (index === null || mw > values[index]!) peaks[week] = i;
    });
    return { counts, peaks: peaks.map((p, w) => counts[w] === 168 ? p : null) };
}

export function example(complete: boolean): Input {
    const values: Hours['values'] = Array.from({ length: 336 }, (_, i) =>
        Math.round(410 + 90 * Math.sin((i - 9) * Math.PI / 12) + 10 * Math.cos(i)));
    values[16] = 540;
    values[183] = 530;
    values[187] = complete ? 560 : null;
    return {
        series: 'Example · Simulated demand', sourceUrl: 'https://example.org/energy',
        nextQuestion: 'Did the peak shift later in the second week?',
        isSimulation: true, startUtc: '2026-01-05T00:00:00Z', values,
    };
}

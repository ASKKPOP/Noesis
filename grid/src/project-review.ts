import { parseSave } from './project-boards.js';

export interface Review {
    revisionId: string;
    isSimulation: boolean;
    peaks: (number | null)[];
    counts: number[];
}

export function review(revision: unknown): Review {
    if (!revision || typeof revision !== 'object' || !('revisionId' in revision)
        || typeof revision.revisionId !== 'string' || !revision.revisionId) throw new Error('invalid_revision');
    const input = parseSave({ ...revision, nousDid: '' });
    if (!input) throw new Error('invalid_revision');

    const firstDay = new Date(input.startUtc).getUTCDay();
    const peaks: (number | null)[] = [];
    const counts: number[] = [];
    for (const offset of [0, 168]) {
        let count = 0;
        let maximum = -Infinity;
        let peak = null;
        for (let i = offset; i < offset + 168; i++) {
            const day = (firstDay + Math.floor(i / 24)) % 7;
            const reading = input.values[i];
            if (day === 0 || day === 6 || reading === null) continue;
            count++;
            if (reading > maximum) {
                maximum = reading;
                peak = i;
            }
        }
        counts.push(count);
        peaks.push(count === 120 ? peak : null);
    }
    return { revisionId: revision.revisionId, isSimulation: input.isSimulation, counts, peaks };
}

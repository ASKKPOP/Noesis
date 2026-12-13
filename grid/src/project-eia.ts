import { parseSave } from './project-boards.js';
import { planDueReview, type ResearchMode } from './project-schedule.js';

export const eiaSeries = 'CISO · EIA-930 demand (MW) · UTC hour ending';

const sourcePattern = /^https:\/\/www\.eia\.gov\/electricity\/gridmonitor\/sixMonthFiles\/EIA930_BALANCE_\d{4}_(?:Jan_Jun|Jul_Dec)\.csv$/;
const day = 86400000;

export function isEiaSource(sourceUrl: string): boolean {
    return sourcePattern.test(sourceUrl);
}

export interface EiaSubmission {
    grantId: string;
    parentId: string;
    nextRun: string;
    startUtc: string;
    sourceUrl: string;
    values: (number | null)[];
}

export function parseEiaSubmission(value: unknown, now: number): EiaSubmission | null {
    if (!value || typeof value !== 'object' || Object.keys(value).length !== 6) return null;
    const { grantId, parentId, nextRun, startUtc, sourceUrl, values } = value as Partial<EiaSubmission>;
    if (typeof grantId !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(grantId)
        || typeof parentId !== 'string' || typeof nextRun !== 'string' || typeof startUtc !== 'string'
        || typeof sourceUrl !== 'string' || !isEiaSource(sourceUrl) || !Array.isArray(values)) return null;
    const due = Date.parse(nextRun);
    if (!Number.isFinite(due) || new Date(due).toISOString() !== nextRun) return null;
    const save = parseSave({ parentId, sourceUrl, startUtc, values, nousDid: '', series: eiaSeries,
        isSimulation: false, nextQuestion: '' });
    if (!save || values.every(v => v === null)
        || Date.parse(startUtc) + 14 * day > Math.floor(now / day) * day) return null;
    return { grantId, parentId, nextRun, startUtc, sourceUrl, values };
}

export function decideEiaRun(
    schedule: { mode: ResearchMode; grantId: string | null; active: boolean; nextRun: string | null; endDate: string | null;
        revisionId: string; previousStartUtc?: string },
    input: Pick<EiaSubmission, 'grantId' | 'parentId' | 'nextRun' | 'startUtc'>,
    now: number,
) {
    if (schedule.mode !== 'nous_eia' || schedule.grantId !== input.grantId || schedule.nextRun !== input.nextRun || schedule.revisionId !== input.parentId
        || (schedule.previousStartUtc !== undefined && input.startUtc < schedule.previousStartUtc)) return null;
    return planDueReview(schedule.nextRun, schedule.active, now, schedule.endDate);
}

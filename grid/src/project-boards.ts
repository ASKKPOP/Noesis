import { createHash, randomUUID } from 'node:crypto';
import { HUMAN_DID_RE, NOUS_EXISTENCE_DID_RE } from './util/id-patterns.js';

export interface Board {
    id: string;
    ownerDid: string;
    nousDid: string;
    readers: string[];
    revisionId: string;
    savedAt: string;
}

interface Save {
    id?: string;
    parentId: string | null;
    nousDid: string;
    sourceUrl: string;
    series: string;
    startUtc: string;
    values: (number | null)[];
    isSimulation: boolean;
    nextQuestion: string;
}

export const MAX_BOARD_REVISIONS = 200;

export function normalizeReaders(raw: unknown): string[] {
    let parsed: unknown = raw;
    if (typeof raw === 'string') {
        try {
            parsed = JSON.parse(raw);
        } catch {
            return [];
        }
    }
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((r): r is string => typeof r === 'string');
}

export function parseRevisionRow(raw: unknown): Record<string, unknown> | null {
    try {
        const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
        return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
            ? (parsed as Record<string, unknown>)
            : null;
    } catch {
        return null;
    }
}

export function canRead(board: Board, did: string, sponsored: boolean): boolean {
    const readers = normalizeReaders(board.readers);
    return did !== '' && (board.ownerDid === did || readers.includes(did) || (board.nousDid === did && sponsored));
}

export function changeReaders(board: Board, actor: string, did: string, grant: boolean): string[] | null {
    if (actor !== board.ownerDid || actor === did || !HUMAN_DID_RE.test(did)) return null;
    const readers = new Set(normalizeReaders(board.readers));
    if (grant) readers.add(did);
    else readers.delete(did);
    return [...readers];
}

function publicSource(value: string): boolean {
    if (value.length > 2048 || !/^https:\/\//i.test(value) || /[\s\\]/.test(value)) return false;
    try {
        const url = new URL(value);
        return !url.username && !url.password && /^(?:[a-z0-9-]+\.)+[a-z]{2,}$/.test(url.hostname)
            && !/\.(localhost|local|internal|lan|home)$/.test(url.hostname);
    } catch {
        return false;
    }
}

export function parseSave(body: unknown): Save | null {
    if (!body || typeof body !== 'object') return null;
    const { id, parentId, nousDid, sourceUrl, series, startUtc, values, isSimulation, nextQuestion } = body as Partial<Save>;
    if ((id !== undefined && (typeof id !== 'string' || id.length !== 36))
        || (parentId !== null && (typeof parentId !== 'string' || parentId.length !== 36))
        || typeof nousDid !== 'string' || nousDid.length > 255 || (nousDid !== '' && !NOUS_EXISTENCE_DID_RE.test(nousDid))
        || typeof sourceUrl !== 'string' || !publicSource(sourceUrl)
        || typeof series !== 'string' || !series.trim() || series.length > 120
        || typeof startUtc !== 'string' || !/^\d{4}-\d\d-\d\dT00:00:00Z$/.test(startUtc)
        || !Number.isFinite(Date.parse(startUtc)) || new Date(startUtc).toISOString() !== startUtc.replace('Z', '.000Z')
        || !Array.isArray(values) || values.length !== 336
        || !values.every(v => v === null || (typeof v === 'number' && v >= 0 && v <= 1e9))
        || typeof isSimulation !== 'boolean' || typeof nextQuestion !== 'string' || nextQuestion.length > 500) return null;
    return { id, parentId, nousDid, sourceUrl, series, startUtc, values, isSimulation, nextQuestion };
}

export function makeRevision(board: Board | null, authorDid: string, save: Save) {
    if (board && (authorDid !== board.ownerDid || save.nousDid !== board.nousDid)) return 'board_not_found';
    if (save.parentId !== (board?.revisionId ?? null)) return 'stale_parent';

    return buildRevision(authorDid, save);
}

export function buildRevision(authorDid: string, save: Save) {
    const { parentId, sourceUrl, series, startUtc, values, isSimulation, nextQuestion } = save;
    const peaks: (number | null)[] = [];
    const counts: number[] = [];
    for (const offset of [0, 168]) {
        const week = values.slice(offset, offset + 168).filter(v => v !== null);
        counts.push(week.length);
        peaks.push(week.length === 168 ? offset + week.indexOf(Math.max(...week)) : null);
    }
    const revision = {
        revisionId: randomUUID(), parentId, savedAt: new Date().toISOString(), authorDid,
        sourceUrl, series, startUtc, values, isSimulation, nextQuestion, peaks, counts,
    };
    return { ...revision, hash: createHash('sha256').update(JSON.stringify(revision)).digest('hex') };
}

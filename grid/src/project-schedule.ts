import type { Pool, PoolConnection, RowDataPacket } from 'mysql2/promise';
import { review } from './project-review.js';

export type ResearchMode = 'saved' | 'nous_eia';

const day = 24 * 60 * 60 * 1000;
const week = 7 * day;
const revisionPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export function openReviewSlot(nextRun: string | null, endDate: string | null, now: number): string | null {
    if (nextRun === null || endDate === null) return nextRun;
    const expiresAt = Date.parse(endDate) + day;
    return now < expiresAt && Date.parse(nextRun) < expiresAt ? nextRun : null;
}

export function changeSchedule(nextRun: string | null, board: { ownerDid: string; revisionId: string },
    command: { did: string; active: boolean; revisionId: string; enabled: boolean; endDate?: unknown; scheduleRevision?: unknown },
    now: number, endDate: string | null = null, scheduleRevision: string | null = null) {
    if (board.ownerDid !== command.did) return 'board_not_found';
    if (!command.active) return 'inactive_account';
    if (command.revisionId !== board.revisionId) return 'stale_parent';
    // P-GEND-04. A configuration command can consume only the revision it read.
    const expected = command.scheduleRevision;
    if (expected === undefined && command.endDate !== undefined) return 'invalid_schedule';
    if (expected !== undefined) {
        if (expected !== null && (typeof expected !== 'string' || expected.length !== 36 || !revisionPattern.test(expected)))
            return 'invalid_schedule';
        if (expected !== scheduleRevision) return 'stale_schedule';
    }
    if (!command.enabled) return { nextRun: null, endDate };
    const stamp = new Date(now).toISOString();
    const current = openReviewSlot(nextRun, endDate, now);
    if (command.endDate === undefined) {
        return { nextRun: endDate === null ? current ?? stamp : current, endDate };
    }
    const requested = command.endDate;
    if (typeof requested !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(requested)) return 'invalid_schedule';
    const parsed = Date.parse(requested);
    if (!Number.isFinite(parsed) || now >= parsed + day
        || new Date(parsed).toISOString().slice(0, 10) !== requested) return 'invalid_schedule';
    return { nextRun: openReviewSlot(current ?? stamp, requested, now), endDate: requested };
}

// P-GREV-01, P-GEND-01, P-GEND-02. One review after downtime, then advance on the original UTC cadence.
export function planDueReview(nextRun: string | null, active: boolean, now: number, endDate: string | null) {
    const slot = openReviewSlot(nextRun, endDate, now);
    if (!active || slot === null) return null;
    const due = Date.parse(slot);
    if (!Number.isFinite(due) || due > now) return null;
    const next = new Date(due + (1 + Math.floor((now - due) / week)) * week).toISOString();
    return { nextRun: openReviewSlot(next, endDate, now) };
}

// Both commands and workers already hold the board lock. Check the exact owner
// and the deadline under current reads, in the same order on both paths.
export async function lockSchedule(db: PoolConnection, grid: string, id: string, ownerDid: string) {
    const [owners] = await db.execute<RowDataPacket[]>(
        'SELECT did FROM human_users WHERE grid_name = ? AND did = ? AND frozen = 0 AND banned = 0 FOR SHARE',
        [grid, ownerDid]);
    const [current] = await db.execute<RowDataPacket[]>(
        'SELECT nextRun, researchMode, researchGrantId, researchNextRun, endDate, scheduleRevision FROM project_board_schedules WHERE grid_name = ? AND board_id = ? FOR UPDATE',
        [grid, id]);
    const row = current[0];
    const mode = (row?.researchMode ?? 'saved') as ResearchMode;
    const nextRun = (mode === 'nous_eia' ? row.researchNextRun : row?.nextRun) as string | null | undefined;
    return { active: owners[0]?.did === ownerDid, nextRun: nextRun ?? null, mode,
        endDate: (row?.endDate ?? null) as string | null, grantId: (row?.researchGrantId ?? null) as string | null,
        scheduleRevision: (row?.scheduleRevision ?? null) as string | null };
}

async function runOne(pool: Pool, grid: string, id: string, now?: number): Promise<boolean> {
    const db = await pool.getConnection();
    try {
        await db.beginTransaction();
        // Acquire the same board lock as append and pause, then recheck the owner and deadline.
        const [boards] = await db.execute<RowDataPacket[]>(
            'SELECT ownerDid, revisionId FROM project_boards WHERE grid_name = ? AND id = ? FOR UPDATE', [grid, id]);
        const { active, endDate, nextRun, mode } = await lockSchedule(db, grid, id, boards[0].ownerDid);
        if (mode !== 'saved' || !active || nextRun === null) {
            await db.rollback();
            return false;
        }
        const [history] = await db.execute<RowDataPacket[]>(`
            SELECT revision FROM project_board_revisions WHERE grid_name = ? AND board_id = ?
            ORDER BY seq DESC LIMIT 1`, [grid, id]);
        const result = review(JSON.parse(history[0].revision));
        if (result.revisionId !== boards[0].revisionId) throw new Error('Revision mismatch');
        const acceptedAt = now ?? Date.now();
        const plan = planDueReview(nextRun, active, acceptedAt, endDate);
        if (!plan) {
            await db.rollback();
            return false;
        }
        await db.execute(`
            UPDATE project_board_schedules SET nextRun = ?, lastRun = ?, result = ?
            WHERE grid_name = ? AND board_id = ?`, [plan.nextRun, new Date(acceptedAt).toISOString(), JSON.stringify(result), grid, id]);
        await db.commit();
        return true;
    } catch (error) {
        await db.rollback().catch(() => db.destroy());
        throw error;
    } finally {
        db.release();
    }
}

export async function runDueReviews(pool: Pool, grid: string, now?: number): Promise<number> {
    const polledAt = new Date(now ?? Date.now()).toISOString();
    let completed = 0;
    let cursor = '';
    for (;;) {
        const [due] = await pool.execute<RowDataPacket[]>(`
            SELECT board_id FROM project_board_schedules
            WHERE grid_name = ? AND researchMode = 'saved' AND nextRun <= ?
                AND (endDate IS NULL OR endDate >= ?) AND board_id > ? ORDER BY board_id LIMIT 100`,
            [grid, polledAt, polledAt.slice(0, 10), cursor]);
        for (const { board_id } of due) {
            try {
                if (await runOne(pool, grid, board_id, now)) completed++;
            } catch {
                console.warn('[Grid] Project review failed. Will retry on the next poll.');
            }
            cursor = board_id;
        }
        if (due.length < 100) return completed;
    }
}

export function startProjectReviews(pool: Pool, grid: string) {
    let pending: Promise<void> | undefined;
    const poll = () => {
        pending ??= runDueReviews(pool, grid).then(() => {}, () => {
            console.warn('[Grid] Project review queue unavailable.');
        }).finally(() => { pending = undefined; });
    };
    const timer = setInterval(poll, 30_000);
    timer.unref();
    poll();
    return async () => {
        clearInterval(timer);
        await pending;
    };
}

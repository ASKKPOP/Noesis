import type { Pool, PoolConnection, RowDataPacket } from 'mysql2/promise';
import { review } from './project-review.js';

export type ResearchMode = 'saved' | 'nous_eia';

const week = 7 * 24 * 60 * 60 * 1000;

export function changeSchedule(nextRun: string | null, board: { ownerDid: string; revisionId: string },
    command: { did: string; active: boolean; revisionId: string; enabled: boolean }, now: number) {
    if (board.ownerDid !== command.did) return 'board_not_found';
    if (!command.active) return 'inactive_account';
    if (command.revisionId !== board.revisionId) return 'stale_parent';
    return { nextRun: command.enabled ? nextRun ?? new Date(now).toISOString() : null };
}

// P-GREV-01. One review after downtime, then resume the original UTC cadence.
export function dueReview(nextRun: string | null, active: boolean, now: number): string | null {
    if (!active || nextRun === null) return null;
    const due = Date.parse(nextRun);
    if (due > now) return null;
    return new Date(due + (1 + Math.floor((now - due) / week)) * week).toISOString();
}

// Both commands and workers already hold the board lock. Check the exact owner
// and the deadline under current reads, in the same order on both paths.
export async function lockSchedule(db: PoolConnection, grid: string, id: string, ownerDid: string) {
    const [owners] = await db.execute<RowDataPacket[]>(
        'SELECT did FROM human_users WHERE grid_name = ? AND did = ? AND frozen = 0 AND banned = 0 FOR SHARE',
        [grid, ownerDid]);
    const [current] = await db.execute<RowDataPacket[]>(
        'SELECT nextRun, researchMode, researchGrantId, researchNextRun FROM project_board_schedules WHERE grid_name = ? AND board_id = ? FOR UPDATE',
        [grid, id]);
    const row = current[0];
    const mode = (row?.researchMode ?? 'saved') as ResearchMode;
    const nextRun = (mode === 'nous_eia' ? row.researchNextRun : row?.nextRun) as string | null | undefined;
    return { active: owners[0]?.did === ownerDid, nextRun: nextRun ?? null, mode,
        grantId: (row?.researchGrantId ?? null) as string | null };
}

async function runOne(pool: Pool, grid: string, id: string, now: number): Promise<boolean> {
    const db = await pool.getConnection();
    try {
        await db.beginTransaction();
        // Acquire the same board lock as append and pause, then recheck the owner and deadline.
        const [boards] = await db.execute<RowDataPacket[]>(
            'SELECT ownerDid, revisionId FROM project_boards WHERE grid_name = ? AND id = ? FOR UPDATE', [grid, id]);
        const { active, nextRun, mode } = await lockSchedule(db, grid, id, boards[0].ownerDid);
        const next = mode === 'saved' ? dueReview(nextRun, active, now) : null;
        if (!next) {
            await db.rollback();
            return false;
        }
        const [history] = await db.execute<RowDataPacket[]>(`
            SELECT revision FROM project_board_revisions WHERE grid_name = ? AND board_id = ?
            ORDER BY seq DESC LIMIT 1`, [grid, id]);
        const result = review(JSON.parse(history[0].revision));
        if (result.revisionId !== boards[0].revisionId) throw new Error('Revision mismatch');
        await db.execute(`
            UPDATE project_board_schedules SET nextRun = ?, lastRun = ?, result = ?
            WHERE grid_name = ? AND board_id = ?`, [next, new Date(now).toISOString(), JSON.stringify(result), grid, id]);
        await db.commit();
        return true;
    } catch (error) {
        await db.rollback().catch(() => db.destroy());
        throw error;
    } finally {
        db.release();
    }
}

export async function runDueReviews(pool: Pool, grid: string, now = Date.now()): Promise<number> {
    let completed = 0;
    let cursor = '';
    for (;;) {
        const [due] = await pool.execute<RowDataPacket[]>(`
            SELECT board_id FROM project_board_schedules
            WHERE grid_name = ? AND researchMode = 'saved' AND nextRun <= ? AND board_id > ? ORDER BY board_id LIMIT 100`,
            [grid, new Date(now).toISOString(), cursor]);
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

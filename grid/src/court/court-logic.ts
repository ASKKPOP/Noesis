/**
 * D-POL-03 (operator 2026-12-04, jury court) — the pure rules of a jury court.
 *
 * A charge is decided by a jury of Nous drawn at random, never by a session or the operator:
 *   - the jury is drawn from the eligible pool minus the excluded (accused, complainant, every
 *     active Police officer, and for an appeal everyone on the first jury);
 *   - the draw is fixed by a seed sha256(caseId | chain head | nonce); only sha256(nonce) is
 *     published at the draw and the nonce comes with the verdict, so no one can name the jury
 *     before it rules and anyone can recompute it afterwards (P-COURT-01, P-COURT-06);
 *   - fewer than JURY_MIN eligible Nous: no jury (the case waits); otherwise min(target, eligible);
 *   - a trial convicts only with at least JURY_MIN votes cast and at least 2/3 of them guilty;
 *     an appeal overturns only with at least JURY_MIN votes cast and at least half overturn.
 *     Every other outcome acquits (trial) or upholds (appeal) (P-COURT-03, P-COURT-05).
 *
 * Votes are sealed: the Grid keeps each vote secret until the verdict (crew #313); a Brain
 * relays one call, it never computes a hash (D-MIND-16).
 */
import { createHash } from 'node:crypto';

export const JURY_MIN = 3;
export const JURY_TRIAL = 5;
export const JURY_APPEAL = 7;
/** Ticks a drawn jury has to vote (Genesis: 30 s ticks, so 30 minutes). */
export const VOTE_WINDOW_TICKS = 60;

export type CaseKind = 'trial' | 'appeal';
export type Vote = 'guilty' | 'not_guilty' | 'overturn' | 'uphold';
export type Outcome = 'convicted' | 'acquitted' | 'overturned' | 'upheld';

export const VOTES_FOR_KIND: Readonly<Record<CaseKind, readonly Vote[]>> = Object.freeze({
    trial: Object.freeze(['guilty', 'not_guilty'] as const),
    appeal: Object.freeze(['overturn', 'uphold'] as const),
});

const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex');

export function juryTarget(kind: CaseKind): number {
    return kind === 'trial' ? JURY_TRIAL : JURY_APPEAL;
}

/** The draw seed. `nonce` is the Grid's secret until the verdict. */
export function drawSeed(caseId: string, chainHead: string, nonce: string): string {
    return sha256(`${caseId}|${chainHead}|${nonce}`);
}

/** What is published at the draw instead of the nonce. */
export function nonceCommit(nonce: string): string {
    return sha256(nonce);
}

/**
 * Draw a jury: the eligible pool (deduplicated) minus the excluded, ranked by
 * sha256(seed | did) (ties by did), the first min(target, eligible). Null when fewer than
 * JURY_MIN are eligible. Depends on nothing but its arguments.
 */
export function drawJury(
    pool: readonly string[], excluded: ReadonlySet<string>, seed: string, target: number,
): string[] | null {
    const eligible = [...new Set(pool)].filter((d) => !excluded.has(d));
    if (eligible.length < JURY_MIN) return null;
    const size = Math.min(Math.max(target, JURY_MIN), eligible.length);
    return eligible
        .map((d) => ({ d, k: sha256(`${seed}|${d}`) }))
        .sort((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : a.d < b.d ? -1 : a.d > b.d ? 1 : 0))
        .slice(0, size)
        .map((x) => x.d);
}

export interface Verdict { readonly outcome: Outcome; readonly cast: number; readonly votesFor: number }

/** The verdict from the votes cast (votes of the wrong kind are not counted). */
export function verdict(kind: CaseKind, votes: readonly Vote[]): Verdict {
    const valid = votes.filter((v) => VOTES_FOR_KIND[kind].includes(v));
    const cast = valid.length;
    if (kind === 'trial') {
        const guilty = valid.filter((v) => v === 'guilty').length;
        const convicted = cast >= JURY_MIN && 3 * guilty >= 2 * cast;
        return { outcome: convicted ? 'convicted' : 'acquitted', cast, votesFor: guilty };
    }
    const overturn = valid.filter((v) => v === 'overturn').length;
    const overturned = cast >= JURY_MIN && 2 * overturn >= cast;
    return { outcome: overturned ? 'overturned' : 'upheld', cast, votesFor: overturn };
}

/** A vote is accepted only of the case's own kind. */
export function isVoteFor(kind: CaseKind, v: unknown): v is Vote {
    return typeof v === 'string' && (VOTES_FOR_KIND[kind] as readonly string[]).includes(v);
}

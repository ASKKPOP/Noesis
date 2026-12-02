/**
 * D-MONEY-12 (operator 2026-12-01): routine build jobs pass on the crew's signed verdict; an
 * IMPORTANT job waits for a verdict signed by the inspector, the Portal administrator.
 * A job is important when any of these holds:
 *   (1) it builds or changes energy or safety parts: the power plant, radiators, battery banks,
 *       switchgear;
 *   (2) it builds or changes a government hall: the Polis hall, the Immigration Center, the
 *       Treasury, the Civic Center (an ordinary civic hall built as a job is routine);
 *   (3) its budget is above a value set by Genesis Polis law — never one the system invents, so
 *       with no such law there is no budget threshold.
 * Decided once, when the job is posted, and kept with it. Pure; P-DEBTWORK-09.
 */
export const ENERGY_SAFETY_KINDS: ReadonlySet<string> = new Set(['power_plant', 'radiator', 'battery_bank', 'switchgear']);
export const GOVERNMENT_HALL_KINDS: ReadonlySet<string> = new Set(['polis_hall', 'immigration_center', 'treasury', 'civic_center']);

export type ImportanceReason = 'energy_safety' | 'government_hall' | 'budget';
export type JobImportance =
    | { importance: 'routine'; reason: null }
    | { importance: 'important'; reason: ImportanceReason };

export function classifyJob(p: { kind: string; budgetWei: bigint; thresholdWei: bigint | null }): JobImportance {
    if (ENERGY_SAFETY_KINDS.has(p.kind)) return { importance: 'important', reason: 'energy_safety' };
    if (GOVERNMENT_HALL_KINDS.has(p.kind)) return { importance: 'important', reason: 'government_hall' };
    if (p.thresholdWei !== null && p.budgetWei > p.thresholdWei) return { importance: 'important', reason: 'budget' };
    return { importance: 'routine', reason: null };
}

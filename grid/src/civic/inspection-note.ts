/**
 * Audit 2026-12-10 C2 (P-INSPNOTE-01): what the Portal administrator must write with an inspection
 * verdict. A pass may go without a note (an empty note is signed as it is, like a crew pass); a fail
 * takes the Nous off build jobs, so it needs a note that says why. Either way a note is at most 500
 * characters. The dashboard's Pass / Fail buttons follow the same rule.
 */
export type PortalVerdict = 'pass' | 'fail';

export const INSPECTION_NOTE_MAX = 500;

export function portalVerdictNoteOk(verdict: PortalVerdict, note: unknown): note is string {
    if (typeof note !== 'string' || note.length > INSPECTION_NOTE_MAX) return false;
    return verdict === 'pass' || note.trim().length > 0;
}

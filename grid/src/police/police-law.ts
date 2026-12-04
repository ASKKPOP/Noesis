/**
 * D-POL-02 (operator 2026-12-04) — Police officers are appointed and removed by an enacted Polis
 * vote, never by a session or the operator.
 *
 * It rides the EXISTING law path (bill → co-sponsors → commit-reveal vote → enacted), the way
 * `{action:'open_deck'}` does (ring-expansion.ts). Two bill shapes:
 *
 *   {"action":"appoint_police_officer","officer":"did:civic:noesis:…"}
 *   {"action":"remove_police_officer","officer":"did:civic:noesis:…"}
 *
 * The enacted proposal's id is the law the act cites. Eligibility is checked at enactment (an
 * active, unfrozen Civic-DID of this Grid that is not a person's). Any other body is ignored.
 * Enacting the same appointment twice appoints once (PoliceStore.appointOfficer is idempotent).
 */
import { CIVIC_DID_RE } from '../util/id-patterns.js';
import { isHumanDid } from '../civic/roles.js';

export type PoliceLawAction = { action: 'appoint_police_officer' | 'remove_police_officer'; officer: string };

export type PoliceLawResult =
    | 'appointed' | 'already_officer' | 'removed' | 'not_an_officer' | 'not_eligible' | 'ignored';

/** The officer act a bill body carries, or null if it is not one. */
export function parsePoliceLaw(bodyText: string): PoliceLawAction | null {
    let parsed: unknown;
    try { parsed = JSON.parse(bodyText); } catch { return null; }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const b = parsed as Record<string, unknown>;
    if (b['action'] !== 'appoint_police_officer' && b['action'] !== 'remove_police_officer') return null;
    const officer = typeof b['officer'] === 'string' ? b['officer'].trim() : '';
    if (!CIVIC_DID_RE.test(officer)) return null;
    return { action: b['action'], officer };
}

export interface PoliceLawDeps {
    gridName: string;
    /** Is this Civic-DID an active, unfrozen citizen of this Grid? */
    isCitizen: (gridName: string, civicDid: string) => Promise<boolean>;
    appoint: (p: { gridName: string; officerDid: string; lawId: string; tick: number }) => Promise<'appointed' | 'already_officer'>;
    remove: (p: { gridName: string; officerDid: string; lawId: string; tick: number }) => Promise<boolean>;
}

/** Apply an enacted bill if it is an officer act. Never throws on a body that is not one. */
export async function onPoliceLawEnacted(bodyText: string, lawId: string, tick: number, deps: PoliceLawDeps): Promise<PoliceLawResult> {
    const act = parsePoliceLaw(bodyText);
    if (!act) return 'ignored';
    const p = { gridName: deps.gridName, officerDid: act.officer, lawId, tick };
    if (act.action === 'remove_police_officer') return (await deps.remove(p)) ? 'removed' : 'not_an_officer';
    if (isHumanDid(act.officer) || !(await deps.isCitizen(deps.gridName, act.officer))) return 'not_eligible';
    return deps.appoint(p);
}

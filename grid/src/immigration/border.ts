/**
 * D-V3-48 Area B / Task B2 — the border: `admit`.
 *
 * Decision order (plan, Task B2), first match wins:
 *   1 proof        the applicant controls the existence-DID          else bad_proof
 *   2 standing     the Portal knows it (a lookup error or throw)     else unknown_did / lookup_failed
 *   3 Genesis law  this Grid froze or exiled it                      → frozen / exiled
 *   4 citizen      it holds an in-force Civic-DID here               → citizen (no pass)
 *   5 private      a private Grid admits only its citizens           → not_permitted
 *   6 foreign      a citizen of other Grids: each such Grid is asked through the Portal (C1).
 *                  in force there → confirmed; NOT in force there (frozen, revoked: `not_citizen`)
 *                  → that citizenship is ignored and recorded (lead ruling 2026-11-29: only this
 *                  Grid's own freeze or exile refuses; no Polis bars anyone from every Grid);
 *                  unreachable or a mismatched answer → foreign_unconfirmed
 *   7 visit        a visitor pass is issued
 * Another Grid's exile never stops anyone (step 7 records it in immigration.pass_issued).
 *
 * `admit` never creates a Civic-DID (P-IMM-05): its only write is a visitor pass and audit
 * entries. Every lookup error refuses (fail-closed). `decideAdmission` is the same order as a pure
 * function over the lookups' answers; the Lean model (Verification/Immigration.lean) follows it
 * branch for branch, and the property tests check `admit` against it.
 */
import { createHash } from 'node:crypto';
import type { PassportKind, PassportStanding } from '../portal-identity/types.js';
import type { BorderDeps, ForeignResult } from './border-deps.js';
import { appendImmigrationPassIssued } from '../audit/append-immigration-pass-issued.js';
import { appendImmigrationPassRefused } from '../audit/append-immigration-pass-refused.js';
import { appendImmigrationForeignConfirmed } from '../audit/append-immigration-foreign-confirmed.js';
import { appendImmigrationForeignRefused } from '../audit/append-immigration-foreign-refused.js';
import { GRID_SLUG_RE, type RefusalAuditReason } from '../audit/immigration-audit-shared.js';

export type RefusalReason =
    | 'unknown_did' | 'frozen' | 'exiled' | 'foreign_unconfirmed' | 'not_permitted' | 'lookup_failed' | 'bad_proof';

export type AdmitResult =
    | { status: 'citizen' }
    | { status: 'visitor'; token: string; expiresAt: number }
    | { status: 'refused'; reason: RefusalReason };

export type AdmitProof =
    | { kind: 'brain_sig'; nonce: string; sig: string }
    | { kind: 'portal_session'; did: string };

export interface AdmitInput {
    existenceDid: string;
    proof: AdmitProof;
}

// ── The pure decision ────────────────────────────────────────────────────────

/** One issuing Grid's answer, as the border reads it. */
export type ForeignAnswer = 'confirmed' | 'not_in_force' | 'unconfirmed';

/** C1's result for one claimed citizenship: in force (same Grid and kind), not in force there, or
 *  not knowable (unreachable, a mismatched or malformed answer — fail-closed). */
export function classifyForeign(r: ForeignResult | null, issuer: string, kind: PassportKind): ForeignAnswer {
    if (!r || typeof r !== 'object') return 'unconfirmed';
    if (r.ok === true) return lc(String(r.grid)) === issuer && r.kind === kind ? 'confirmed' : 'unconfirmed';
    return r.reason === 'not_citizen' ? 'not_in_force' : 'unconfirmed';
}

/** The foreign step over every answer. One unknowable answer refuses; a citizenship not in force at
 *  its home Grid never does. */
export function foreignStep(answers: readonly ForeignAnswer[]): ForeignStep {
    if (answers.length === 0) return 'none';
    return answers.some((a) => a === 'unconfirmed') ? 'unconfirmed' : 'confirmed';
}

/** The foreign step's answer: no other citizenship, all confirmed or not in force, or not. */
export type ForeignStep = 'none' | 'confirmed' | 'unconfirmed';

/** The lookups' answers, in the order they are made. `standing: null` = the lookup failed. */
export interface AdmissionFacts {
    readonly gridName: string;
    readonly proofOk: boolean;
    readonly standing: PassportStanding | null;
    readonly isPrivate: boolean;
    /** Only consulted when the decision reaches the foreign step. */
    readonly foreign: ForeignStep;
}

export type Decision =
    | { status: 'citizen' }
    | { status: 'visit' }
    | { status: 'refused'; reason: RefusalReason };

const lc = (s: string) => s.toLowerCase();

/** Other Grids where the holder is an in-force citizen (step 6 asks each of them). */
export function foreignGrids(standing: PassportStanding, gridName: string): string[] {
    const here = lc(gridName);
    return [...new Set(standing.citizenOf.map(lc))].filter((g) => g !== here).sort();
}

export function decideAdmission(f: AdmissionFacts): Decision {
    const here = lc(f.gridName);
    if (!f.proofOk) return { status: 'refused', reason: 'bad_proof' };
    if (f.standing === null) return { status: 'refused', reason: 'lookup_failed' };
    const s = f.standing;
    if (!s.exists || s.kind === null) return { status: 'refused', reason: 'unknown_did' };
    if (s.frozenIn.some((g) => lc(g) === here)) return { status: 'refused', reason: 'frozen' };
    if (s.exiledFrom.some((e) => lc(e.grid) === here)) return { status: 'refused', reason: 'exiled' };
    if (s.citizenOf.some((g) => lc(g) === here)) return { status: 'citizen' };
    if (f.isPrivate) return { status: 'refused', reason: 'not_permitted' };
    if (foreignGrids(s, f.gridName).length > 0 && f.foreign !== 'confirmed') {
        return { status: 'refused', reason: 'foreign_unconfirmed' };
    }
    return { status: 'visit' };
}

/** The public chain's word for a refusal: a Genesis freeze or exile is only `sanctioned`. */
export function auditReason(r: RefusalReason): RefusalAuditReason {
    return r === 'frozen' || r === 'exiled' ? 'sanctioned' : r;
}

// ── admit ────────────────────────────────────────────────────────────────────

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

async function proofHolds(input: AdmitInput, deps: BorderDeps): Promise<boolean> {
    const p = input.proof;
    if (!p || typeof p !== 'object') return false;
    if (p.kind === 'portal_session') {
        // The route builds this proof from the verified session, never from the request body.
        return typeof p.did === 'string' && p.did === input.existenceDid;
    }
    if (p.kind === 'brain_sig') {
        if (typeof p.nonce !== 'string' || typeof p.sig !== 'string') return false;
        // The nonce is consumed first, so a replayed signed challenge fails whatever the signature.
        if (!(await deps.consumeNonce(input.existenceDid, p.nonce))) return false;
        return deps.verifyBrainSig(input.existenceDid, p.nonce, p.sig);
    }
    return false;
}

/** Steps 2–7 for a DID whose control is already proven (`admit` after its proof step, and the
 *  Brain-token registration, R-B1, whose signed body is the proof). */
export async function admitVerified(existenceDid: string, deps: BorderDeps): Promise<AdmitResult> {
    return decideAndAct(existenceDid, true, deps);
}

export async function admit(input: AdmitInput, deps: BorderDeps): Promise<AdmitResult> {
    let proofOk = false;
    try {
        proofOk = typeof input?.existenceDid === 'string' && (await proofHolds(input, deps));
    } catch {
        proofOk = false;
    }
    return decideAndAct(typeof input?.existenceDid === 'string' ? input.existenceDid : '', proofOk, deps);
}

async function decideAndAct(existenceDid: string, proofOk: boolean, deps: BorderDeps): Promise<AdmitResult> {
    const grid = lc(deps.gridName);
    const didHash = sha256(existenceDid);
    const tick = (): number => { const t = deps.tick(); return Number.isInteger(t) && t >= 0 ? t : 0; };
    const refuse = (reason: RefusalReason): AdmitResult => {
        appendImmigrationPassRefused(deps.audit, { did_hash: didHash, grid, reason: auditReason(reason), tick: tick() });
        return { status: 'refused', reason };
    };
    if (!GRID_SLUG_RE.test(grid)) return { status: 'refused', reason: 'lookup_failed' };

    let standing: PassportStanding | null = null;
    let isPrivate = false;
    if (proofOk) {
        try {
            standing = await deps.standing(existenceDid);
            isPrivate = (await deps.isPrivate()) === true;
        } catch {
            standing = null;
        }
        // A standing that names a Grid we cannot write down safely is not trusted.
        if (standing && ![...standing.citizenOf, ...standing.frozenIn, ...standing.exiledFrom.map((e) => e.grid)]
            .every((g) => typeof g === 'string' && GRID_SLUG_RE.test(lc(g)))) {
            standing = null;
        }
    }

    // Steps 1–5 need no foreign answer; ask the decision first with foreign 'none'.
    const pre = decideAdmission({ gridName: grid, proofOk, standing, isPrivate, foreign: 'none' });
    if (pre.status === 'refused' && pre.reason !== 'foreign_unconfirmed') return refuse(pre.reason);
    if (pre.status === 'citizen') return { status: 'citizen' };

    const s = standing as PassportStanding; // non-null: decideAdmission refused on null
    const kind = s.kind as PassportKind;
    const others = foreignGrids(s, grid);
    const answers: ForeignAnswer[] = [];
    const notInForce: string[] = [];
    for (const issuer of others) {
        let r: ForeignResult | null;
        try {
            r = await deps.foreign.confirm(existenceDid, issuer, kind);
        } catch {
            r = { ok: false, reason: 'issuer_unreachable' };
        }
        const a = classifyForeign(r, issuer, kind);
        answers.push(a);
        if (a === 'confirmed') {
            appendImmigrationForeignConfirmed(deps.audit, { did_hash: didHash, grid, issuer_grid: issuer, kind, tick: tick() });
        } else if (a === 'not_in_force') {
            notInForce.push(issuer); // ignored; recorded on pass_issued
        } else {
            const reason = r && r.ok === false && (r.reason === 'issuer_unreachable' || r.reason === 'mismatch') ? r.reason : 'mismatch';
            appendImmigrationForeignRefused(deps.audit, { did_hash: didHash, grid, issuer_grid: issuer, reason, tick: tick() });
            break;
        }
    }
    const foreign = foreignStep(answers);

    const decision = decideAdmission({ gridName: grid, proofOk, standing: s, isPrivate, foreign });
    if (decision.status === 'refused') return refuse(decision.reason);
    if (decision.status === 'citizen') return { status: 'citizen' };

    let issued: { token: string; pid: string; expiresAt: number };
    try {
        issued = await deps.issuePass(existenceDid, grid);
    } catch {
        return refuse('lookup_failed');
    }
    const exiles = [...new Set(s.exiledFrom.map((e) => lc(e.grid)))].filter((g) => g !== grid).sort();
    appendImmigrationPassIssued(deps.audit, {
        did_hash: didHash, expires_at: issued.expiresAt, foreign_exile_grid: exiles.join(','),
        grid, home_citizenship_not_in_force: notInForce.sort().join(','), kind, pass_id: issued.pid, tick: tick(),
    });
    return { status: 'visitor', token: issued.token, expiresAt: issued.expiresAt };
}

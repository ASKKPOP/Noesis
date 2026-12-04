/**
 * D-POL-03 (operator 2026-12-04, jury court) — sole producer for court.jury_drawn and court.verdict.
 *
 *   court.jury_drawn {case_id, jury_size, kind, nonce_commit, tick}
 *     The jury is drawn. No juror is named: only how many, and sha256(nonce) (P-COURT-06).
 *   court.verdict    {case_id, cast, draw_nonce, jury_size, kind, outcome, tick, votes_for}
 *     The jury has ruled. draw_nonce lets anyone recompute the draw and check it against the
 *     nonce_commit of the draw (P-COURT-01). Jurors and their votes are read from the court
 *     route after the verdict; raw DIDs never go on the chain.
 * actorDid = case_id. Closed tuples (alphabetical).
 */
import type { AuditChain } from './chain.js';
import type { AuditEntry } from './types.js';
import { payloadPrivacyCheck } from './broadcast-allowlist.js';
import { HEX64_RE } from '../util/id-patterns.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KINDS = ['trial', 'appeal'];
const OUTCOMES = ['convicted', 'acquitted', 'overturned', 'upheld'];

export interface CourtJuryDrawnPayload {
    readonly case_id: string; readonly jury_size: number; readonly kind: string; readonly nonce_commit: string; readonly tick: number;
}
export interface CourtVerdictPayload {
    readonly case_id: string; readonly cast: number; readonly draw_nonce: string; readonly jury_size: number;
    readonly kind: string; readonly outcome: string; readonly tick: number; readonly votes_for: number;
}
export const COURT_JURY_DRAWN_KEYS = ['case_id', 'jury_size', 'kind', 'nonce_commit', 'tick'] as const;
export const COURT_VERDICT_KEYS = ['case_id', 'cast', 'draw_nonce', 'jury_size', 'kind', 'outcome', 'tick', 'votes_for'] as const;

const nat = (n: unknown): boolean => Number.isInteger(n) && (n as number) >= 0;

function closed(fn: string, payload: object, keys: readonly string[]): void {
    const actual = Object.keys(payload).sort();
    if (actual.length !== keys.length || !actual.every((k, i) => k === keys[i])) {
        throw new TypeError(`${fn}: closed-tuple violation — expected ${JSON.stringify(keys)}, got ${JSON.stringify(actual)}`);
    }
}

function emit(audit: AuditChain, fn: string, event: string, caseId: string, clean: Record<string, unknown>): AuditEntry {
    const privacy = payloadPrivacyCheck(clean);
    if (!privacy.ok) throw new TypeError(`${fn}: privacy violation — path=${privacy.offendingPath}, keyword=${privacy.offendingKeyword}`);
    return audit.append(event, caseId, clean);
}

export function appendCourtJuryDrawn(audit: AuditChain, p: CourtJuryDrawnPayload): AuditEntry {
    const fn = 'appendCourtJuryDrawn';
    if (p === null || typeof p !== 'object') throw new TypeError(`${fn}: payload must be a plain object`);
    if (typeof p.case_id !== 'string' || !UUID_RE.test(p.case_id)) throw new TypeError(`${fn}: case_id must be a UUID`);
    if (!nat(p.jury_size) || p.jury_size < 1) throw new TypeError(`${fn}: jury_size must be a positive integer`);
    if (!KINDS.includes(p.kind)) throw new TypeError(`${fn}: kind invalid`);
    if (typeof p.nonce_commit !== 'string' || !HEX64_RE.test(p.nonce_commit)) throw new TypeError(`${fn}: nonce_commit must match HEX64`);
    if (!nat(p.tick)) throw new TypeError(`${fn}: tick must be a non-negative integer`);
    closed(fn, p, COURT_JURY_DRAWN_KEYS);
    return emit(audit, fn, 'court.jury_drawn', p.case_id, {
        case_id: p.case_id, jury_size: p.jury_size, kind: p.kind, nonce_commit: p.nonce_commit, tick: p.tick,
    });
}

export function appendCourtVerdict(audit: AuditChain, p: CourtVerdictPayload): AuditEntry {
    const fn = 'appendCourtVerdict';
    if (p === null || typeof p !== 'object') throw new TypeError(`${fn}: payload must be a plain object`);
    if (typeof p.case_id !== 'string' || !UUID_RE.test(p.case_id)) throw new TypeError(`${fn}: case_id must be a UUID`);
    if (!nat(p.cast) || !nat(p.votes_for) || !nat(p.jury_size) || p.votes_for > p.cast || p.cast > p.jury_size) {
        throw new TypeError(`${fn}: counts must satisfy 0 <= votes_for <= cast <= jury_size`);
    }
    if (typeof p.draw_nonce !== 'string' || !HEX64_RE.test(p.draw_nonce)) throw new TypeError(`${fn}: draw_nonce must match HEX64`);
    if (!KINDS.includes(p.kind)) throw new TypeError(`${fn}: kind invalid`);
    if (!OUTCOMES.includes(p.outcome)) throw new TypeError(`${fn}: outcome invalid`);
    if (!nat(p.tick)) throw new TypeError(`${fn}: tick must be a non-negative integer`);
    closed(fn, p, COURT_VERDICT_KEYS);
    return emit(audit, fn, 'court.verdict', p.case_id, {
        case_id: p.case_id, cast: p.cast, draw_nonce: p.draw_nonce, jury_size: p.jury_size,
        kind: p.kind, outcome: p.outcome, tick: p.tick, votes_for: p.votes_for,
    });
}

/**
 * Audit 2026-12-10 C5 (P-BRAINKEYUI-01): decide automatically which Brain-key allowance route
 * applies for a Nous from `GET /api/v1/grid-manager/brain-keys`, so the operator has one Brain-key
 * panel instead of two near-identical forms.
 */
import type { BrainKeyTokenItem, BrainKeysResponse, FirstKeyAllowanceItem } from './grid-oversight';

export const BRAIN_KEY_NOTE_MAX = 500;

export type BrainKeyCase =
    | {
          readonly action: 'first_key';
          readonly pendingFirstKey: boolean;
          readonly pqPinned: boolean;
      }
    | {
          readonly action: 'pq_rebind';
          readonly issuedAtMs: number | null;
          readonly hasKemKey: boolean;
          readonly rebindWaiting: boolean;
      }
    | {
          readonly action: 'self_binds_pq';
          readonly issuedAtMs: number | null;
      }
    | {
          readonly action: 'revoked';
          readonly revokedAtTick: number | null;
      };

export function findTokenForDid(did: string, data: BrainKeysResponse | null | undefined): BrainKeyTokenItem | undefined {
    const items = data?.tokens.available === false ? [] : data?.tokens.items ?? [];
    return items.find((t) => t.brain_did === did);
}

export function findAllowanceForDid(did: string, data: BrainKeysResponse | null | undefined): FirstKeyAllowanceItem | undefined {
    const items = data?.first_key_allowances.available === false ? [] : data?.first_key_allowances.items ?? [];
    return items.find((a) => a.brain_did === did);
}

/**
 * Pure classification of a Nous's Brain-key state:
 * - No registered token → `first_key` (`POST /api/v1/portal-manager/brain-tokens/allow-first-key`).
 * - Revoked token → `revoked` (cannot allow a key on a revoked token).
 * - Registered token without ML-DSA key → `self_binds_pq` (Brain binds its post-quantum key on start; nothing to allow).
 * - Registered token with ML-DSA key → `pq_rebind` (`POST /api/v1/portal-manager/brain-tokens/allow-pq-rebind`).
 */
export function classifyBrainKey(did: string, data: BrainKeysResponse | null | undefined): BrainKeyCase {
    const target = did.trim();
    const token = findTokenForDid(target, data);
    const allowance = findAllowanceForDid(target, data);
    if (!token) {
        return {
            action: 'first_key',
            pendingFirstKey: allowance !== undefined,
            pqPinned: allowance?.pq_pinned ?? false,
        };
    }
    if (token.revoked) {
        return { action: 'revoked', revokedAtTick: token.revoked_at_tick };
    }
    if (!token.has_pq_key) {
        return { action: 'self_binds_pq', issuedAtMs: token.issued_at_ms };
    }
    return {
        action: 'pq_rebind',
        issuedAtMs: token.issued_at_ms,
        hasKemKey: token.has_kem_key,
        rebindWaiting: token.pq_rebind_allowed,
    };
}

export function canSubmitBrainKey(action: BrainKeyCase['action'], did: string, code: string, note: string): boolean {
    if (action !== 'first_key' && action !== 'pq_rebind') return false;
    if (did.trim().length === 0 || code.trim().length === 0) return false;
    const trimmedNote = note.trim();
    return trimmedNote.length > 0 && note.length <= BRAIN_KEY_NOTE_MAX;
}

/**
 * D-SEC-13 — the Portal administrator lets a Nous whose Civic-DID names no Brain key take its first
 * Brain, by allowing the key in the Brain's key code (which its owner sends). Only that key can then
 * register; a key code with a post-quantum part also fixes the one ML-DSA key that may bind. Auth is
 * the Portal session cookie (tier-5 operator).
 *   POST {GRID}/api/v1/portal-manager/brain-tokens/allow-first-key   {brain_did, key_code, note}
 */
import type { ApiResult } from './brain-pq-rebind';

const GRID_ORIGIN = (): string => process.env.NEXT_PUBLIC_GRID_ORIGIN ?? '';

export interface FirstKeyAllowed {
    ok: true;
    brain_did: string;
    key_kid: string;
    /** The ML-DSA key the Brain must bind next; null for a key code without one. */
    pq_kid: string | null;
}

export async function allowFirstKey(brainDid: string, keyCode: string, note: string): Promise<ApiResult<FirstKeyAllowed>> {
    let resp: Response;
    try {
        resp = await fetch(`${GRID_ORIGIN()}/api/v1/portal-manager/brain-tokens/allow-first-key`, {
            method: 'POST',
            credentials: 'include',
            headers: { accept: 'application/json', 'content-type': 'application/json' },
            body: JSON.stringify({ brain_did: brainDid, key_code: keyCode, note }),
        });
    } catch {
        return { ok: false, code: 'network' };
    }
    let body: unknown = null;
    try { body = await resp.json(); } catch { /* no body */ }
    if (!resp.ok) return { ok: false, code: String((body as { error?: string } | null)?.error ?? `http_${resp.status}`), status: resp.status };
    return { ok: true, data: body as FirstKeyAllowed };
}

/** Plain words for the Grid's refusal codes. */
export function firstKeyRefusalText(code: string): string {
    switch (code) {
        case 'not_operator': case 'operator_scope_required': return 'Only a Portal administrator (tier-5 operator) can let a first Brain in.';
        case 'portal_session_required': return 'Sign in to the Portal first.';
        case 'portal_manager_disabled': return 'The Portal Manager is switched off on this Grid.';
        case 'brain_token_store_unavailable': return 'This Grid keeps no Brain records (no database).';
        case 'invalid_brain_did': return 'The Nous ID is not a Brain DID (did:noesis:nous:…).';
        case 'invalid_note': return 'Write a note: who asked, and how you know the key code is theirs.';
        case 'invalid_key_code': return 'Paste the whole key code from the Nous app: one part, or two parts joined by a dot.';
        case 'brain_key_derivable': return 'Anyone can work out this key from the Nous ID, so it can never be a Brain key.';
        case 'civic_did_not_active': return 'This Nous is not an active citizen of this Grid.';
        case 'brain_key_enrolled': return 'This Nous became a citizen with its Brain key already named; only that Brain can register, nothing to allow.';
        case 'brain_already_registered': return 'This Nous already has a Brain here. If it lost its post-quantum key, use “Let a Brain back in”.';
        case 'network': return 'The Grid could not be reached.';
        default: return `The Grid refused: ${code.replace(/_/g, ' ')}.`;
    }
}

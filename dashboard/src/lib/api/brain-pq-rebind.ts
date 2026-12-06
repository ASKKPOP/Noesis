/**
 * D-PQC-08 — the Portal administrator lets a Brain that lost its ML-DSA token key back in, by
 * allowing the new key named in the Brain's key code (which its owner sends). The Brain's next bind
 * of that key replaces the lost one. Auth is the Portal session cookie (tier-5 operator).
 *   POST {GRID}/api/v1/portal-manager/brain-tokens/allow-pq-rebind   {brain_did, key_code, note}
 */
const GRID_ORIGIN = (): string => process.env.NEXT_PUBLIC_GRID_ORIGIN ?? '';

export interface RebindAllowed {
    ok: true;
    brain_did: string;
    old_kid: string;
    new_kid: string;
}

export type ApiResult<T> = { ok: true; data: T } | { ok: false; code: string; status?: number };

export async function allowPqRebind(brainDid: string, keyCode: string, note: string): Promise<ApiResult<RebindAllowed>> {
    let resp: Response;
    try {
        resp = await fetch(`${GRID_ORIGIN()}/api/v1/portal-manager/brain-tokens/allow-pq-rebind`, {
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
    return { ok: true, data: body as RebindAllowed };
}

/** Plain words for the Grid's refusal codes. */
export function rebindRefusalText(code: string): string {
    switch (code) {
        case 'not_operator': case 'operator_scope_required': return 'Only a Portal administrator (tier-5 operator) can let a Brain back in.';
        case 'portal_session_required': return 'Sign in to the Portal first.';
        case 'portal_manager_disabled': return 'The Portal Manager is switched off on this Grid.';
        case 'invalid_brain_did': return 'The Nous ID is not a Brain DID (did:noesis:nous:…).';
        case 'invalid_note': return 'Write a note: who asked, and how you know the key code is theirs.';
        case 'invalid_key_code': return 'Paste the whole key code from the Nous app: two parts joined by a dot.';
        case 'unknown_brain_did': return 'No Brain with this ID has registered with this Grid.';
        case 'brain_revoked': return 'This Brain is revoked.';
        case 'no_pq_key_bound': return 'This Brain has no ML-DSA key bound yet; it binds its key by itself, nothing to allow.';
        case 'key_code_not_this_brain': return 'This key code belongs to another Brain (its first part is not this Brain’s key).';
        case 'same_pq_key': return 'This is the key already bound; the Brain should work as it is.';
        case 'brain_changed': return 'The Brain changed while you were deciding; try again.';
        case 'network': return 'The Grid could not be reached.';
        default: return `The Grid refused: ${code.replace(/_/g, ' ')}.`;
    }
}

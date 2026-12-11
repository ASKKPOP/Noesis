/**
 * Audit 2026-12-10 C8 (P-IMMINLINE-01): let a person show their DID directly on a gated page
 * (`InsideGridNotice`), with the 3D Immigration Center map (`/map`) optional.
 *
 * Uses the same border verdict parser (`admitState`, `border-state.ts`) as the 3D map panel:
 * - Admitted only when the Grid answers HTTP 200 with `{ status: 'citizen' }` or
 *   `{ status: 'visitor', expires_at > now }` (fail-closed on any other status, body, or expired pass).
 * - HTTP 401 `{ error: 'portal_session_required' }` asks the person to sign in at the Portal first.
 * - Sanction refusals (`frozen`, `exiled`) render the identical plain-word line without naming which
 *   sanction applies.
 */
import { admitState, type RefusalReason } from '@/components/worldmap/border-state';

export const PORTAL_SIGNIN_HREF = '/portal/auth/login';

const REFUSAL_MESSAGE: Record<RefusalReason, string> = {
    unknown_did: 'The Portal does not know this DID.',
    frozen: 'This DID cannot enter Genesis at this time.',
    exiled: 'This DID cannot enter Genesis at this time.',
    foreign_unconfirmed: 'The Grid that holds your citizenship has not confirmed it yet.',
    not_permitted: 'Genesis is private: only its citizens may go inside.',
    lookup_failed: 'The Portal could not be asked just now. Try again shortly.',
    bad_proof: 'Your sign-in could not be checked. Sign in again and retry.',
};

export type InlineAdmitDecision =
    | { readonly outcome: 'admitted'; readonly standing: 'citizen' | 'visitor' }
    | { readonly outcome: 'signin'; readonly message: string; readonly signInHref: typeof PORTAL_SIGNIN_HREF }
    | { readonly outcome: 'refused'; readonly reason: RefusalReason; readonly message: string }
    | { readonly outcome: 'error'; readonly message: string };

export function refusalMessageFor(reason: RefusalReason): string {
    return REFUSAL_MESSAGE[reason];
}

export function decideInlineAdmit(status: number, body: unknown, now: number): InlineAdmitDecision {
    const s = admitState(status, body, now);
    switch (s.at) {
        case 'citizen':
            return { outcome: 'admitted', standing: 'citizen' };
        case 'visitor':
            return { outcome: 'admitted', standing: 'visitor' };
        case 'signin':
            return {
                outcome: 'signin',
                message: 'Sign in at the Portal first, then show your DID.',
                signInHref: PORTAL_SIGNIN_HREF,
            };
        case 'refused':
            return { outcome: 'refused', reason: s.reason, message: REFUSAL_MESSAGE[s.reason] };
        default:
            return {
                outcome: 'error',
                message: 'The border could not be reached, so nothing inside is open. Try again.',
            };
    }
}

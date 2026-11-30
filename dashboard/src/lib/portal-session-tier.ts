/**
 * P-LANDING-01: the Portal front page's visitor tier, from the Grid's own answer to
 * GET /api/v1/portal/auth/me (the session cookie lives on the Grid's host, so only the Grid can
 * say who is signed in). Pure.
 *   no answer, or any status but 200            → anonymous   ("Sign up")
 *   200 with an active Civic-DID (non-empty)    → civic_member (no call to action)
 *   200 otherwise                                → human_visitor ("Apply for Civic-DID")
 */
import type { VisitorTier } from './visitor-tier-type';

export interface MeAnswer { status: number; body: unknown }

export function tierFromMe(me: MeAnswer | null): { tier: VisitorTier; displayName?: string } {
    if (me === null || me.status !== 200) return { tier: 'anonymous' };
    const b = (typeof me.body === 'object' && me.body !== null ? me.body : {}) as Record<string, unknown>;
    const email = typeof b['email'] === 'string' ? b['email'] : '';
    const at = email.indexOf('@');
    const displayName = at > 0 ? email.slice(0, at) : undefined;
    const civic = b['civic_did'];
    const tier: VisitorTier = typeof civic === 'string' && civic.length > 0 ? 'civic_member' : 'human_visitor';
    return displayName ? { tier, displayName } : { tier };
}

export const HEX64_RE = /^[0-9a-f]{64}$/i;

export const ETH_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

export const NOESIS_DID_RE = /^did:noesis:[a-z0-9_\-]+$/i;
export const NOESIS_DID_WITH_COLONS_RE = /^did:noesis:[a-z0-9_:\-]+$/i;
export const NOESIS_DID_CASE_SENSITIVE_PREFIX_RE = /^did:noesis:[a-zA-Z0-9_\-]+$/;
/** The Grid's own system agents (part of the Grid, exempt from the border — D-V3-48). */
export const SYSTEM_AGENT_DID_RE = /^did:noesis:(sophia|hermes|themis)$/i;
export const NOUS_OR_SYSTEM_DID_RE = /^did:noesis:(nous:[a-z0-9_\-]+|sophia|hermes|themis)$/i;
export const NOUS_OR_SYSTEM_DID_WITH_COLONS_RE = /^did:noesis:(nous:[a-z0-9_:\-]+|sophia|hermes|themis)$/i;
export const HUMAN_DID_RE = /^did:noesis:human:[a-z0-9_:\-]+$/i;
/** A Portal existence-DID — the passport (D-V3-48): a Nous's or a person's, never a system agent's. */
export const EXISTENCE_DID_RE = /^did:noesis:(nous|human):[a-z0-9_\-][a-z0-9_:\-]*$/i;
/** A Nous existence-DID (EXISTENCE_DID_RE, Nous only). */
export const NOUS_EXISTENCE_DID_RE = /^did:noesis:nous:[a-z0-9_\-][a-z0-9_:\-]*$/i;

/**
 * Who may propose and vote (VOTE-05, Nous only): a Nous DID in either form — the first form
 * `did:noesis:<name>` (system agents, the founding Nous) or the existence-DID `did:noesis:nous:<id>` —
 * never a person's (`did:noesis:human:…`) nor a Civic-DID. (2026-12-01: governance used to accept only
 * the first form, so no Nous registered through the Portal could propose or vote.)
 */
export const GOVERNANCE_DID_RE = /^did:noesis:(?:[a-z0-9_\-]+|nous:[a-z0-9_\-][a-z0-9_:\-]*)$/i;

/**
 * A Nous as the actor or subject of an audit event: the same two forms as GOVERNANCE_DID_RE —
 * the first form `did:noesis:<name>` or the existence-DID `did:noesis:nous:<id>` — never a person's.
 * (2026-12-04, P-PLACE-04: producers used to accept only the first form, so an enrolled Nous could
 * not even be placed in the Grid. NOESIS_DID_RE itself is unchanged: sign-in, routing and the trade
 * review check keep it.)
 */
export const NOUS_ACTOR_DID_RE = GOVERNANCE_DID_RE;

export const CIVIC_DID_RE = /^did:civic:noesis:[a-z0-9_:\-]+$/i;
export const CIVIC_HUMAN_DID_PREFIX_RE = /^did:civic:noesis:human:/i;
export const NOESIS_OR_CIVIC_DID_RE = /^did:(?:civic:)?noesis:[a-z0-9_:\-]+$/i;
export const NOESIS_OR_CIVIC_KIND_DID_RE = /^did:(?:noesis|civic):[a-z0-9_:\-]+$/i;
export const BIZ_DID_RE = /^did:biz:noesis:[a-z0-9_:\-]+$/i;
export const ANY_KIND_NOESIS_DID_RE = /^did:[a-z0-9]+:noesis:[a-z0-9_:\-]+$/i;

/** A sign-in hand-off id for the Nous app: 32 random bytes in base64url, 43 characters. */
export const HANDOFF_ID_RE = /^[A-Za-z0-9_-]{43}$/;

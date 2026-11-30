/**
 * D-V3-48 Area B — what the border (Genesis Immigration Center) depends on. The foreign-passport
 * confirmer is Area C's (grid/src/immigration/foreign.ts).
 */
import type { PassportStanding } from '../portal-identity/types.js';
import type { ForeignConfirmer } from './foreign.js';

export type { ForeignConfirmer, ForeignResult } from './foreign.js';
export type { PassportKind } from '../portal-identity/types.js';

/** What `admit` needs. Every lookup may throw; `admit` refuses on any throw (fail-closed). */
export interface BorderDeps {
    /** This Grid's name (lower-cased for every comparison). */
    readonly gridName: string;
    /** True when this Grid is private (D-V3-41): its border admits only its own citizens. */
    isPrivate(): boolean | Promise<boolean>;
    /** Area A — the Portal identity service. */
    standing(existenceDid: string): Promise<PassportStanding>;
    /** Area C — confirms a foreign citizenship with the Grid that holds it, through the Portal. */
    readonly foreign: ForeignConfirmer;
    /** R-B4 — consumes a single-use challenge nonce issued for this DID; true only the first time. */
    consumeNonce(existenceDid: string, nonce: string): boolean | Promise<boolean>;
    /** True when `sig` is the DID's registered Brain key's signature over the challenge message. */
    verifyBrainSig(existenceDid: string, nonce: string, sig: string): Promise<boolean>;
    /** R-B2 — issues a visitor pass bound to (DID, this Grid). */
    issuePass(existenceDid: string, grid: string): Promise<{ token: string; pid: string; expiresAt: number }>;
    /** The audit chain, written through the five immigration.* producers. */
    readonly audit: import('../audit/chain.js').AuditChain;
    /** The Grid tick, for audit payloads. */
    tick(): number;
}

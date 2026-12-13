/**
 * D-V3-48 Area B — the border assembled for one Grid: passes, challenges, the decision's deps,
 * and the gate mode (Ruling R-B3).
 *
 * Built once per server. With a database pool, passes live in immigration_passes; without one
 * (tests, a bare dev Grid) they are in memory. A pass is an opaque id (D-PQC-05): no key.
 *
 * The foreign confirmer is Area C's: `services.foreignConfirmer` when wired, else
 * NO_OTHER_GRID_CONFIRMER (prod today: every foreign citizenship refused `issuer_unreachable`).
 */
import { createHash } from 'node:crypto';
import type { Pool } from 'mysql2/promise';
import { appendImmigrationPassRevoked } from '../audit/append-immigration-pass-revoked.js';
import type { AuditChain } from '../audit/chain.js';
import type { BrainTokenStore } from '../db/stores/brain-token-store.js';
import type { PortalIdentityService } from '../portal-identity/types.js';
import { createPortalIdentityService } from '../portal-identity/standing.js';
import type { BorderDeps } from './border-deps.js';
import { NO_OTHER_GRID_CONFIRMER, type ForeignConfirmer } from './foreign.js';
import { verifyDetached } from '../crypto/suite.js';
import { ChallengeStore, ReplayGuard, challengeMessage, verifyEd25519 } from './challenge.js';
import { InMemoryPassStore, MySqlPassStore, type PassStore } from './pass-store.js';
import { createPassService, type PassService } from './pass.js';

export type ImmigrationMode = 'report' | 'enforce';

/** R-B3: `enforce` only when the environment says exactly that; anything else is `report`. */
export function immigrationModeFrom(value: string | undefined): ImmigrationMode {
    return value === 'enforce' ? 'enforce' : 'report';
}

/** What tryDid and the inside gate need to recognise a visitor. */
export interface PassVerifier {
    verifyPass(token: string): Promise<{ did: string; pid: string; basis: import('./pass-store.js').PassBasis } | null>;
    hasLivePass(did: string): Promise<boolean>;
    /** This Grid froze or exiled the DID since its pass was issued. Throws on lookup error. */
    isBarred(did: string): Promise<boolean>;
    /** The DID is a citizen in force here now (for a citizen pass). Throws on lookup error. */
    isCitizen(did: string): Promise<boolean>;
}

export interface Immigration {
    readonly mode: ImmigrationMode;
    readonly gridName: string;
    readonly passes: PassService;
    readonly verifier: PassVerifier;
    readonly challenges: ChallengeStore;
    /** Signed Brain-token registration bodies already used for a pass (R-B1, accepted once). */
    readonly registrations: ReplayGuard;
    /** The border's clock (ms). */
    now(): number;
    readonly standing: PortalIdentityService;
    /** The standing for per-request checks (the inside gate, a pass's still-admissible check):
     *  answers are kept GATE_STANDING_TTL_MS, so a sanction reaches the gate within that time.
     *  The border's own decision (`admit`) always asks fresh. Errors are never kept. */
    readonly gateStanding: PortalIdentityService;
    /** Deps for `admit`, given how to tell whether the Grid is private. */
    borderDeps(isPrivate: () => boolean): BorderDeps;
}

export interface ImmigrationOptions {
    readonly gridName: string;
    readonly audit: AuditChain;
    readonly tick: () => number;
    readonly now?: () => number;
    readonly pool?: Pool;
    readonly brainTokenStore?: BrainTokenStore;
    readonly standing?: PortalIdentityService;
    readonly foreign?: ForeignConfirmer;
    readonly passStore?: PassStore;
    readonly mode?: ImmigrationMode;
    readonly ttlMs?: number;
    /** A Portal standing lookup that takes longer than this is a failed lookup (refused). */
    readonly lookupTimeoutMs?: number;
}

export const LOOKUP_TIMEOUT_MS = 3_000;

/** The standing lookup with a deadline: no answer in time = a thrown error (fail-closed). */
export function timedStanding(inner: PortalIdentityService, ms: number): PortalIdentityService {
    return {
        standing(did) {
            return new Promise((resolve, reject) => {
                const timer = setTimeout(() => reject(new Error('portal_identity_timeout')), ms);
                inner.standing(did).then(
                    (v) => { clearTimeout(timer); resolve(v); },
                    (e: unknown) => { clearTimeout(timer); reject(e); },
                );
            });
        },
    };
}

export const GATE_STANDING_TTL_MS = 5_000;
const GATE_STANDING_MAX = 10_000;

/** A standing lookup that keeps each answer GATE_STANDING_TTL_MS (errors are not kept). */
export function cachedStanding(inner: PortalIdentityService, now: () => number): PortalIdentityService {
    const kept = new Map<string, { at: number; value: import('../portal-identity/types.js').PassportStanding }>();
    return {
        async standing(did) {
            const hit = kept.get(did);
            const t = now();
            if (hit && t - hit.at < GATE_STANDING_TTL_MS && t >= hit.at) return hit.value;
            const value = await inner.standing(did);
            if (kept.size >= GATE_STANDING_MAX) kept.clear();
            kept.set(did, { at: t, value });
            return value;
        },
    };
}

export function createImmigration(o: ImmigrationOptions): Immigration {
    const now = o.now ?? (() => Date.now());
    const grid = o.gridName.toLowerCase();
    const store = o.passStore ?? (o.pool ? new MySqlPassStore(o.pool) : new InMemoryPassStore());
    const passes = createPassService({
        gridName: grid, store, now, ttlMs: o.ttlMs,
        onRevoked: (row) => {
            const t = o.tick();
            appendImmigrationPassRevoked(o.audit, {
                did_hash: createHash('sha256').update(row.existenceDid).digest('hex'),
                grid, pass_id: row.passId, tick: Number.isInteger(t) && t >= 0 ? t : 0,
            });
        },
    });
    const challenges = new ChallengeStore(now);
    const registrations = new ReplayGuard(now);
    const standing = timedStanding(o.standing ?? (o.pool ? createPortalIdentityService({ db: o.pool, gridName: o.gridName }) : {
        async standing(): Promise<never> { throw new Error('portal_identity_unavailable'); },
    }), o.lookupTimeoutMs ?? LOOKUP_TIMEOUT_MS);
    // Area C's confirmer; on a single real Grid no other Grid is listed: every foreign citizenship
    // is issuer_unreachable, so the border answers foreign_unconfirmed.
    const foreign = o.foreign ?? NO_OTHER_GRID_CONFIRMER;
    const mode = o.mode ?? immigrationModeFrom(process.env.GRID_IMMIGRATION_MODE);

    const gateStanding = cachedStanding(standing, now);
    const verifier: PassVerifier = {
        verifyPass: (t) => passes.verifyPass(t),
        hasLivePass: (d) => passes.hasLivePass(d),
        async isBarred(did) {
            const s = await gateStanding.standing(did);
            return s.frozenIn.some((g) => g.toLowerCase() === grid) || s.exiledFrom.some((e) => e.grid.toLowerCase() === grid);
        },
        async isCitizen(did) {
            return (await gateStanding.standing(did)).citizenOf.some((g) => g.toLowerCase() === grid);
        },
    };

    return {
        mode, gridName: grid, passes, verifier, challenges, registrations, now, standing, gateStanding,
        borderDeps(isPrivate) {
            return {
                gridName: grid,
                isPrivate,
                standing: (d) => standing.standing(d),
                foreign,
                consumeNonce: (d, n) => challenges.consume(d, n),
                async verifyBrainSig(did, nonce, sig) {
                    const bts = o.brainTokenStore;
                    if (!bts) return false;
                    if (await bts.isRevoked(did)) return false;
                    const rec = await bts.getByDid(did);
                    if (!rec || rec.revoked) return false;
                    // D-SEC-13 (P-BORDERPQ-01): pre-bind lockout while PQ thumbprint is pinned.
                    if (rec.pqPublicKeyJwk == null && typeof rec.pqRebindKid === 'string') return false;
                    const msg = challengeMessage(grid, did, nonce);
                    // D-PQC-06 (P-BORDERPQ-01): once PQ key is bound, refuse classical downgrade.
                    if (rec.pqPublicKeyJwk != null) {
                        return verifyDetached('brain-token', rec.pqPublicKeyJwk, msg, sig);
                    }
                    return verifyEd25519(rec.publicKeyJwk, msg, sig);
                },
                issuePass: (d, g) => passes.issuePass(d, g),
                audit: o.audit,
                tick: o.tick,
            };
        },
    };
}

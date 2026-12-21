/**
 * GovernanceEngine — wires onTickClosed deadline scan + tally trigger + law promotion.
 *
 * SSR-safe: no module-level singleton. Caller (GenesisLauncher, replay harness,
 * test suite) constructs an instance and passes it explicitly.
 *
 * Wall-clock ban: no Date.now / Math.random — tick comes from caller (D-12-03 / D-12-11).
 *
 * Phase 12 Wave 2 — VOTE-04 / D-12-03 / CONTEXT-12.
 */

import type { AuditChain } from '../audit/chain.js';
import { onLawEnacted as ringExpansionOnLawEnacted, type RingExpansionDeps } from '../civic/ring-expansion.js';
import type { PoliceLawDeps } from '../police/police-law.js';
import type { LogosEngine } from '../logos/engine.js';
import type { NousRegistry } from '../registry/registry.js';
import { appendProposalTallied } from './appendProposalTallied.js';
import type { GovernanceStore } from './store.js';
import type { Pool } from 'mysql2/promise';
import { tallyDue } from './vote-phase.js';
import { logger } from '../util/logger.js';

/**
 * Dependencies for the governance → RFP procurement bridge.
 *
 * Late-wired by main.ts (mirrors attachRingExpansion) once the MySQL pool is available.
 * When present, an enacted `procurement` bill's body is handed to the bridge which
 * calls ProcurementStore.issueNotice fire-and-forget. Absent in pure-governance
 * contexts (tests / replay without pool): the bridge is a no-op.
 *
 * VOTE-05 / D-V3-21: issuance ONLY via an enacted bill — no self-issue path.
 */
export interface ProcurementBridgeDeps {
    /** MySQL pool passed to ProcurementStore. */
    pool: Pool;
    /** Optional audit chain — forwarded to ProcurementStore for procurement.notice_issued. */
    audit?: AuditChain;
    /**
     * Build jobs (operator 2026-12-01): true when a parcel is free civic land a law may name
     * (civic zone kind, unowned, unbuilt). Absent → every bill that names a parcel is skipped.
     */
    isOpenCivicParcel?: (parcelId: string) => boolean;
    /**
     * P-LIFETICK-01 (Wave-J2): ticks the Grid ran in every earlier boot. The tally runs on the
     * boot tick; a notice's deadline and created tick are stored as lifetime ticks (this + the
     * boot tick), the scale procurement compares them on. Absent → 0 (no earlier boots).
     */
    ticksBeforeStart?: () => number;
}

export class GovernanceEngine {
    /**
     * Phase 60 HOUSE-3 (D-60-08 / R-60-10) — ring-expansion template deps, LATE-WIRED by the
     * bootstrap (main.ts) once the parcel registry + founding-law read-through exist (mirrors
     * attachUpkeepScanner). Undefined in pure-governance contexts (tests / replay without civic
     * land), in which case the dispatch simply skips the template (no-op). NOT a new event /
     * governance path / clock.onTick.
     */
    private ringDeps?: RingExpansionDeps;

    /**
     * Governance → RFP procurement bridge deps, LATE-WIRED by main.ts once the MySQL pool
     * is available. Undefined until wired; when absent the dispatch is a no-op for procurement
     * bills (mirror of ringDeps late-wire pattern). NOT a new governance path / clock.onTick.
     */
    private procurementDeps?: ProcurementBridgeDeps;
    private policeLawDeps?: PoliceLawDeps;
    /** A sweep still waiting for the database: the next tick does not start a second one. */
    private sweeping = false;
    private automaticHearings?: () => Promise<void>;

    attachAutomaticHearings(sweep: () => Promise<void>): void { this.automaticHearings = sweep; }

    constructor(
        private readonly audit: AuditChain,
        private readonly store: GovernanceStore,
        private readonly registry: NousRegistry,
        private readonly logos: LogosEngine,
    ) {}

    /**
     * Phase 60 HOUSE-3 (D-60-08 / R-60-10) — late-wire the ring-expansion template deps so the
     * EXISTING gov.law_enacted dispatch (appendProposalTallied passed-branch) hands each enacted
     * bill body to the template. seedZone/alreadySeeded come from the parcel registry + founding
     * law; amendConstant records a Polis override (founding-law.recordPolisOverride). Mirrors the
     * upkeep-scanner late-wire pattern — keeps the constructor signature unchanged.
     */
    attachRingExpansion(deps: RingExpansionDeps): void {
        this.ringDeps = deps;
    }

    /**
     * Late-wire the governance → RFP procurement bridge. Called by main.ts once the MySQL pool
     * is available (mirrors attachRingExpansion). When wired, an enacted `procurement` bill
     * causes ProcurementStore.issueNotice to be called fire-and-forget. Keeps the constructor
     * signature unchanged; absent = no-op for procurement bills.
     *
     * VOTE-05 / D-V3-21: Polis-only issuance via the enacted bill (never self-issued).
     */
    attachProcurementBridge(deps: ProcurementBridgeDeps): void {
        this.procurementDeps = deps;
    }

    /** D-POL-02: late-wire the officer acts (appoint/remove_police_officer bills). */
    attachPoliceLaw(deps: PoliceLawDeps): void {
        this.policeLawDeps = deps;
    }

    /** Late-wire the civic-land check for build-job bills (the parcel registry exists later). */
    attachProcurementParcelCheck(check: (parcelId: string) => boolean): void {
        if (this.procurementDeps) this.procurementDeps.isOpenCivicParcel = check;
    }

    /**
     * Called by GenesisLauncher's clock.onTick (Wave 3 wires this).
     *
     * Tallies every open proposal that is due (D-VOTE-01: after the deadline, once the reveal
     * window has passed or every cast ballot is revealed). appendProposalTallied handles tally +
     * law promotion + (when ringDeps is wired) the ring-expansion template.
     *
     * Never rejects: the clock calls this without waiting, so a rejection would stop the Grid
     * process. A proposal that cannot be applied is logged and the others are still tallied
     * (P-VOTE-06). A database failure leaves the proposal open for a later tick (P-VOTEKEEP-04).
     *
     * Each tally runs inside the store's `exclusive`, so no commit or reveal lands between the
     * count and the outcome, and one sweep runs at a time (P-VOTEKEEP-03).
     */
    async onTickClosed(currentTick: number): Promise<void> {
        if (this.sweeping) return;
        this.sweeping = true;
        try {
            if(this.automaticHearings) await this.automaticHearings().catch(()=>logger.error({event:'automatic_polis_hearing_failed'},'Automatic hearing sweep failed'));
            for (const p of await this.store.getOpenProposals()) {
                try {
                    await this.store.exclusive(async () => {
                        const committed = await this.store.getCommittedDidsForProposal(p.proposal_id);
                        const revealed = await this.store.getRevealsForProposal(p.proposal_id);
                        if (!tallyDue(currentTick, p.deadline_tick, committed.length, revealed.length)) return;
                        await appendProposalTallied(this.audit, {
                            proposal_id: p.proposal_id,
                            currentTick,
                            store: this.store,
                            registry: this.registry,
                            logos: this.logos,
                            ringDeps: this.ringDeps,
                            procurementDeps: this.procurementDeps,
                            policeLawDeps: this.policeLawDeps,
                        });
                    });
                } catch (err) {
                    console.error(`[governance] tally of ${p.proposal_id} failed:`, err instanceof Error ? err.message : err);
                }
            }
        } catch (err) {
            console.error('[governance] cannot read the open proposals:', err instanceof Error ? err.message : err);
        } finally {
            this.sweeping = false;
        }
    }

    /**
     * Phase 60 HOUSE-3 (D-60-08 / R-60-10) — ring-expansion bill TEMPLATE hook, retained as a thin
     * direct-invoke seam. The GENUINE production dispatch fires the template from the enactment
     * site (onTickClosed → appendProposalTallied passed-branch, using the late-wired ringDeps); this
     * method lets a caller/test drive the template against an enacted body in isolation.
     *
     * The enacted bill body is handed to the ring-expansion template, which fires ONLY on its own
     * body shapes ({action:'seed_ring',ring} → seedZone + gravity; {action:'amend_law',key,value} →
     * Polis override) and IGNORES everything else. This is NOT a new governance path, NOT a new
     * event, and adds NO `clock.onTick` — it rides the existing legislative dispatch verbatim.
     * Synchronous + side-effect-only (no append): VOTE-05 + R-31-01 are preserved.
     */
    onLawEnacted(billBody: unknown, deps: RingExpansionDeps): void {
        ringExpansionOnLawEnacted(billBody, deps);
    }
}

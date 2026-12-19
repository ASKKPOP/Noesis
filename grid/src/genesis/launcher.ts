/**
 * Genesis Launcher — bootstraps a Grid world from configuration.
 *
 * Creates all subsystems, seeds initial state, starts the clock,
 * and provides a unified interface for the running Grid.
 */

import type { Pool } from 'mysql2/promise';
import { createHash } from 'node:crypto';
import { WorldClock } from '../clock/ticker.js';
import { SpatialMap } from '../space/map.js';
import { LogosEngine } from '../logos/engine.js';
import { AuditChain } from '../audit/chain.js';
import type { AuditReconcile } from '../db/audit-reconcile.js';
import { EconomyManager } from '../economy/config.js';
import { ShopRegistry } from '../economy/shop-registry.js';
import { NousRegistry } from '../registry/registry.js';
import { DialogueAggregator } from '../dialogue/index.js';
import { RelationshipListener, RelationshipStorage, DEFAULT_RELATIONSHIP_CONFIG } from '../relationships/index.js';
import { NormDetector, NormStorage, DEFAULT_NORM_CONFIG, NORM_CRYSTALLIZED_EVENT } from '../norms/index.js';
import type { NormConfig } from '../norms/types.js';
import { appendBiosBirth } from '../bios/index.js';
import { GovernanceEngine } from '../governance/engine.js';
import { createInMemoryStore } from '../governance/store.js';
import type { GovernanceStore } from '../governance/store.js';
import { LoreQuotaTracker } from '../lore/LoreQuotaTracker.js';
import { GENESIS_SHOPS } from './presets.js';
import type { GenesisConfig, GridState } from './types.js';
import type { HealthWatchdog } from '../diagnostics/health-watchdog.js';
import type { FirehoseStats } from '../audit/firehose-hub.js';
import { P2PPeerStore } from '../p2p/p2p-peer-store.js';
import { SdpInboxStore } from '../p2p/sdp-inbox-store.js';
import type { P2PService } from '../p2p/types.js';
import { checkSettlementTimeouts } from '../marketplace/settlement-timeout.js';
import { lifetimeTick } from '../util/lifetime-tick.js';
import { onUpkeepTick, type UpkeepScannerDeps } from '../civic/upkeep-scanner.js';
import { logger } from '../util/logger.js';
import { DUE_ROUND_TICKS, runDutyCycle } from '../economy/civic-due-driver.js';

/**
 * Phase 31 OBS-01 (D-31-A1): optional dependencies that can be supplied at
 * launcher construction time. Currently used to inject a PersistentAuditChain
 * so listener bindings inside the constructor (DialogueAggregator,
 * RelationshipListener, NormDetector, GovernanceEngine) attach to the
 * persistent chain — preserving the zero-diff invariant that a post-construction
 * setter pattern would have broken (see CONTEXT.md D-31-A1 rationale vs D-9-04).
 *
 * Future phases may extend this type (e.g. health watchdogs, custom loggers).
 */
export interface GenesisLauncherDeps {
    audit?: AuditChain;
    /**
     * Phase 31 OBS-02 (D-31-C3): tick-cadenced reconcile loop. Held as a readonly
     * field on the launcher so Phase 32's HealthWatchdog and /health/detailed can
     * read `launcher.auditReconcile.lastReconcileAt` without reaching through a
     * shared mutable state object.
     */
    auditReconcile?: AuditReconcile;
    /** The MySQL vote tables (main.ts, when a database is configured); in memory otherwise. */
    governanceStore?: GovernanceStore;
}

/**
 * Deterministic bootstrap psyche_hash for a freshly-spawned Nous.
 *
 * Phase 10b BIOS-02 wires the bios-birth event emission at every spawn boundary
 * (D-10b-01). The wire payload requires a 64-char hex psyche_hash; at
 * Grid spawn time the Brain has not yet computed its real Psyche state
 * (which depends on first-tick experience), so we seed with a deterministic
 * SHA-256 of the spawn-identity tuple. The Brain's later real Psyche hash
 * supersedes this in subsequent state-hash composition (D-07 ordering).
 *
 * Wall-clock free per D-10b-09 — input is purely tick + identity material.
 */
function bootstrapPsycheHash(
    did: string,
    publicKey: string,
    tick: number,
    personalitySeed?: string,
): string {
    const input = personalitySeed
        ? `${did}|${publicKey}|${tick}|${personalitySeed}`
        : `${did}|${publicKey}|${tick}`;
    return createHash('sha256').update(input).digest('hex');
}

export class GenesisLauncher {
    readonly clock: WorldClock;
    readonly space: SpatialMap;
    readonly logos: LogosEngine;
    readonly audit: AuditChain;
    readonly economy: EconomyManager;
    readonly registry: NousRegistry;
    readonly shops: ShopRegistry;
    /**
     * Phase 7 DIALOG-01: per-grid dialogue aggregator. Registers an
     * onAppend listener on the AuditChain at construction time and surfaces
     * completed bidirectional dialogue windows to GridCoordinator via
     * pull-query (drainPending). Pause-drained on clock pause to prevent
     * windows from spanning pause boundaries (D-04).
     */
    readonly aggregator: DialogueAggregator;
    /**
     * Phase 9 REL-01 (D-9-04): relationship listener — pure observer, sole
     * writer of the in-memory edges Map. Constructed AFTER the aggregator so
     * its onAppend listener is registered second (D-9-04 order preserved).
     * Not reset on pause — relationship warmth is time-integrated state that
     * survives pauses; recency_tick anchors decay relative to the next resume.
     */
    readonly relationships: RelationshipListener;
    /**
     * Snapshot writer for the derived `relationships` MySQL table. Null until
     * attachRelationshipStorage(pool) is called by main.ts after MySQL migrations
     * complete. The tick-driven snapshot branch in bootstrap() is a no-op until
     * storage is attached (recoverable via rebuildFromChain on next boot).
     *
     * Not readonly — HI-01 gap closure (09-VERIFICATION.md). The field must be
     * assignable post-construction so the single production pool owner (main.ts
     * DatabaseConnection) can inject after MigrationRunner.run(MIGRATIONS).
     */
    private relationshipStorage: RelationshipStorage | null;
    /**
     * Phase 19 NORM-01 (D-19-06): NormDetector — pure observer on the AuditChain.
     * Constructed after RelationshipListener so its onAppend listener fires after
     * relationship edges are updated (correct convergence classification order).
     */
    readonly normDetector: NormDetector;
    /**
     * Persistence writer for the norm_registry MySQL table. Null until
     * attachNormStorage(pool) is called by main.ts after migrations complete.
     * The onAppend persistence branch is a no-op until storage is attached
     * (recoverable via NormDetector.rebuildFromChain on next boot).
     */
    private normStorage: NormStorage | null;
    private normCfg: NormConfig;
    /**
     * Phase 32 OBS-07 (D-32-G2): one-shot-settable HealthWatchdog. NOT readonly
     * because construction happens inside buildServerWithHub (after firehoseHub
     * exists), not in the launcher constructor. Setter throws on second call
     * preserving "set once at boot, immutable after" semantics.
     */
    private _healthWatchdog: HealthWatchdog | undefined;

    /**
     * Phase 32 OBS-05/07 (D-32-E1): one-shot-settable firehose hub reference.
     * Typed as structural interface to avoid genesis to audit import direction
     * (Pitfall 1 — RESEARCH.md).
     */
    private _firehoseHub: { stats(): FirehoseStats } | undefined;
    /**
     * Phase 41 — PresenceService facade. One-shot-settable after construction,
     * before start(). Drives 24h escalation loop (SLEEP-04/05) and shutdown cleanup.
     */
    private _presenceService: import('../civic-presence/presence-service.js').PresenceService | undefined;
    /** Phase 41 — OBS-R-32-02: paired clearInterval handle for the escalation loop. */
    private _escalationInterval: NodeJS.Timeout | undefined;
    /** Phase 42 P2P-01 (OBS-R-32-02) — paired clearInterval handle for the P2P peer cleanup loop. */
    private _p2pCleanupInterval: NodeJS.Timeout | null = null;
    /** Phase 42 P2P-01..05 — in-memory P2P peer store + SDP inbox. */
    private _p2pService: P2PService | undefined;
    /** Phase 44 D-44-05b — MySQL pool stored at attachRelationshipStorage() for settlement-timeout loop. */
    private _pool: Pool | undefined;
    /** Ticks the Grid ran before this start (D-MONEY-10 — lifetime periods for the civic duty). */
    private civicDutyLifetimeStart = 0;

    /**
     * D-MONEY-10: tell the launcher how many ticks the Grid ran in every earlier start.
     * Called from main.ts AFTER the stored chain is restored and before the clock starts
     * (bootstrap runs before the restore, when the chain is still empty) — the same count
     * upkeep is given.
     */
    setCivicDutyLifetimeStart(ticksBeforeStart: number): void {
        this.civicDutyLifetimeStart = ticksBeforeStart;
    }

    /**
     * P-LIFETICK-02 (Wave-J2): the lifetime tick — every earlier start's ticks (set above, the
     * same count main.ts gives the court) plus this start's clock tick. The settlement-timeout
     * sweep compares escrow acceptance ticks on this scale.
     */
    get lifetimeTick(): number {
        return lifetimeTick(this.civicDutyLifetimeStart, this.clock.currentTick);
    }
    /** Phase 44 D-44-05b (OBS-R-32-02) — paired clearInterval handle for settlement-timeout sweep loop. */
    private _settlementTimeoutInterval: NodeJS.Timeout | null = null;
    /**
     * Phase 59 HOUSE-2 (D-59-06 / R-H-03) — upkeep-scanner deps, late-wired by
     * main.ts after the parcel registry/store are constructed (they are built AFTER
     * bootstrap()). Checked inside the EXISTING clock.onTick block so upkeep rides
     * the single tick callback — NO new clock.onTick subscription is created.
     */
    private _upkeepScannerDeps: UpkeepScannerDeps | undefined;
    /**
     * Phase 12 Wave 3 — GovernanceEngine and its backing store.
     *
     * main.ts injects the MySQL-backed store, so open votes survive a restart
     * (P-VOTEKEEP-01); without a database (unit tests) the store is in memory.
     */
    readonly governance: GovernanceEngine;
    readonly governanceStore: GovernanceStore;
    /**
     * Phase 20 LORE-03 (D-20-03): LoreQuotaTracker — enforces K=3 lore contributions
     * per Nous per sleep epoch (30 ticks). Constructed once at launcher creation.
     *
     * Exposed as public readonly so callers can inject it as:
     *   new NousRunner(config, { loreDeps: { quotaTracker: launcher.loreQuotaTracker } })
     */
    readonly loreQuotaTracker: LoreQuotaTracker;
    /**
     * Phase 31 OBS-02 (D-31-C3): AuditReconcile — tick-cadenced reconcile loop that
     * replays missing tail entries to audit_trail. Undefined when MySQL is not
     * configured (no-DB unit-test path). Phase 32 reads getters from this field for
     * /health/detailed.
     */
    readonly auditReconcile: AuditReconcile | undefined;
    readonly gridName: string;
    readonly gridDomain: string;

    private startedAt = 0;

    constructor(
        private readonly config: GenesisConfig,
        deps?: GenesisLauncherDeps,
    ) {
        this.gridName = config.gridName;
        this.gridDomain = config.gridDomain;

        this.clock = new WorldClock({
            tickRateMs: config.tickRateMs,
            ticksPerEpoch: config.ticksPerEpoch,
        });
        this.space = new SpatialMap();
        this.logos = new LogosEngine();
        // Phase 31 OBS-01 (D-31-A1): use injected chain if provided (production
        // wiring passes PersistentAuditChain when MySQL is configured), otherwise
        // construct a plain AuditChain (unit-test path, no DB).
        this.audit = deps?.audit ?? new AuditChain();
        this.auditReconcile = deps?.auditReconcile;
        this.economy = new EconomyManager(config.economy);
        this.registry = new NousRegistry();
        this.shops = new ShopRegistry();

        // Phase 7 DIALOG-01 (D-25): default windowTicks=5, minExchanges=2.
        // The aggregator MUST be constructed AFTER `this.audit` so its onAppend
        // listener is wired to the same AuditChain instance the Grid uses.
        const dialogueCfg = config.dialogue ?? { windowTicks: 5, minExchanges: 2 };
        this.aggregator = new DialogueAggregator(this.audit, dialogueCfg);

        // Phase 9 REL-01 (D-9-04): RelationshipListener is constructed AFTER the
        // aggregator so its onAppend listener is wired to the same AuditChain instance,
        // matching the order the Phase 7 zero-diff regression tests validate.
        // See 09-CONTEXT.md D-9-04.
        const relationshipCfg = config.relationship ?? DEFAULT_RELATIONSHIP_CONFIG;
        this.relationships = new RelationshipListener(this.audit, relationshipCfg);

        // Storage is optional — if no mysql2 pool is present (unit-test launcher),
        // snapshot scheduling is a no-op. The audit chain remains the source of truth;
        // losing snapshot cadence only loses the fast-boot path.
        // GenesisLauncher has no pool field (pool lives in GridStore / db layer).
        // We set this to null here; production wiring via GridStore injects storage
        // after construction if needed. Tests that don't need MySQL snapshots pass null.
        this.relationshipStorage = null;

        // Phase 19 NORM-01 (D-19-06): NormDetector constructed AFTER RelationshipListener
        // so its onAppend listener fires after relationship edges are updated, ensuring
        // correct convergence classification (emergent vs coincidental).
        this.normCfg = config.norm ?? DEFAULT_NORM_CONFIG;
        this.normDetector = new NormDetector(this.audit, this.relationships, this.normCfg);
        this.normStorage = null;

        // Phase 12 Wave 3 — GovernanceEngine wiring (D-12-03).
        // The engine is constructed here (AFTER audit + registry + logos are set) so
        // it is available by the time bootstrap() wires the clock.onTick callback.
        this.governanceStore = deps?.governanceStore ?? createInMemoryStore(config.gridName);
        this.governance = new GovernanceEngine(this.audit, this.governanceStore, this.registry, this.logos);
        // Phase 20 LORE-03 (D-20-03): Construct LoreQuotaTracker at Grid startup so
        // NousRunner can receive loreDeps: { quotaTracker: this.loreQuotaTracker } and
        // enforce K=3 per epoch. Default k=3, epochLength=30 (D-20-03/D-20-13).
        this.loreQuotaTracker = new LoreQuotaTracker();

        // Phase 42 P2P-01..05 — construct in-memory P2P state.
        // P2PService is in-memory (no DB); constructed at launcher creation so it
        // is available before start() is called (main.ts wires into GridServices before start()).
        // The 60s cleanup setInterval is registered in start() per OBS-R-32-02.
        const turnSharedSecret = process.env.TURN_STATIC_AUTH_SECRET ?? 'changeme-turn-secret';
        this._p2pService = {
            peerStore: new P2PPeerStore(),
            sdpInboxStore: new SdpInboxStore(),
            turnSharedSecret,
        };
    }

    /**
     * Attach a MySQL pool for the derived `relationships` table snapshot path.
     *
     * Must be called exactly once, AFTER construction but BEFORE start().
     * Idempotent: calling twice with the same pool is a no-op; calling with a
     * different pool throws (prevents accidental pool-switch mid-run).
     *
     * Called by main.ts after MigrationRunner.run(MIGRATIONS) so the schema
     * for `sql/009_relationships.sql` is in place before the first snapshot.
     *
     * Closes HI-01 (09-VERIFICATION.md): makes REL-02 MySQL materialization
     * path reachable in production. Without this call the snapshot branch in
     * bootstrap() is dead; audit-chain rebuild remains source of truth.
     */
    attachRelationshipStorage(pool: Pool): void {
        if (this.relationshipStorage !== null) {
            // Idempotent-by-reference: same pool is fine, different pool is a bug.
            // We compare the wrapped pool via a stored reference, exposed as getter.
            if (this.relationshipStorage.pool === pool) {
                return;
            }
            throw new Error(
                'GenesisLauncher.attachRelationshipStorage called twice with different pools',
            );
        }
        this.relationshipStorage = new RelationshipStorage(pool);
        // Phase 44 D-44-05b — store pool for settlement-timeout loop in start().
        this._pool = pool;
    }

    /**
     * Attach a MySQL pool for the derived `norm_registry` table persistence path.
     *
     * Must be called exactly once, AFTER construction but BEFORE start().
     * Idempotent: calling twice with the same pool is a no-op; calling with a
     * different pool throws (prevents accidental pool-switch mid-run).
     *
     * Called by main.ts after MigrationRunner.run(MIGRATIONS) so the schema
     * for version 7 norm tables is in place before the first insert.
     *
     * When attached, an onAppend listener persists each crystallized-norm event
     * to norm_registry. Fire-and-forget (analogous to relationship snapshots) —
     * the audit chain remains the source of truth; DB loss is recoverable via
     * NormDetector.rebuildFromChain on next boot.
     */
    attachNormStorage(pool: Pool): void {
        if (this.normStorage !== null) {
            if (this.normStorage.pool === pool) {
                return;
            }
            throw new Error(
                'GenesisLauncher.attachNormStorage called twice with different pools',
            );
        }
        this.normStorage = new NormStorage(pool);
    }

    /** Expose normStorage for API server wiring (mirrors relationshipStorage getter pattern). */
    get normStorageRef(): NormStorage | null {
        return this.normStorage;
    }

    /**
     * Phase 32 OBS-07 (D-32-G2): accessor for the attached HealthWatchdog.
     * Returns undefined during the narrow startup window before
     * buildServerWithHub calls attachHealthWatchdog (Pitfall 4 — guarded
     * by the route handler in registerHealthDetailedRoute).
     */
    get healthWatchdog(): HealthWatchdog | undefined {
        return this._healthWatchdog;
    }

    /**
     * Phase 32 OBS-07 (D-32-G2): attach a HealthWatchdog instance. Must be called
     * exactly once, inside buildServerWithHub after the watchdog is constructed.
     * Throws on second call.
     */
    attachHealthWatchdog(wd: HealthWatchdog): void {
        if (this._healthWatchdog !== undefined) {
            throw new Error('GenesisLauncher.attachHealthWatchdog called twice');
        }
        this._healthWatchdog = wd;
    }

    /**
     * Phase 32 OBS-05/07 (D-32-E1): attach the firehose hub by structural
     * interface. Wires the hub's stats() getter into the previously-attached
     * HealthWatchdog so /health/detailed sees firehose metrics.
     *
     * Order: attachHealthWatchdog MUST be called before this method
     * (buildServerWithHub enforces this). Throws on second call.
     */
    attachFirehoseHub(hub: { stats(): FirehoseStats }): void {
        if (this._firehoseHub !== undefined) {
            throw new Error('GenesisLauncher.attachFirehoseHub called twice');
        }
        this._firehoseHub = hub;
        this._healthWatchdog?.attachFirehoseStats(() => hub.stats());
    }

    /**
     * Phase 41 — attach PresenceService. Must be called at most once, before start().
     * Throws on second call with a different service instance.
     */
    attachPresenceService(
        svc: import('../civic-presence/presence-service.js').PresenceService,
    ): void {
        if (this._presenceService !== undefined) {
            if (this._presenceService === svc) return;
            throw new Error('GenesisLauncher.attachPresenceService called twice with different services');
        }
        this._presenceService = svc;
    }

    /**
     * Phase 59 HOUSE-2 (D-59-06 / R-H-03) — attach the upkeep-scanner deps. Called by
     * main.ts after the parcel registry/store are constructed (post-bootstrap). The
     * scanner then rides the EXISTING clock.onTick block (no new subscription).
     * Idempotent on the same deps; throws on a second call with different deps.
     */
    /** D-POL-03: the jury court, swept every 5 ticks from the existing tick callback. */
    private _court: { sweep(): Promise<void> } | undefined;
    attachCourt(court: { sweep(): Promise<void> }): void {
        this._court = court;
    }

    attachUpkeepScanner(deps: UpkeepScannerDeps): void {
        if (this._upkeepScannerDeps !== undefined) {
            if (this._upkeepScannerDeps === deps) return;
            throw new Error('GenesisLauncher.attachUpkeepScanner called twice with different deps');
        }
        this._upkeepScannerDeps = deps;
    }

    /**
     * Bootstrap the Grid — seed regions, laws, Nous, then wire the clock.
     *
     * Options:
     *   skipSeedNous — skip spawning the config's seed Nous and the genesis audit entry.
     *                  Use this when restoring from a GridStore snapshot so that
     *                  DB-persisted Nous are loaded instead of re-spawned from config.
     */
    bootstrap(opts: { skipSeedNous?: boolean } = {}): void {
        // 1. Seed regions
        for (const region of this.config.regions) {
            this.space.addRegion(region);
        }

        // 2. Seed connections
        for (const conn of this.config.connections) {
            this.space.addConnection(conn);
        }

        // 3. Enact founding laws
        for (const law of this.config.laws) {
            this.logos.addLaw(law);
        }

        // NO system-treasury registry record is seeded. Historically a
        // `did:noesis:system:treasury` NousRecord was spawned as the recipient of every
        // treasury-collecting `registry.transferWei(…)`. That verb was retired in
        // Phase 62.5-04 (money now settles on the civic-keyed `civic_treasury`, Ledger A),
        // so the record became inert and is RETIRED in Phase 62.5-05 (migration v75 deletes
        // any existing row). The `TREASURY_DID` string still labels reclaimed-parcel
        // ownership (upkeep-scanner), which needs no registry record.

        if (!opts.skipSeedNous) {
            // 4. Spawn seed Nous
            const tick = this.clock.currentTick;
            for (const seed of this.config.seedNous) {
                const record = this.registry.spawn(
                    {
                        name: seed.name,
                        did: seed.did,
                        publicKey: seed.publicKey,
                        region: seed.region,
                        humanOwner: seed.humanOwner,
                        personality: seed.personality,
                    },
                    this.gridDomain,
                    tick,
                    // ECON-01 / D-MONEY-01 (Phase 62.5-02): no birth faucet. Founding Nous are
                    // born with 0 and fund via endowment / compute-labour / procurement like
                    // every other citizen — money lives only in nous_accounts + civic_treasury.
                    0,
                );

                // Place in spatial map
                this.space.placeNous(record.did, record.region);

                // Audit the spawn
                this.audit.append('nous.spawned', record.did, {
                    name: record.name,
                    region: record.region,
                    ndsAddress: record.ndsAddress,
                });

                // Phase 10b BIOS-02 (D-10b-01): emit the bios-birth event immediately
                // after nous.spawned within the same tick. ORDER is locked.
                appendBiosBirth(this.audit, record.did, {
                    did: record.did,
                    psyche_hash: bootstrapPsycheHash(record.did, record.publicKey, tick),
                    tick,
                });
            }

            // 5. Record genesis event
            this.audit.append('grid.genesis', 'system', {
                gridName: this.gridName,
                gridDomain: this.gridDomain,
                regions: this.config.regions.length,
                laws: this.config.laws.length,
                seedNous: this.config.seedNous.length,
            });
        }

        // 5b. Register preset shops whose owner exists in the registry.
        // Shops for unknown owners are skipped with a warn so demo data
        // tolerates renamed/removed seed Nous (D7 — pure memory).
        for (const shop of GENESIS_SHOPS) {
            if (this.registry.get(shop.ownerDid)) {
                this.shops.register(shop);
            } else {
                console.warn(`[genesis] skipping shop for unknown owner: ${shop.ownerDid}`);
            }
        }

        // 6. Wire clock tick to registry updates + audit heartbeat.
        // The audit entry is emitted so the dashboard HeartbeatStore can compute
        // staleness without polling /api/v1/grid/clock. See 03-01-PLAN.md §Tick
        // audit emission. Registry touch runs first so tick audit reflects the
        // post-touch state.
        const relationshipCfgForTick = this.config.relationship ?? DEFAULT_RELATIONSHIP_CONFIG;
        this.clock.onTick(event => {
            for (const record of this.registry.active()) {
                this.registry.touch(record.did, event.tick);
            }
            this.audit.append('tick', 'system', {
                tick: event.tick,
                epoch: event.epoch,
                tickRateMs: this.clock.state.tickRateMs,
                timestamp: event.timestamp,
            });

            // Phase 12 Wave 3 — D-12-03: scan for proposals at deadline AFTER the tick
            // audit entry so proposal.tallied lands after the tick event in the chain.
            // Fire-and-forget (analogous to relationship snapshot scheduling) — the clock
            // is never blocked on async I/O. A tally that cannot run (database down) leaves the
            // proposal open for a later tick (P-VOTEKEEP-04).
            void this.governance.onTickClosed(event.tick);

            // Phase 59 HOUSE-2 (D-59-06 / R-H-03): upkeep scanner rides THIS existing
            // tick callback — no second clock.onTick subscription. Fire-and-forget,
            // mirroring governance.onTickClosed above; the clock is never blocked on
            // the lazy period-boundary debit/ladder/reclaim sweep. Only active once
            // main.ts has late-wired the parcel-backed deps via attachUpkeepScanner.
            if (this._upkeepScannerDeps !== undefined) {
                void onUpkeepTick(event.tick, this._upkeepScannerDeps);
            }

            // D-POL-03: draw waiting juries and decide closed cases. Fire-and-forget like the
            // upkeep scanner above (sweep() never throws); every 5 ticks (2.5 min at 30 s ticks).
            if (this._court !== undefined && event.tick > 0 && event.tick % 5 === 0) {
                void this._court.sweep();
            }

            // D-9-03: Snapshot every N ticks (default 100). Fire-and-forget per OQ-2 —
            // tick is never blocked on MySQL I/O. Missed snapshots are losslessly
            // recoverable via rebuildFromChain() on restart.
            if (
                this.relationshipStorage &&
                event.tick > 0 &&
                event.tick % relationshipCfgForTick.snapshotCadenceTicks === 0
            ) {
                this.relationshipStorage.scheduleSnapshot(this.relationships.allEdges(), event.tick);
            }

            // Phase 31 OBS-02 (D-31-C3/C4): tick-cadenced reconcile every 60 ticks
            // (~30s at default tickRateMs). Fire-and-forget — the clock is never
            // blocked on MySQL I/O. Reconcile body never throws (defense-in-depth
            // try/catch inside AuditReconcile.run, mirrors firehose-hub onAuditEvent).
            // Silence in the audit_reconcile_ok log stream is the alarm signal.
            if (this.auditReconcile && event.tick > 0 && event.tick % 60 === 0) {
                void this.auditReconcile.run();
            }

            // W2 — civic-due driver. At each period boundary the grid assesses a due
            // per active member (emits due.assessed); every 60 ticks it sweeps overdue
            // pending dues delinquent. Fire-and-forget, gated on the pool, never blocks
            // the clock (mirrors governance.onTickClosed / auditReconcile above).
            // D-MONEY-10: every 60 ticks one round of the civic duty — assess each Nous's
            // civic identity for the current LIFETIME period if it has no due yet, then mark
            // overdue ones missed (the clock restarts from 0; see civic-due-driver.ts).
            if (this._pool && event.tick > 0 && event.tick % DUE_ROUND_TICKS === 0) {
                void runDutyCycle(this._pool, this.audit, event.tick, {
                    gridName: this.gridName, ticksBeforeStart: this.civicDutyLifetimeStart,
                });
            }
        });

        // P-9-02: AuditChain.loadEntries() does NOT fire onAppend. Manual replay is
        // required to reconstruct the derived view. Must run BEFORE the clock starts —
        // otherwise new entries could be double-processed (once by rebuild, once by the
        // live onAppend). Called here (end of bootstrap) so the chain is fully populated.
        this.relationships.rebuildFromChain();

        // Phase 19 NORM-01 (D-19-05): Rebuild NormDetector candidate window from the
        // audit chain so in-flight candidates survive restarts. fromTick is the start
        // of the current window (current tick minus windowTicks). Must run AFTER
        // relationships.rebuildFromChain() to preserve the correct convergence
        // classification order (D-19-06).
        const currentTick = this.clock.currentTick ?? 0;
        this.normDetector.rebuildFromChain(currentTick - this.normCfg.windowTicks);

        // Phase 19 NORM-01: Wire crystallized-norm events → NormStorage persistence.
        // Fire-and-forget (analogous to relationship snapshot scheduling) — the clock
        // is never blocked on async I/O. Audit chain remains source of truth.
        this.audit.onAppend((entry) => {
            if (entry.eventType !== NORM_CRYSTALLIZED_EVENT) return;
            const storage = this.normStorage;
            if (!storage) return;
            const payload = entry.payload as {
                fingerprint: string;
                tick: number;
                participating_count: number;
                convergence_type: string;
                evidence_tick_range: [number, number];
            };
            void storage.insertRegistry(
                entry.eventHash,
                payload.fingerprint,
                payload.tick,
                payload.participating_count,
                payload.convergence_type,
                entry.eventHash,
                this.gridName,
                payload.evidence_tick_range[0],
            );
        });
    }

    /** Start the Grid clock. */
    start(): void {
        this.startedAt = Date.now();
        this.clock.start();
        this.audit.append('grid.started', 'system', { tick: this.clock.currentTick });

        // Phase 41 — 24h escalation loop (SLEEP-04/05). OBS-R-32-02: paired clearInterval in stop().
        if (this._presenceService !== undefined) {
            const ESCALATION_MS = 24 * 60 * 60 * 1000;
            this._escalationInterval = setInterval(() => {
                const svc = this._presenceService;
                if (svc === undefined) return;
                void svc.runEscalationCheck(new Date(), this.clock.currentTick)
                    .catch((err: unknown) => {
                        logger.warn(
                            {
                                event: 'presence_escalation_check_failed',
                                grid_name: this.gridName,
                                tick: this.clock.currentTick,
                                error_message: err instanceof Error ? err.message : String(err),
                            },
                            'presence escalation check failed',
                        );
                    });
            }, ESCALATION_MS);
        }

        // Phase 42 P2P-01 (OBS-R-32-02 paired interval) — clean expired peers every 60s.
        // Paired clearInterval is in stop() per OBS-R-32-02.
        this._p2pCleanupInterval = setInterval(() => {
            try {
                this._p2pService?.peerStore.cleanup();
                this._p2pService?.sdpInboxStore.cleanup();
            } catch {
                // Swallow cleanup errors — non-fatal; next tick will retry expired entries
            }
        }, 60_000);

        // Phase 44 MKT-04/05 (D-44-05b) — settlement timeout sweep every 1s.
        // Identifies escrows where accepted_at_tick + market_settlement_timeout_ticks < currentTick.
        // Auto-disputes on buyer's behalf + routes to police investigation.
        // IMPORTANT: setInterval NOT clock.onTick — single-onTick-subscription invariant (line ~461 comment).
        // OBS-R-32-02 paired clearInterval is in stop() below.
        this._settlementTimeoutInterval = setInterval(() => {
            const pool = this._pool;
            // P-LIFETICK-02: accepted_at_tick is a lifetime tick, so the sweep compares on that scale.
            const tick = this.lifetimeTick;
            if (!pool) return;
            void checkSettlementTimeouts(pool, this.audit, tick, this.gridName)
                .catch((err: unknown) => {
                    logger.warn(
                        {
                            event: 'settlement_timeout_sweep_failed',
                            grid_name: this.gridName,
                            tick,
                            error_message: err instanceof Error ? err.message : String(err),
                        },
                        'settlement timeout sweep failed; loop continues next interval',
                    );
                });
        }, 1_000);
    }

    /** Phase 42 P2P-01..05 — accessor for main.ts to wire P2PService into GridServices. */
    get p2pService(): P2PService {
        return this._p2pService!;
    }

    /** Stop the Grid clock. */
    stop(): void {
        // Phase 41 — OBS-R-32-02: clear escalation interval before stopping clock.
        if (this._escalationInterval !== undefined) {
            clearInterval(this._escalationInterval);
            this._escalationInterval = undefined;
        }
        // Phase 42 P2P-01 (OBS-R-32-02 paired interval) — clear P2P cleanup interval.
        if (this._p2pCleanupInterval !== null) {
            clearInterval(this._p2pCleanupInterval);
            this._p2pCleanupInterval = null;
        }
        // Phase 44 OBS-R-32-02 — clear settlement timeout sweep interval.
        if (this._settlementTimeoutInterval !== null) {
            clearInterval(this._settlementTimeoutInterval);
            this._settlementTimeoutInterval = null;
        }
        if (this._presenceService !== undefined) {
            this._presenceService.shutdown();
        }
        this.audit.append('grid.stopped', 'system', { tick: this.clock.currentTick });
        this.clock.stop();
    }

    /**
     * Phase 7 DIALOG-01 (D-04): drop all buffered dialogue state. Called by
     * the operator clock-pause HTTP handler AFTER WorldClock.pause() so a
     * dialogue window cannot bridge a pause boundary. Idempotent — calling
     * when the aggregator is already empty is a no-op.
     *
     * Kept as a dedicated method on the launcher (not a direct
     * aggregator.reset() call from the HTTP handler) so the producer
     * boundary is testable and discoverable from one place.
     */
    drainDialogueOnPause(): void {
        this.aggregator.reset();
        // NOTE: No reset of this.relationships on pause. Dialogue windows are
        // pause-bounded (D-04 Phase 7); relationship warmth is time-integrated
        // state that survives pauses. recency_tick on each edge correctly anchors
        // decay relative to the next resume tick.
    }

    /** Get current Grid state. */
    get state(): GridState {
        const clockState = this.clock.state;
        return {
            gridName: this.gridName,
            gridDomain: this.gridDomain,
            tick: clockState.tick,
            epoch: clockState.epoch,
            nousCount: this.registry.count,
            regionCount: this.space.allRegions().length,
            activeLaws: this.logos.activeLaws().length,
            auditEntries: this.audit.length,
            running: this.clock.running,
            startedAt: this.startedAt,
        };
    }

    /** Spawn a new Nous into a running Grid. */
    spawnNous(
        name: string,
        did: string,
        publicKey: string,
        region: string,
        humanOwner?: string,
        personalitySeed?: string,
    ): void {
        const tick = this.clock.currentTick;
        const record = this.registry.spawn(
            { name, did, publicKey, region, humanOwner, personalitySeed },
            this.gridDomain,
            tick,
            // ECON-01 / D-MONEY-01 (Phase 62.5-02): no birth faucet — spawn with 0.
            0,
        );

        this.space.placeNous(record.did, record.region);
        this.audit.append('nous.spawned', record.did, {
            name, region, ndsAddress: record.ndsAddress,
        });

        // Phase 10b BIOS-02 (D-10b-01): emit the bios-birth event immediately after
        // nous.spawned within the same tick. ORDER is locked. Both genesis
        // and runtime spawn paths converge on this contract.
        appendBiosBirth(this.audit, record.did, {
            did: record.did,
            psyche_hash: bootstrapPsycheHash(record.did, record.publicKey, tick, personalitySeed),
            tick,
        });
    }
}

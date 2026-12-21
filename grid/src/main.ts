/**
 * Grid main — creates and runs the full Grid application.
 *
 * Exported as `createGridApp` for testability.
 * The thin `entrypoint.ts` calls `startGrid()` with env-based config.
 */

import { startProjectReviews } from './project-schedule.js';
import { loadGridKeys, gridKeyring } from './crypto/grid-keys.js';
import { reissueCredentials } from './civic-registry/reissue.js';
import { configureSessionStore, mysqlBackend } from './api/portal/session-store.js';
import { GenesisLauncher } from './genesis/launcher.js';
import { GENESIS_CONFIG } from './genesis/presets.js';
import { buildServer, type GridServices } from './api/server.js';
import { currentProtectedGridProof } from './deployment/stage0-grid-proof.js';
import { startH4AuditRecovery } from './api/operator/h4-delivery-store.js';
import { HumanRegistry } from './human/index.js';
import { Reviewer } from './review/index.js';
import { GridCoordinator } from './integration/grid-coordinator.js';
import { NousRunner } from './integration/nous-runner.js';
import type { IBrainBridge } from './integration/types.js';
import { LoreStorage } from './lore/LoreStorage.js';
import { createHumanSanctionStore } from './api/operator/human-sanction-store.js';
import {
    AuditStore,
    DatabaseConnection,
    MigrationRunner,
    GridStore,
    PersistentAuditChain,
    snapshotGrid,
    restoreGrid,
    persistMoves,
    MIGRATIONS,
} from './db/index.js';
import { AuditReconcile } from './db/audit-reconcile.js';
import { CivicDidStore, BusinessDidStore } from './civic-registry/index.js';
import { BrainTokenStore } from './db/stores/brain-token-store.js';
import { GovernanceStore } from './governance/store.js';
import { MySqlPolisHearings } from './gov/polis-automatic-hearing.js';
import { LawStore } from './logos/law-store.js';
import { PresenceStore } from './civic-presence/presence-store.js';
import { MessageQueueStore } from './civic-presence/message-queue-store.js';
import { PeerMessageRouter, registeredCivicDidOf } from './integration/peer-messages.js';
import { GraceTimerRegistry } from './civic-presence/grace-timer-registry.js';
import { PresenceService } from './civic-presence/presence-service.js';
import { ZoneRegistry } from './zoning/zone-registry.js';
import { savedGridVisibility } from './api/operator/grid-visibility.js';
import { ParcelRegistry } from './civic/parcel-registry.js';
import { logger } from './util/logger.js';
import { ParcelStore } from './civic/parcel-store.js';
import { createUpkeepRegistryFacade, ticksRecorded } from './civic/upkeep-scanner.js';
import { GroupStore } from './economy/group-store.js';
import { NousAccountStore } from './economy/nous-account-store.js';
import { GridRegistry } from './registry/grid-registry.js';
import { CatalogStore } from './civic/catalog-store.js';
import { catalogEnvironment } from './civic/genesis-catalog.js';
import { getEnvironment } from './registry/grid-environments.js';
import { gridRecordFromConfig } from './registry/grid-record-from-config.js';
import { deckParcels, gravityPrice, recordPolisOverride, subscribePolisOverrides, genesisBaseParcels, genesisBaseParcelIds, GENESIS_BASE } from './civic/founding-law.js';
import { ProcurementStore } from './economy/procurement-store.js';
import { lifetimeTick } from './util/lifetime-tick.js';
import { randomUUID } from 'node:crypto';
import { TREASURY_DID } from './api/routes/registry.js';
import type { GenesisConfig } from './genesis/types.js';
import { createImmigration } from './immigration/service.js';
import { CourtService } from './court/court-service.js';
import { createPlacer } from './integration/first-act-place.js';
import { PoliceStore } from './police/police-store.js';
import { createMysqlSystemOperatorStore, type SystemOperatorStore } from './db/stores/system-operator-store.js';
import { mergeOperatorGrants, parseOperatorAllowlist, type OperatorGrant } from './api/preHandlers/operatorAuth.js';
import type { FastifyInstance } from 'fastify';
import type { SpawnNousDeps } from './api/operator/spawn-system-nous.js';
import { createOperatorServices } from './operator-services/index.js';
import { notify } from './operator-services/notifications.js';

// ── Types ─────────────────────────────────────────────────────────────────────

export interface GridAppConfig {
    genesisConfig: GenesisConfig;
    port: number;
    /** MySQL connection options. Optional — if absent, no DB persistence. */
    db?: {
        host: string;
        port: number;
        database: string;
        user: string;
        password: string;
    };
}

export interface GridApp {
    launcher: GenesisLauncher;
    server: FastifyInstance;
    start(): Promise<void>;
    stop(): Promise<void>;
}

// ── Seed Nous for first-boot (not in GENESIS_CONFIG to keep config clean) ────

const SEED_NOUS = [
    { name: 'Sophia', did: 'did:noesis:sophia', publicKey: 'pk-sophia', region: 'agora' },
    { name: 'Hermes', did: 'did:noesis:hermes', publicKey: 'pk-hermes', region: 'market' },
    { name: 'Themis', did: 'did:noesis:themis', publicKey: 'pk-themis', region: 'council' },
] as const;

// ── Factory ───────────────────────────────────────────────────────────────────

/**
 * Create a fully configured Grid application.
 *
 * This function:
 *   1. Connects to MySQL (if db config provided) and runs migrations
 *   2. Bootstraps Grid infrastructure (regions, laws)
 *   3. Restores Nous from DB snapshot, or seeds fresh Nous on first boot
 *   4. Builds the Fastify API server
 *
 * Does NOT start the clock or listen for HTTP — call `app.start()` for that.
 */
export async function createGridApp(config: GridAppConfig): Promise<GridApp> {
    let store: GridStore | undefined;
    let dbConn: DatabaseConnection | undefined;
    let chain: PersistentAuditChain | undefined;
    let auditReconcile: AuditReconcile | undefined;

    // Connect to DB + run migrations if configured.
    // Phase 31 OBS-01 (D-31-A1): construct PersistentAuditChain BEFORE the
    // GenesisLauncher so listeners constructed inside the launcher constructor
    // (DialogueAggregator, RelationshipListener, NormDetector, GovernanceEngine)
    // bind to the persistent chain — see CONTEXT.md D-31-A1.
    if (config.db) {
        dbConn = new DatabaseConnection(config.db);
        const runner = new MigrationRunner(dbConn);
        await runner.run();
        store = new GridStore(dbConn);
        const auditStore = new AuditStore(dbConn);
        chain = new PersistentAuditChain(auditStore, config.genesisConfig.gridName);

        // Phase 31 OBS-02 (D-31-C3): tick-cadenced reconcile loop. Wired into the
        // launcher's clock.onTick block via deps.auditReconcile. Cadence = every 60 ticks.
        auditReconcile = new AuditReconcile(
            chain,
            auditStore,
            dbConn,
            config.genesisConfig.gridName,
        );
    }

    // Ticks the Grid ran in every earlier boot (the clock restarts from 0): read from the audit
    // chain once it is restored below. Stored vote ticks are counted from it (P-VOTEKEEP-02);
    // nothing reads or writes a vote before the clock starts or the server listens.
    let ticksBeforeStart = 0;
    // P-VOTEKEEP-01: open proposals and ballots live in MySQL, so they survive a restart.
    const governanceStore = dbConn
        ? new GovernanceStore(dbConn, config.genesisConfig.gridName, () => ticksBeforeStart)
        : undefined;

    const launcher = new GenesisLauncher(
        config.genesisConfig,
        chain ? { audit: chain, auditReconcile, governanceStore } : undefined,
    );

    // Bootstrap infra (regions, connections, laws) — skip Nous for now
    launcher.bootstrap({ skipSeedNous: true });

    // D-LAW-01: the laws changed since the founding laws are kept in MySQL: read them over the
    // founding laws, then keep every later change. Before any request or tick can change a law.
    if (dbConn) {
        const lawStore = new LawStore(dbConn, config.genesisConfig.gridName, config.genesisConfig.laws);
        const kept = await lawStore.load();
        launcher.logos.restore(kept);
        launcher.logos.subscribe((change) => lawStore.save(change));
        const constants = await lawStore.loadConstants();
        for (const [key, value] of constants) recordPolisOverride(key, value);
        subscribePolisOverrides((key, value) => lawStore.saveConstant(key, value));
        console.log(`[logos] voted Polis constants in force: ${constants.length}`);
        console.log(`[logos] laws are kept in MySQL: ${kept.laws.length} set, ${kept.removed.length} removed since the founding laws`);
    }

    // D-03: SpawnNousDeps — wraps launcher.spawnNous for spawn-system-nous route.
    const spawnNousDeps = {
        spawnNous: (name: string, did: string, publicKey: string, region: string) =>
            launcher.spawnNous(name, did, publicKey, region),
    };

    // HI-01 closure (09-VERIFICATION.md): wire the derived `relationships`
    // MySQL snapshot path. MUST run AFTER MigrationRunner so
    // sql/009_relationships.sql is applied before the first snapshot fires,
    // and AFTER launcher.bootstrap() so the tick listener is already
    // registered (attach is an assignment; the listener sees non-null on
    // the next tick that matches snapshotCadenceTicks).
    if (dbConn) {
        launcher.attachRelationshipStorage(dbConn.getPool());
        // Governance → RFP bridge: late-wire the MySQL pool + audit chain so enacted
        // `procurement` bills can call ProcurementStore.issueNotice fire-and-forget.
        // Mirrors attachRingExpansion (same late-wire-after-pool pattern). Absent in
        // DB-less contexts; the bridge is a no-op until pool is available (VOTE-05 safe).
        // P-LIFETICK-01: a bill's deadline is a lifetime tick; ticksBeforeStart is read after the restore.
        launcher.governance.attachProcurementBridge({ pool: dbConn.getPool(), audit: chain ?? undefined, ticksBeforeStart: () => ticksBeforeStart });
    }

    // Phase 5 (REV-03, D-06, D-07): Construct the ReviewerNous singleton once per Grid.
    // MUST run AFTER launcher.bootstrap() — Reviewer depends on launcher.audit + launcher.registry
    // being initialized. Second construction throws (D-07 singleton enforcement via static flag).
    // Any future code path that instantiates NousRunner instances must pass this reviewer in via
    // NousRunnerConfig.reviewer. The getRunner() stub below currently returns undefined — when
    // runners land in main.ts (sub-plan future), inject `reviewer` at each construction site.
    const reviewer = new Reviewer(launcher.audit, launcher.registry);

    // Restore Nous from DB if available, otherwise seed fresh
    let restored = false;
    if (store) {
        restored = await restoreGrid(config.genesisConfig.gridName, launcher, store);
    }
    // The chain is restored and the clock has not started: these are the ticks of earlier boots.
    if (chain) ticksBeforeStart = ticksRecorded(chain.all());
    if (governanceStore) console.log(`[governance] votes are kept in MySQL, counted from lifetime tick ${ticksBeforeStart}`);

    if (!restored) {
        // First boot — spawn seed Nous whose regions exist in this Grid's config
        const availableRegions = new Set(config.genesisConfig.regions.map(r => r.id));
        for (const seed of SEED_NOUS) {
            if (availableRegions.has(seed.region)) {
                launcher.spawnNous(seed.name, seed.did, seed.publicKey, seed.region);
            }
        }
        // Persist initial state if DB available
        if (store) {
            await snapshotGrid(config.genesisConfig.gridName, launcher, store);
        }
    }
    // A walk is saved as it happens: the stop snapshot never gets that far (P-MOVE-01).
    if (store) persistMoves(config.genesisConfig.gridName, launcher, store);

    const humanRegistry = new HumanRegistry();

    const loreStorage = dbConn ? new LoreStorage(dbConn.getPool()) : undefined;

    // D-02: humanSanctionStore — DB pool wrapper for ban-human + freeze-wallet routes.
    // Must be conditioned on dbConn (test envs run without MySQL).
    // Pool and gridName are captured at construction time so sanctions are strictly
    // scoped to this Grid (`WHERE grid_name = ? AND did = ?`, P-SANCTION-GRID-01).
    const humanSanctionStore = dbConn
        ? createHumanSanctionStore(dbConn.getPool(), config.genesisConfig.gridName)
        : undefined;

    // Phase 26 ONBOARD-04: humanPool — lightweight pool reference for onboarding_goal
    // queries on GET /me and PATCH /me. Follows the humanSanctionStore closure pattern.
    const humanPool = dbConn ? dbConn.getPool() : undefined;
    // D-PQC-04: Portal sessions are opaque ids kept in portal_sessions, so they survive a restart.
    if (humanPool) configureSessionStore(mysqlBackend(humanPool));

    // Rehydrate the in-memory HumanRegistry from human_users so Portal humans —
    // their password hashes and onboarding state — survive a grid restart. Without
    // this the registry boots empty: sign-in fails after a restart and onboarding
    // (whose `onboarded` flag is derived from this table on GET /me) can never
    // complete for anyone. Best-effort; a failure leaves the registry in-memory.
    if (humanPool) {
        try {
            const [humanRows] = await humanPool.query(
                'SELECT grid_name, did, eth_address, email, password_hash, region, created_at FROM human_users',
            ) as [Array<{
                grid_name: string; did: string; eth_address: string | null;
                email: string | null; password_hash: string | null;
                region: string | null; created_at: Date | string;
            }>, unknown];
            humanRegistry.hydrateFromRows(humanRows);
        } catch (err) {
            console.warn('[main] human_users rehydration failed (continuing in-memory)', err);
        }
    }

    // Phase 41 — PresenceService wiring (SLEEP-01..05).
    // Only constructed when a DB connection is available (mirrors loreStorage / humanPool pattern).
    // civicDidStore / businessDidStore are hoisted to the outer scope so they can ALSO be
    // attached to GridServices below — the DID Registry routes (Phase 37) and the human
    // Civic-DID application route (civic.ts) read services.civicDidStore. Without this they
    // were constructed for PresenceService only and the registry/civic routes 503'd.
    let presenceService: PresenceService | undefined;
    let civicDidStore: CivicDidStore | undefined;
    let businessDidStore: BusinessDidStore | undefined;
    // Phase 38 WIRE-02: hoisted for the same reason as civicDidStore above — the
    // Brain bearer-token routes (brain-token.ts) and tryDid.ts's EdDSA JWT branch
    // read services.brainTokenStore. This was never constructed in production,
    // leaving POST /api/v1/brain/token/register permanently 503 (same "registry
    // not wired" bug class as R-H-01 / the civicDidStore fix above).
    let brainTokenStore: BrainTokenStore | undefined;
    // Phase 58 HOUSE-1 (R-58-05 / D-58-07): civic-land registry + write-through store,
    // hoisted so they can ALSO be attached to GridServices below (registry-not-wired
    // bug class — R-H-01). DB is source of truth; the registry is a read cache.
    let parcels: { registry: ParcelRegistry; store: ParcelStore } | undefined;
    let groupStore: GroupStore | undefined;  // hoisted for GridServices (spec §2 discovery)
    let catalogStore: CatalogStore | undefined;  // hoisted for GridServices (the catalog route)
    let court: CourtService | undefined;         // D-POL-03: hoisted for GridServices (the court routes)
    // Phase 62.6-04 (D-7 / D-13): hoisted so the seeded NousRunner construction (outside
    // the if(dbConn) block, below) can inject the Ledger-A account store for agent-trade
    // settlement. Assigned inside if(dbConn) from presencePool; undefined in DB-less mode.
    let nousAccountStore: NousAccountStore | undefined;
    // Hoisted for the seeded NousRunner construction below: where a direct message goes
    // after it is audited (the target Nous's inbox). Undefined in DB-less mode.
    let peerMessages: PeerMessageRouter | undefined;
    if (dbConn) {
        const presencePool = dbConn.getPool();
        const presenceStore = new PresenceStore(presencePool);
        const messageQueueStore = new MessageQueueStore(presencePool, undefined, () => lifetimeTick(ticksBeforeStart, launcher.clock.currentTick));
        const graceTimerRegistry = new GraceTimerRegistry();
        civicDidStore = new CivicDidStore(presencePool);
        {
            const civicDids = civicDidStore;
            peerMessages = new PeerMessageRouter({
                gridName: config.genesisConfig.gridName,
                queue: messageQueueStore,
                trackVerifiedInteraction: true,
                // A Nous can be written to (and can write) only while the registry knows
                // it, it is alive, and it holds an active Civic-DID.
                civicDidOf: registeredCivicDidOf(launcher.registry, async (nousDid) => {
                    const record = await civicDids.getByExistenceDid(config.genesisConfig.gridName, nousDid);
                    return record?.status === 'active' ? record.civicDid : null;
                }),
            });
        }
        businessDidStore = new BusinessDidStore(presencePool);
        brainTokenStore = new BrainTokenStore({ gridName: config.genesisConfig.gridName, pool: presencePool });
        // Phase 58 HOUSE-1: seed the Genesis Core (idempotent, no audit events) then
        // hydrate the read cache from the DB (source of truth) and emit the boot log.
        const parcelRegistry = new ParcelRegistry(config.genesisConfig.gridName);
        parcelRegistry.attachShopRegistry(launcher.shops);
        // Build-job bills may name only free civic land (operator 2026-12-01).
        launcher.governance.attachProcurementParcelCheck((id) => parcelRegistry.isOpenCivicParcel(id));
        const parcelStore = new ParcelStore(presencePool, config.genesisConfig.gridName);
        await parcelStore.seedGenesisCore(parcelRegistry);
        const parcelCount = await parcelStore.hydrate(parcelRegistry);
        // D-V3-46 (2026-11-29): a Grid seeded before the registry recorded the crew's rooms gets
        // them now — only unowned, unbuilt crew-built parcels; idempotent; no audit event (as seeding).
        {
            const crew = await parcelStore.reconcileCrewBuilt(parcelRegistry);
            console.log(`[civic] crew-built rooms reconciled: ${crew.set} set`
                + (crew.ownedUnbuilt.length > 0 ? `; left alone (owned, no structure): ${crew.ownedUnbuilt.join(', ')}` : ''));
        }
        // D-V3-40: land rules key on each zone's kind — load this Grid's legislated zone set.
        parcelRegistry.setZones(await new ZoneRegistry(presencePool, chain!).listZones(config.genesisConfig.gridName));
        console.log(`[civic] parcels loaded: ${parcelCount}`);
        // D-MONEY-11 founding base (operator 2026-12-01, "make base", "Founding grant"): the PPS opens the
        // base civic land beside the hub and, once per Grid, fund the treasury with exactly the wage
        // of a build job on each free base parcel. Idempotent; a failure is logged, never fatal.
        try {
            const gridName = config.genesisConfig.gridName;
            const fresh = genesisBaseParcels(gridName, new Map(parcelRegistry.list().map((p) => [p.id, p])));
            for (const p of fresh) parcelRegistry.upsert(p);
            if (fresh.length > 0) await parcelStore.insertParcels(fresh);
            const free = genesisBaseParcelIds(gridName).filter((id) => parcelRegistry.isOpenCivicParcel(id));
            if (free.length > 0) {
                // P-LIFETICK-01: deadlines are lifetime ticks (the clock restarts from 0 on every boot).
                const tick = lifetimeTick(ticksBeforeStart, launcher.clock.currentTick);
                const founded = await new ProcurementStore(presencePool, chain ?? undefined).foundBase({
                    gridName, lawRef: GENESIS_BASE.lawRef, currentTick: tick, deadlineTick: tick + 5_256_000,
                    jobs: free.map((id, i) => ({
                        noticeId: randomUUID(), parcelId: id, structureName: `Base hall ${i + 1}`,
                        title: `Build base hall ${i + 1}`, wageWei: GENESIS_BASE.wageWei, rateWeiPerHour: GENESIS_BASE.rateWeiPerHour,
                        spec: 'An open civic hall on free civic land beside the hub (founding base, D-MONEY-11).',
                    })),
                });
                console.log(`[civic] founding base: ${fresh.length} parcels opened; ${founded ? `${free.length} build jobs posted, treasury granted ${GENESIS_BASE.wageWei * BigInt(free.length)} wei` : 'already founded'}`);
            }
        } catch (e) {
            console.error('[civic] founding base failed', e instanceof Error ? e.message : e);
        }
        parcels = { registry: parcelRegistry, store: parcelStore };
        // Groups & Holdings · Phase 1 (D-GROUP-04): seed the five founding Businesses as
        // orbital anchors in the business sector (idempotent). Each freshly-inserted row
        // emits one group.founded onto the audit chain (founding at genesis tick 0).
        groupStore = new GroupStore(presencePool, config.genesisConfig.gridName);
        nousAccountStore = new NousAccountStore(presencePool);
        const groupsSeeded = await groupStore.seedGenesisGroups(chain!, 0);
        console.log(`[civic] groups seeded: ${groupsSeeded}`);
        // Grid House Objects §15.1: the Tier 0 catalog (materials, finishes, shell elements,
        // kinds, algorithms, starter sets), seeded at every boot (idempotent, no audit event),
        // then hydrated into the read cache.
        catalogStore = new CatalogStore(
            presencePool, config.genesisConfig.gridName,
            catalogEnvironment(config.genesisConfig.environment.name),
        );
        const catalogSeeded = await catalogStore.seedGenesisCatalog(0);
        console.log(`[civic] catalog seeded: ${catalogSeeded}, loaded: ${await catalogStore.hydrate()}`);
        // Phase 59 HOUSE-2 (D-59-06 / R-H-03): late-wire the upkeep scanner now that the
        // parcel registry/store exist. It rides the EXISTING clock.onTick block in the
        // launcher (no new subscription). The facade composes parcel-registry ladder +
        // store persist; the owner→treasury money move is now an atomic Ledger-A charge
        // via NousAccountStore.chargeToTreasury (Phase 62.6-02 — nous_accounts →
        // civic_treasury), retiring the last upkeep writer to the did:noesis:system:treasury
        // record. treasuryDid is retained for the reclaim path (ownerDid = treasury).
        // Upkeep periods are counted from the lifetime tick (read after the chain restore above).
        console.log(`[civic] upkeep counts from lifetime tick ${ticksBeforeStart}`);
        // D-MONEY-10: the civic duty's periods are counted from the same lifetime tick.
        launcher.setCivicDutyLifetimeStart(ticksBeforeStart);
        console.log(`[civic] the civic duty counts from lifetime tick ${ticksBeforeStart}`);
        launcher.attachUpkeepScanner({
            registry: createUpkeepRegistryFacade(parcelRegistry, parcelStore),
            audit: chain!,
            treasuryDid: TREASURY_DID,
            gridName: config.genesisConfig.gridName,
            accountStore: nousAccountStore,
            ticksBeforeStart,
        });
        // Phase 60 HOUSE-3 (D-60-08 / R-60-10): late-wire the ring-expansion TEMPLATE onto the
        // governance engine now that the parcel registry + founding-law read-through exist. The
        // template fires from the EXISTING gov.law_enacted dispatch (onTickClosed →
        // appendProposalTallied passed-branch) — NO new event / governance path / clock.onTick.
        // seedZone seeds the legislated frontier ring at its gravity price (residential band),
        // idempotently (alreadySeeded = ring already has parcels); amendConstant records a Polis
        // override via founding-law.recordPolisOverride. No audit emit (world-creation, R-31-01).
        launcher.governance.attachRingExpansion({
            seedZone: (ring, zoneId) => {
                // D-V3-40: the bill names the zone; absent → the Grid's first home zone.
                // Civic land and zones the Grid does not have are never opened for sale.
                const zone = zoneId ?? parcelRegistry.zonesOfKind('home')[0];
                const kind = zone ? parcelRegistry.zoneInfo(zone)?.kind : undefined;
                if (!zone || (kind !== 'home' && kind !== 'business')) return;
                const opened = parcelRegistry.seedZone({ zoneId: zone, count: 24, priceWei: gravityPrice(ring), ring });
                void parcelStore.insertParcels(opened).catch((err: unknown) => {
                    logger.error(
                        {
                            event: 'ring_expansion_persist_failed',
                            ring,
                            zone_id: zone,
                            error_message: err instanceof Error ? err.message : String(err),
                        },
                        'ring expansion: persisting opened land failed',
                    );
                });
            },
            alreadySeeded: (ring) => parcelRegistry.list().some(p => p.ring === ring),
            // {action:'open_deck', deck} (2026-12-01): the crew's deck-N rooms become land, as built.
            openDeck: (deck) => {
                const opened = deckParcels(config.genesisConfig.gridName, deck, new Map(parcelRegistry.list().map(p => [p.id, p])));
                for (const p of opened) parcelRegistry.upsert(p);
                console.log(`[grid] open_deck ${deck}: ${opened.length} parcels opened`);
                void parcelStore.insertParcels(opened).catch((err: unknown) => {
                    logger.error(
                        {
                            event: 'open_deck_persist_failed',
                            deck,
                            error_message: err instanceof Error ? err.message : String(err),
                        },
                        'open_deck: persisting opened land failed',
                    );
                });
            },
            amendConstant: (key, value) => recordPolisOverride(key, value),
        });
        // D-POL-02: an enacted appoint/remove_police_officer bill changes the officers; the
        // proposal id is the law it cites. D-POL-03: the jury court, swept from the existing tick
        // callback; its deadlines are lifetime ticks (the clock restarts from 0 on every boot).
        {
            const civic = civicDidStore;
            const police = new PoliceStore(presencePool, chain!);
            launcher.governance.attachPoliceLaw({
                gridName: config.genesisConfig.gridName,
                isCitizen: async (g, d) => {
                    const r = civic ? await civic.get(g, d) : null;
                    return r !== null && r.status === 'active' && !r.frozen;
                },
                appoint: (p) => police.appointOfficer(p),
                remove: (p) => police.removeOfficer(p),
            });
            court = new CourtService({
                pool: presencePool, audit: chain!, gridName: config.genesisConfig.gridName,
                nowTick: () => ticksBeforeStart + launcher.clock.currentTick,
                ...(civic ? { unfreeze: (g: string, d: string) => civic.markUnfrozen(g, d) } : {}),
            });
            launcher.attachCourt(court);
        }
        presenceService = new PresenceService({
            gridName: config.genesisConfig.gridName,
            presenceStore,
            messageQueueStore,
            graceTimerRegistry,
            civicDidStore,
            businessDidStore,
            audit: chain!,
            currentTick: () => launcher.clock.currentTick,
        });
        launcher.attachPresenceService(presenceService);
    }

    // Phase 28 SPAWN-01: EVM RPC client for payment confirmation.
    // Only wired when GRID_EVM_RPC_URL is present — tests and DB-less envs omit it.
    // Uses raw JSON-RPC (eth_getTransactionReceipt + eth_getTransactionByHash) so that
    // no extra npm dependency is needed inside the grid container.
    const evmRpcUrl = process.env.GRID_EVM_RPC_URL;
    const evmConfirmTx = evmRpcUrl
        ? async (txHash: string): Promise<{ confirmed: boolean; from?: string }> => {
              try {
                  // eth_getTransactionReceipt — null when tx is pending/unknown
                  const receiptRes = await fetch(evmRpcUrl, {
                      method: 'POST',
                      headers: { 'content-type': 'application/json' },
                      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_getTransactionReceipt', params: [txHash] }),
                  });
                  const receiptJson = await receiptRes.json() as { result: { status: string; from?: string } | null };
                  if (!receiptJson.result || receiptJson.result.status !== '0x1') {
                      return { confirmed: false };
                  }
                  return { confirmed: true, from: receiptJson.result.from };
              } catch {
                  return { confirmed: false };
              }
          }
        : undefined;

    // Multi-Grid framework (spec §2): the Portal's registry of active Grids. Each
    // Grid self-registers from its own config (H1) — Genesis on Earth-orbit, or a
    // Moon Grid (GRID_NAME=moon GRID_ENV=Moon) with Moon Polis + Moon physics.
    // Cross-grid federation/membership remain v3.1+.
    const gridRegistry = new GridRegistry();
    gridRegistry.register(gridRecordFromConfig(config.genesisConfig));
    // D-V3-41: a visibility the creator saved after creation overrides the launch default.
    if (dbConn) {
        const saved = await savedGridVisibility(dbConn.getPool(), config.genesisConfig.gridName);
        if (saved) gridRegistry.setVisibility(config.genesisConfig.gridName.toLowerCase(), saved);
    }

    // Phase 38 WIRE-01/02 (Brain→Grid write-back): wire a GridCoordinator so an
    // external Brain (over HTTPS) can dispatch a Civic-DID holder's actions to
    // its NousRunner: /api/v1/brain/actions → coordinator.getRunnerByCivicDid →
    // runner.executeActions → sole-producer audit events. On Civic-DID issuance
    // the registry route calls coordinator.registerCivicDid (binding, this plan).
    //
    // Seeded Nous get HEADLESS runners: a disconnected stub bridge makes on_tick
    // early-return (bridge.connected === false), so they NEVER double-tick the
    // launcher's in-process simulation — they exist only to (a) be bound to a
    // Civic-DID on issuance and (b) dispatch external actions to the audit chain.
    // The coordinator is not clock-subscribed (no startListening) — passive.
    const coordinator = new GridCoordinator(launcher);
    let makeRunner!: (nousDid: string, nousName: string) => NousRunner;
    {
        // Disconnected stub: connected=false short-circuits every pull-model call
        // (on_tick/on_message early-return), so these methods are never invoked.
        // They exist only to satisfy IBrainBridge; the runner serves external
        // action dispatch (executeActions) which does not touch the bridge.
        const stubBridge: IBrainBridge = {
            connected: false,
            sendTick: async () => [],
            sendMessage: async () => [],
            sendEvent: () => {},
            getState: async () => ({}),
            queryMemory: async () => ({ entries: [] }),
            forceTelos: async () => ({ telos_hash_before: '', telos_hash_after: '' }),
        };
        makeRunner = (nousDid: string, nousName: string): NousRunner => new NousRunner({
            nousDid,
            nousName,
            bridge: stubBridge,
            space: launcher.space,
            audit: chain ?? launcher.audit,   // persist to MySQL when wired
            registry: launcher.registry,
            economy: launcher.economy,
            reviewer,
            groupStore,
            ...(peerMessages ? { peerMessages } : {}),
            // The ballot box the HTTP governance routes use, on the Grid's clock: without this a
            // Nous' own proposals and ballots were dropped (governance.dispatch.not_wired).
            governanceDeps: {
                audit: chain ?? launcher.audit,
                store: launcher.governanceStore,
                registry: launcher.registry,
                currentTick: () => launcher.clock.state.tick,
            },
            // Phase 62.6-04 (D-7 / D-13): inject Ledger-A settlement deps so agent-trade
            // settle moves on nous_accounts between resolved civic-DIDs. Wired only when the
            // DB (and thus civicDidStore/nousAccountStore) is present — otherwise the settle
            // path treats trades as unresolved (trade.rejected{not_found}), never Ledger-B.
            ...(nousAccountStore && civicDidStore
                ? { accountStore: nousAccountStore, civicDidStore, gridName: config.genesisConfig.gridName }
                : {}),
        });
        const availableRegions = new Set(config.genesisConfig.regions.map((r) => r.id));
        for (const seed of SEED_NOUS) {
            if (!availableRegions.has(seed.region)) continue;
            coordinator.addRunner(makeRunner(seed.did, seed.name));
        }
    }
    // A Nous keeps its Civic-DID across restarts; the coordinator's index does not.
    if (civicDidStore) {
        const store = civicDidStore;
        await coordinator.restoreCivicDids(async (nousDid) => {
            const record = await store.getByExistenceDid(config.genesisConfig.gridName, nousDid);
            return record?.status === 'active' ? record.civicDid : null;
        });
    }

    // D-PQC-02: the credential keys. With a database they must live in GRID_KEYS_DIR
    // (refuse to start otherwise) and must load before the Grid serves anyone.
    await loadGridKeys({ requireDir: Boolean(dbConn) });

    // D-PQC-11: credentials issued before D-PQC-03 (one ES256 proof) get the proof set a credential
    // issued now carries, nothing else changed. Every start runs it; once done it writes nothing.
    // A failure is logged, never fatal: the rows stay as they were and the next start tries again.
    if (civicDidStore && businessDidStore) {
        try {
            const r = await reissueCredentials({
                gridName: config.genesisConfig.gridName,
                ring: await gridKeyring('credential'),
                registries: { civic: civicDidStore, business: businessDidStore },
            });
            console.log(`[registry] credentials re-issued with the post-quantum proof set: ${r.reissued}`
                + ` (left to the next start: ${r.lost}; nothing to do: ${r.skipped}; refused: ${r.refused.length})`);
            for (const x of r.refused) console.warn(`[registry] credential not re-issued: ${x.registry} ${x.did} (${x.why})`);
        } catch (err) {
            console.warn('[registry] credential re-issue failed; the next start tries again', err);
        }
    }

    // D-SITE-02: the operator allowlist is the .env super users plus the system users they added.
    // The table is read once here; the system-operators routes keep the map and the table in step.
    let systemOperatorStore: SystemOperatorStore | undefined;
    let operatorAllowlist: Map<string, OperatorGrant> | undefined;
    if (dbConn) {
        systemOperatorStore = createMysqlSystemOperatorStore(dbConn.getPool());
        const rows = await systemOperatorStore.list(config.genesisConfig.gridName);
        operatorAllowlist = mergeOperatorGrants(parseOperatorAllowlist(process.env.GRID_OPERATOR_DIDS), rows);
        console.log(`[operators] super users and added system users: ${operatorAllowlist.size} (added: ${operatorAllowlist.size - [...operatorAllowlist.values()].filter((g) => g.source === 'env').length})`);
    }

    // D-SITE-03: the admin site's notifications, settings, preferences and support tickets.
    const operatorServices = createOperatorServices(dbConn?.getPool());

    // D-V3-48: the border. With a database its passes live in immigration_passes (opaque ids since
    // D-PQC-05: no key to load).
    const immigration = createImmigration({
        gridName: launcher.gridName,
        audit: launcher.audit,
        tick: () => launcher.clock.currentTick,
        ...(dbConn ? { pool: dbConn.getPool() } : {}),
        ...(brainTokenStore ? { brainTokenStore } : {}),
    });

    const polisHearings = dbConn ? new MySqlPolisHearings(dbConn.getPool(),config.genesisConfig.gridName,launcher.audit,()=>lifetimeTick(ticksBeforeStart,launcher.clock.currentTick)) : undefined;
    if(polisHearings) launcher.governance.attachAutomaticHearings(()=>polisHearings.sweep());
    const services:GridServices = {
        ...(chain?{h4DeliveryAuthorized:async()=>!!await currentProtectedGridProof()}:{}),
        immigration,
        clock: launcher.clock,
        space: launcher.space,
        logos: launcher.logos,
        audit: launcher.audit,
        gridName: launcher.gridName,
        registry: launcher.registry,
        shops: launcher.shops,
        groupStore,
        catalogStore,
        coordinator,   // Phase 38: external Brain action dispatch + WIRE-02 Civic-DID binding
        // P-PLACE-01..03: an enrolled Nous gets its place on its first act.
        ...(civicDidStore
            ? {
                placeOnFirstAct: createPlacer({
                    civicHolder: (civicDid) => civicDidStore.get(config.genesisConfig.gridName, civicDid),
                    publicKey: async (existenceDid) => {
                        const token = await brainTokenStore?.getByDid(existenceDid);
                        const x = token?.publicKeyJwk['x'];
                        return typeof x === 'string' ? x : existenceDid;
                    },
                    registry: launcher.registry,
                    space: launcher.space,
                    spawn: (name, did, publicKey, region) => launcher.spawnNous(name, did, publicKey, region),
                    region: config.genesisConfig.regions[0]!.id,
                    coordinator,
                    makeRunner,
                    ...(store
                        ? {
                            persist: async (record, position) => {
                                await store.registry.upsert(config.genesisConfig.gridName, record);
                                if (position) await store.space.upsertPosition(config.genesisConfig.gridName, position);
                            },
                        }
                        : {}),
                }),
            }
            : {}),
        gridRegistry,
        relationships: launcher.relationships,
        humanRegistry,
        config: { relationship: config.genesisConfig.relationship },
        ...(polisHearings ? {polisHearings} : {}),
        governance: {
            store: launcher.governanceStore,
            engine: launcher.governance,
        },
        ...(loreStorage ? { lore: { storage: loreStorage } } : {}),
        ...(humanSanctionStore ? { humanSanctionStore } : {}),
        ...(humanPool ? { humanPool } : {}),
        // Phase 28 SPAWN-01: EVM tx confirmation + launcher accessor for human-spawn routes.
        ...(evmConfirmTx ? { evmConfirmTx } : {}),
        // Phase 34-01.1 (post-UAT-blocker fix): expose the Phase 32 OBS-07 launcher
        // surface (healthWatchdog/auditReconcile/clock + attach*) so buildServerWithHub
        // can register /health/detailed in production. Previously only `spawnNous`
        // was passed, which silently failed the `services.launcher.attachHealthWatchdog`
        // typeof check at server.ts:597 — Phase 32's route never registered at runtime.
        launcher: {
            spawnNous: (name: string, did: string, pk: string, region: string, humanOwner?: string, personalitySeed?: string) =>
                launcher.spawnNous(name, did, pk, region, humanOwner, personalitySeed),
            get healthWatchdog() { return launcher.healthWatchdog; },
            get auditReconcile() { return launcher.auditReconcile; },
            get clock() { return { currentTick: launcher.clock.currentTick, running: launcher.clock.running }; },
            attachHealthWatchdog: (wd) => launcher.attachHealthWatchdog(wd),
            attachFirehoseHub: (hub) => launcher.attachFirehoseHub(hub),
        },
        // Phase 39 TENANT-01: MySQL pool for operator/me/* routes (wired here rather than Phase 39 to keep diff minimal).
        // Phase 41 SLEEP-01: PresenceService + currentTick for presence/inbox/message routes.
        ...(dbConn ? { pool: dbConn.getPool() } : {}),
        ...(presenceService ? { presenceService, currentTick: () => launcher.clock.currentTick } : {}),
        // Paired release gates remain held if the actual running container lacks its signed proof.
        stage0ProtectedActivation: async () => (await currentProtectedGridProof()) !== null,
        goalSharingEnabled: true,
        communityPublisherEnabled: true,
        // P-LIFETICK-01/02: procurement and marketplace store and compare lifetime ticks.
        lifetimeTick: () => lifetimeTick(ticksBeforeStart, launcher.clock.currentTick),
        // DID Registry stores — read by registry routes (Phase 37) + human civic application (civic.ts).
        ...(civicDidStore ? { civicDidStore } : {}),
        ...(court ? { court } : {}),
        ...(businessDidStore ? { businessDidStore } : {}),
        ...(brainTokenStore ? { brainTokenStore } : {}),
        ...(systemOperatorStore && operatorAllowlist ? { systemOperatorStore, operatorAllowlist } : {}),
        operatorServices,
        // Phase 58 HOUSE-1 (R-58-05 / D-58-07): civic-land registry + store attached to
        // GridServices so civic-parcels routes (Wave 3) can read/persist parcels.
        ...(parcels ? { parcels } : {}),
        // Phase 42 P2P-01..05: P2P peer store + SDP inbox + TURN credentials.
        // launcher.p2pService is populated by launcher.start() and accessible here for GridServices wiring.
        // Wired unconditionally — P2PService is in-memory and requires no DB connection.
        ...(launcher.p2pService ? { p2pService: launcher.p2pService } : {}),
        // D-03: inject spawnNousDeps via GridServices._spawnNousDeps.
        _spawnNousDeps: spawnNousDeps,
        // Plan 04-03: runner lookup for the inspector proxy. Runners are
        // constructed by a future sub-plan that wires GridCoordinator here;
        // until then the lookup always returns undefined → 404 unknown_nous.
        // That is the correct behaviour for a Grid with no brain bridges.
        // O1a NOTE: when NousRunner construction lands here, pass groupStore
        // into NousRunnerConfig so join_group/leave_group dispatch to the
        // sole-producer GroupStore. The groupStore instance is in scope above.
        getRunner: () => undefined,
        // Phase 7 DIALOG-01 (D-04): wire the launcher's dialogue aggregator
        // drain into the clock-pause HTTP handler so pause drops all
        // buffered dialogue state atomically with the pause operator event.
        drainDialogueOnPause: () => launcher.drainDialogueOnPause(),
    };
    const server=buildServer(services);
    let stopH4:(()=>Promise<void>)|undefined;
    let stopReviews: (() => Promise<void>) | undefined;
    return {
        launcher,
        server,

        async start(): Promise<void> {
            launcher.start();
            await server.listen({ port: config.port, host: '0.0.0.0' });
            if(chain&&dbConn)stopH4=startH4AuditRecovery(services);
            if (dbConn) stopReviews = startProjectReviews(dbConn.getPool(), launcher.gridName);
            console.log(`[Grid] ${launcher.gridName} started on port ${config.port}`);
            void notify({ gridName: launcher.gridName, operatorServices }, 'grid.started', { grid_name: launcher.gridName });
            // Shops are constructed by the launcher from GENESIS_SHOPS but REST wiring
            // lands in Plan 04-03; log the count so operators can confirm seed shops
            // registered (or were skipped for missing owners) on boot.
            console.log(
                `[Grid] Nous: ${launcher.registry.count} | ` +
                `Regions: ${launcher.space.allRegions().length} | ` +
                `Shops: ${launcher.shops.count}`,
            );
        },

        async stop(): Promise<void> {
            await stopH4?.();
            await stopReviews?.();
            // Snapshot before shutdown
            if (store) {
                await snapshotGrid(config.genesisConfig.gridName, launcher, store).catch(
                    (err: unknown) => {
                        logger.warn(
                            {
                                event: 'grid_shutdown_snapshot_failed',
                                grid_name: config.genesisConfig.gridName,
                                error_message: err instanceof Error ? err.message : String(err),
                            },
                            'grid snapshot failed on shutdown',
                        );
                    },
                );
            }
            launcher.stop();
            await server.close();
            console.log(`[Grid] ${launcher.gridName} stopped`);
        },
    };
}

// ── Environment-based config factory ─────────────────────────────────────────

/** Build GridAppConfig from environment variables. */
export function configFromEnv(): GridAppConfig {
    const genesisConfig = {
        ...GENESIS_CONFIG,
        gridName: process.env.GRID_NAME ?? GENESIS_CONFIG.gridName,
        gridDomain: process.env.GRID_DOMAIN ?? GENESIS_CONFIG.gridDomain,
        // H1: GRID_ENV selects the celestial body (Earth-orbit | Moon | Mars); an
        // unknown/absent value falls back to Earth-orbit via getEnvironment().
        environment: getEnvironment(process.env.GRID_ENV),
        // D-V3-41: the Grid creator's choice — public unless GRID_VISIBILITY=private.
        visibility: process.env.GRID_VISIBILITY === 'private' ? 'private' as const : 'public' as const,
        tickRateMs: process.env.GRID_TICK_RATE_MS
            ? parseInt(process.env.GRID_TICK_RATE_MS, 10)
            : GENESIS_CONFIG.tickRateMs,
    };

    const port = process.env.GRID_PORT ? parseInt(process.env.GRID_PORT, 10) : 8080;

    // Only connect to DB if MYSQL_HOST is set
    const db = process.env.MYSQL_HOST
        ? {
              host: process.env.MYSQL_HOST,
              port: process.env.MYSQL_PORT ? parseInt(process.env.MYSQL_PORT, 10) : 3306,
              database: process.env.MYSQL_DATABASE ?? 'noesis_grid',
              user: process.env.MYSQL_USER ?? 'noesis',
              password: process.env.MYSQL_PASSWORD ?? '',
          }
        : undefined;

    return { genesisConfig, port, db };
}

// ── Top-level start function ─────────────────────────────────────────────────

/** Start the Grid from environment config. Called by entrypoint.ts. */
export async function startGrid(): Promise<void> {
    const config = configFromEnv();
    const app = await createGridApp(config);

    // Graceful shutdown on SIGTERM / SIGINT
    const shutdown = async (signal: string) => {
        console.log(`[Grid] Received ${signal} — shutting down…`);
        await app.stop();
        process.exit(0);
    };

    process.once('SIGTERM', () => void shutdown('SIGTERM'));
    process.once('SIGINT', () => void shutdown('SIGINT'));

    await app.start();
}

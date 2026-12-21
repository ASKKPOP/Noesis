/**
 * DB Schema — migration definitions as TypeScript constants.
 *
 * No file I/O required; migrations are embedded in the binary.
 */

export interface Migration {
    version: number;
    name: string;
    up: string;
    down: string;
}

/**
 * D-V3-48 — put every exile already executed on the Portal sanction register (migration v83).
 * Idempotent: re-running it keeps one row per (existence_did, grid_name) and the earliest tick.
 * No ';' inside: the migration runner splits blocks on ';'.
 */
export const PORTAL_EXILE_BACKFILL_SQL = `
            INSERT INTO portal_sanction_register (existence_did, grid_name, kind, recorded_at)
            SELECT src.existence_did, src.grid_name, 'exile', src.recorded_at FROM (
                SELECT x.existence_did, x.grid_name, MIN(x.executed_at_tick) AS recorded_at FROM (
                    SELECT c.existence_did, s.grid_name, s.executed_at_tick
                      FROM police_sanctions s
                      JOIN civic_did_registry c ON c.grid_name = s.grid_name AND c.civic_did = s.accused_civic_did
                     WHERE s.sanction_type = 'exile'
                    UNION ALL
                    SELECT s.accused_civic_did AS existence_did, s.grid_name, s.executed_at_tick
                      FROM police_sanctions s
                     WHERE s.sanction_type = 'exile' AND s.accused_civic_did REGEXP '^did:noesis:(nous|human):'
                ) AS x
                GROUP BY x.existence_did, x.grid_name
            ) AS src
            ON DUPLICATE KEY UPDATE recorded_at = LEAST(portal_sanction_register.recorded_at, src.recorded_at)`;

export const MIGRATIONS: Migration[] = [
    {
        version: 1,
        name: 'create_migrations_table',
        up: `
            CREATE TABLE IF NOT EXISTS grid_migrations (
                version    INT UNSIGNED NOT NULL,
                name       VARCHAR(127) NOT NULL,
                applied_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
                PRIMARY KEY (version)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS grid_migrations`,
    },
    {
        version: 2,
        name: 'create_audit_trail',
        up: `
            CREATE TABLE IF NOT EXISTS audit_trail (
                grid_name  VARCHAR(63)         NOT NULL,
                id         BIGINT UNSIGNED     NOT NULL,
                event_type VARCHAR(63)         NOT NULL,
                actor_did  VARCHAR(255)        NOT NULL,
                target_did VARCHAR(255),
                payload    JSON                NOT NULL,
                prev_hash  VARCHAR(64)         NOT NULL,
                event_hash VARCHAR(64)         NOT NULL,
                created_at BIGINT              NOT NULL,
                PRIMARY KEY (grid_name, id),
                INDEX idx_event_type (grid_name, event_type),
                INDEX idx_actor      (grid_name, actor_did),
                INDEX idx_time       (grid_name, created_at)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS audit_trail`,
    },
    {
        version: 3,
        name: 'create_nous_registry',
        up: `
            CREATE TABLE IF NOT EXISTS nous_registry (
                grid_name        VARCHAR(63)  NOT NULL,
                did              VARCHAR(255) NOT NULL,
                name             VARCHAR(127) NOT NULL,
                nds_address      VARCHAR(255) NOT NULL,
                public_key       VARCHAR(255) NOT NULL,
                human_owner      VARCHAR(255),
                region           VARCHAR(127) NOT NULL,
                lifecycle_phase  VARCHAR(63)  NOT NULL DEFAULT 'spawning',
                reputation       DECIMAL(8,4) NOT NULL DEFAULT 0.0000,
                ousia            BIGINT       NOT NULL DEFAULT 0,
                spawned_at_tick  INT UNSIGNED NOT NULL DEFAULT 0,
                last_active_tick INT UNSIGNED NOT NULL DEFAULT 0,
                status           VARCHAR(63)  NOT NULL DEFAULT 'active',
                PRIMARY KEY (grid_name, did),
                UNIQUE KEY uq_name (grid_name, name)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS nous_registry`,
    },
    {
        version: 4,
        name: 'create_nous_positions',
        up: `
            CREATE TABLE IF NOT EXISTS nous_positions (
                grid_name  VARCHAR(63)  NOT NULL,
                nous_did   VARCHAR(255) NOT NULL,
                region_id  VARCHAR(127) NOT NULL,
                arrived_at BIGINT       NOT NULL,
                PRIMARY KEY (grid_name, nous_did)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS nous_positions`,
    },
    {
        version: 5,
        name: 'create_grid_config',
        up: `
            CREATE TABLE IF NOT EXISTS grid_config (
                grid_name    VARCHAR(63)  NOT NULL,
                config_key   VARCHAR(127) NOT NULL,
                config_value JSON         NOT NULL,
                updated_at   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
                                 ON UPDATE CURRENT_TIMESTAMP(3),
                PRIMARY KEY (grid_name, config_key)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS grid_config`,
    },
    {
        version: 6,
        name: 'governance_proposals + governance_ballots',
        up: `
            CREATE TABLE IF NOT EXISTS governance_proposals (
                grid_name        VARCHAR(63)  NOT NULL,
                proposal_id      VARCHAR(36)  NOT NULL,
                proposer_did     VARCHAR(255) NOT NULL,
                title_hash       VARCHAR(32)  NOT NULL,
                body_text        TEXT         NOT NULL,
                quorum_pct       TINYINT      NOT NULL DEFAULT 50,
                supermajority_pct TINYINT     NOT NULL DEFAULT 67,
                deadline_tick    INT UNSIGNED NOT NULL,
                status           VARCHAR(32)  NOT NULL DEFAULT 'open',
                outcome          VARCHAR(32),
                opened_at_tick   INT UNSIGNED NOT NULL,
                tallied_at_tick  INT UNSIGNED,
                PRIMARY KEY (grid_name, proposal_id),
                INDEX idx_status (grid_name, status)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

            CREATE TABLE IF NOT EXISTS governance_ballots (
                grid_name        VARCHAR(63)  NOT NULL,
                proposal_id      VARCHAR(36)  NOT NULL,
                voter_did        VARCHAR(255) NOT NULL,
                commit_hash      VARCHAR(64)  NOT NULL,
                revealed         TINYINT(1)   NOT NULL DEFAULT 0,
                choice           VARCHAR(16),
                nonce            VARCHAR(32),
                committed_tick   INT UNSIGNED NOT NULL,
                revealed_tick    INT UNSIGNED,
                PRIMARY KEY (grid_name, proposal_id, voter_did),
                INDEX idx_proposal (grid_name, proposal_id)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `
            DROP TABLE IF EXISTS governance_ballots;
            DROP TABLE IF EXISTS governance_proposals
        `,
    },
    {
        version: 7,
        name: 'create_norm_tables',
        up: `
            CREATE TABLE IF NOT EXISTS norm_candidates (
                fingerprint       CHAR(6)      NOT NULL,
                grid_name         VARCHAR(255) NOT NULL,
                participant_dids  TEXT         NOT NULL,
                first_seen_tick   INT          NOT NULL,
                last_updated_tick INT          NOT NULL,
                PRIMARY KEY (fingerprint, grid_name)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

            CREATE TABLE IF NOT EXISTS norm_registry (
                norm_id           VARCHAR(64)  NOT NULL,
                fingerprint       CHAR(6)      NOT NULL,
                crystallized_tick INT          NOT NULL,
                participant_count INT          NOT NULL,
                convergence_type  ENUM('emergent','coincidental') NOT NULL,
                event_hash        VARCHAR(64)  NOT NULL,
                grid_name         VARCHAR(255) NOT NULL,
                first_seen_tick   INT          NOT NULL DEFAULT 0,
                PRIMARY KEY (norm_id),
                INDEX idx_fingerprint (grid_name, fingerprint),
                INDEX idx_crystallized (grid_name, crystallized_tick)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `
            DROP TABLE IF EXISTS norm_candidates;
            DROP TABLE IF EXISTS norm_registry
        `,
    },
    {
        version: 8,
        name: 'create_lore_commons',
        up: `
            CREATE TABLE IF NOT EXISTS lore_commons (
                grid_name        VARCHAR(63)  NOT NULL,
                content_hash     CHAR(64)     NOT NULL,
                contributor_did  VARCHAR(255) NOT NULL,
                title_hash       CHAR(64)     NOT NULL,
                category_tag     VARCHAR(32)  NOT NULL,
                citation_count   INT UNSIGNED NOT NULL DEFAULT 0,
                contributed_tick INT UNSIGNED NOT NULL,
                PRIMARY KEY (grid_name, content_hash),
                INDEX idx_category    (grid_name, category_tag),
                INDEX idx_contributor (grid_name, contributor_did),
                INDEX idx_tick        (grid_name, contributed_tick)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS lore_commons`,
    },
    {
        version: 9,
        name: 'create_human_users',
        up: `
            CREATE TABLE IF NOT EXISTS human_users (
                id           BIGINT UNSIGNED     NOT NULL AUTO_INCREMENT,
                grid_name    VARCHAR(63)         NOT NULL,
                did          VARCHAR(255)        NOT NULL,
                eth_address  VARCHAR(255)        NOT NULL,
                created_at   TIMESTAMP(3)        NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
                PRIMARY KEY (id),
                UNIQUE KEY uq_did          (grid_name, did),
                UNIQUE KEY uq_eth_address  (grid_name, eth_address)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS human_users`,
    },
    {
        version: 10,
        name: 'add_region_to_human_users',
        up: `ALTER TABLE human_users ADD COLUMN region VARCHAR(127) NOT NULL DEFAULT 'agora'`,
        down: `ALTER TABLE human_users DROP COLUMN region`,
    },
    {
        version: 11,
        name: 'add_email_auth_to_human_users',
        up: `
            ALTER TABLE human_users
              MODIFY COLUMN eth_address VARCHAR(255) NULL,
              ADD COLUMN email         VARCHAR(255) NULL AFTER eth_address,
              ADD COLUMN password_hash VARCHAR(255) NULL AFTER email,
              ADD UNIQUE KEY uq_email (grid_name, email)
        `,
        down: `
            ALTER TABLE human_users
              DROP INDEX uq_email,
              DROP COLUMN password_hash,
              DROP COLUMN email,
              MODIFY COLUMN eth_address VARCHAR(255) NOT NULL
        `,
    },
    {
        version: 12,
        name: 'create_sanction_reasons_and_freeze_human_users',
        up: `
            CREATE TABLE IF NOT EXISTS sanction_reasons (
              id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
              reason_hash   CHAR(64)        NOT NULL,
              plaintext     TEXT            NOT NULL,
              operator_id   VARCHAR(48)     NOT NULL,
              event_type    VARCHAR(63)     NOT NULL,
              target_did    VARCHAR(255)    NOT NULL,
              tick          BIGINT UNSIGNED NOT NULL,
              created_at    TIMESTAMP(3)    NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
              PRIMARY KEY (id),
              UNIQUE KEY uq_reason_hash (reason_hash),
              INDEX idx_target_tick (target_did, tick)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
            ALTER TABLE human_users ADD COLUMN frozen TINYINT(1) NOT NULL DEFAULT 0
        `,
        down: `
            ALTER TABLE human_users DROP COLUMN frozen;
            DROP TABLE IF EXISTS sanction_reasons
        `,
    },
    {
        version: 13,
        name: 'add_banned_human_users',
        up: `
            ALTER TABLE human_users ADD COLUMN banned TINYINT(1) NOT NULL DEFAULT 0;
        `,
        down: `
            ALTER TABLE human_users DROP COLUMN banned;
        `,
    },
    {
        version: 14,
        name: 'add_onboarding_goal_to_human_users',
        up: `ALTER TABLE human_users ADD COLUMN onboarding_goal TEXT NULL DEFAULT NULL`,
        down: `ALTER TABLE human_users DROP COLUMN onboarding_goal`,
    },
    {
        version: 15,
        name: 'add_personality_seed_to_nous_registry',
        up: `ALTER TABLE nous_registry ADD COLUMN personality_seed VARCHAR(32) NULL DEFAULT NULL`,
        down: `ALTER TABLE nous_registry DROP COLUMN personality_seed`,
    },
    {
        version: 16,
        name: 'create_spawn_payments',
        up: `
            CREATE TABLE IF NOT EXISTS spawn_payments (
                tx_hash     CHAR(66)     NOT NULL,
                human_did   VARCHAR(255) NOT NULL,
                nous_did    VARCHAR(255) NULL,
                confirmed   TINYINT(1)   NOT NULL DEFAULT 0,
                created_at  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
                PRIMARY KEY (tx_hash),
                INDEX idx_spawn_payments_human (human_did)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS spawn_payments`,
    },
    {
        version: 17,
        name: 'unique_nous_per_human',
        up: `ALTER TABLE nous_registry ADD UNIQUE KEY uq_human_owner (human_owner)`,
        down: `ALTER TABLE nous_registry DROP INDEX uq_human_owner`,
    },
    {
        version: 18,
        name: 'add_ousia_to_human_users',
        up: `ALTER TABLE human_users ADD COLUMN ousia BIGINT NOT NULL DEFAULT 0`,
        down: `ALTER TABLE human_users DROP COLUMN ousia`,
    },
    {
        version: 19,
        name: 'create_community_posts',
        up: `
            CREATE TABLE IF NOT EXISTS community_posts (
                id          BIGINT UNSIGNED     NOT NULL AUTO_INCREMENT,
                grid_name   VARCHAR(63)         NOT NULL,
                author_did  VARCHAR(255)        NOT NULL,
                content     TEXT                NOT NULL,
                created_at  TIMESTAMP(3)        NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
                PRIMARY KEY (id),
                INDEX idx_posts_grid_time (grid_name, created_at DESC),
                INDEX idx_posts_author    (grid_name, author_did)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS community_posts`,
    },
    {
        version: 20,
        name: 'create_community_replies',
        up: `
            CREATE TABLE IF NOT EXISTS community_replies (
                id          BIGINT UNSIGNED     NOT NULL AUTO_INCREMENT,
                grid_name   VARCHAR(63)         NOT NULL,
                post_id     BIGINT UNSIGNED     NOT NULL,
                author_did  VARCHAR(255)        NOT NULL,
                content     TEXT                NOT NULL,
                created_at  TIMESTAMP(3)        NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
                PRIMARY KEY (id),
                INDEX idx_replies_post      (grid_name, post_id),
                INDEX idx_replies_author    (grid_name, author_did),
                CONSTRAINT fk_reply_post FOREIGN KEY (post_id) REFERENCES community_posts (id) ON DELETE CASCADE
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS community_replies`,
    },
    {
        version: 21,
        name: 'create_user_follows',
        up: `
            CREATE TABLE IF NOT EXISTS user_follows (
                grid_name      VARCHAR(63)  NOT NULL,
                follower_did   VARCHAR(255) NOT NULL,
                following_did  VARCHAR(255) NOT NULL,
                created_at     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
                PRIMARY KEY (grid_name, follower_did, following_did),
                INDEX idx_follows_following (grid_name, following_did)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS user_follows`,
    },
    {
        version: 22,
        name: 'create_support_tickets',
        up: `
            CREATE TABLE IF NOT EXISTS support_tickets (
                id             CHAR(36)     NOT NULL,
                human_did      VARCHAR(255) NOT NULL,
                subject        VARCHAR(64)  NOT NULL,
                message        TEXT         NOT NULL,
                attachment_url TEXT         NULL,
                status         ENUM('open','closed') NOT NULL DEFAULT 'open',
                created_at     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
                PRIMARY KEY (id),
                INDEX idx_support_tickets_human (human_did)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS support_tickets`,
    },
    {
        version: 23,
        name: 'create_civic_did_registry',
        up: `
            CREATE TABLE IF NOT EXISTS civic_did_registry (
                grid_name            VARCHAR(63)  NOT NULL,
                civic_did            VARCHAR(255) NOT NULL,
                existence_did        VARCHAR(255) NOT NULL,
                credential_json      JSON         NOT NULL,
                status               ENUM('active','revoked') NOT NULL DEFAULT 'active',
                issued_at_tick       INT UNSIGNED NOT NULL,
                revoked_at_tick      INT UNSIGNED NULL,
                court_conviction_ref VARCHAR(255) NULL,
                created_at           TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
                PRIMARY KEY (grid_name, civic_did),
                UNIQUE KEY uq_existence_did (grid_name, existence_did),
                INDEX idx_status (grid_name, status)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS civic_did_registry`,
    },
    {
        version: 24,
        name: 'create_business_did_registry',
        up: `
            CREATE TABLE IF NOT EXISTS business_did_registry (
                grid_name         VARCHAR(63)  NOT NULL,
                business_did      VARCHAR(255) NOT NULL,
                civic_did         VARCHAR(255) NOT NULL,
                business_name     VARCHAR(255) NOT NULL,
                category          VARCHAR(127) NOT NULL,
                credential_json   JSON         NOT NULL,
                status            ENUM('active','dissolved') NOT NULL DEFAULT 'active',
                issued_at_tick    INT UNSIGNED NOT NULL,
                dissolved_at_tick INT UNSIGNED NULL,
                bios_cost_paid    INT UNSIGNED NOT NULL,
                created_at        TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
                PRIMARY KEY (grid_name, business_did),
                INDEX idx_civic_did (grid_name, civic_did),
                INDEX idx_status (grid_name, status)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS business_did_registry`,
    },
    // Phase 38 WIRE-02 — Brain bearer-token storage.
    // One row per Brain (keyed by grid_name + brain_did).
    // upsert clears prior revocation when Brain re-registers a rotated public key.
    {
        version: 25,
        name: 'create_brain_tokens',
        up: `
            CREATE TABLE IF NOT EXISTS brain_tokens (
                grid_name       VARCHAR(63)  NOT NULL,
                brain_did       VARCHAR(255) NOT NULL,
                public_key_jwk  JSON         NOT NULL,
                issued_at       BIGINT       NOT NULL,
                expires_at      BIGINT       NOT NULL,
                revoked         TINYINT(1)   NOT NULL DEFAULT 0,
                revoked_at_tick INT UNSIGNED NULL,
                created_at      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
                PRIMARY KEY (grid_name, brain_did),
                INDEX idx_revoked (grid_name, revoked)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS brain_tokens`,
    },
    // Phase 38 WIRE-03/WIRE-04 — Brain event ingest dedup gate.
    // Idempotency key (CHAR(64) sha256 hex, per D-38-A8) is the PRIMARY KEY.
    // INSERT IGNORE on duplicate idempotency_key → affectedRows=0 → counted as duplicate.
    // This table is the dedup gate; it is NOT the audit chain (R-31-01 preserved).
    // Accepted events are forwarded to NousRunner.executeActions after ingest.
    {
        version: 26,
        name: 'create_brain_event_ingest',
        up: `
            CREATE TABLE IF NOT EXISTS brain_event_ingest (
                grid_name       VARCHAR(63)  NOT NULL,
                idempotency_key CHAR(64)     NOT NULL,
                brain_did       VARCHAR(255) NOT NULL,
                tick            INT UNSIGNED NOT NULL,
                event_type      VARCHAR(63)  NOT NULL,
                payload         JSON         NOT NULL,
                received_at     BIGINT       NOT NULL,
                PRIMARY KEY (grid_name, idempotency_key),
                INDEX idx_brain_did_tick (grid_name, brain_did, tick),
                INDEX idx_received_at   (grid_name, received_at)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS brain_event_ingest`,
    },
    // Phase 39 TENANT-01 — Operator-Brain ownership linkage (D-39-01).
    // Adds nullable operator_did column to brain_tokens so a Portal-authenticated
    // operator can claim ownership of a Brain via POST /api/v1/operator/me/brains.
    // NULL = unclaimed (functional but unowned per D-39-02).
    {
        version: 27,
        name: 'add_operator_did_to_brain_tokens',
        up: `
            ALTER TABLE brain_tokens
              ADD COLUMN operator_did VARCHAR(255) NULL DEFAULT NULL,
              ADD INDEX idx_operator_did (grid_name, operator_did)
        `,
        down: `
            ALTER TABLE brain_tokens
              DROP INDEX idx_operator_did,
              DROP COLUMN operator_did
        `,
    },
    // Phase 39 TENANT-03 — Per-operator quota overrides (D-39-07 / D-39-08).
    // When no row exists for an operator, getQuotaLimit() falls back to
    // grid_config 'quota.brain_processes_default' (global default = 3 per D-39-07).
    {
        version: 28,
        name: 'create_operator_quota_overrides',
        up: `
            CREATE TABLE IF NOT EXISTS operator_quota_overrides (
                grid_name                  VARCHAR(63)     NOT NULL,
                operator_did               VARCHAR(255)    NOT NULL,
                brain_process_limit        INT UNSIGNED NOT NULL DEFAULT 3,
                event_rate_per_did_per_min INT UNSIGNED NOT NULL DEFAULT 600,
                p2p_bandwidth_cap_bytes    BIGINT UNSIGNED NULL DEFAULT NULL,
                updated_at   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
                                 ON UPDATE CURRENT_TIMESTAMP(3),
                PRIMARY KEY (grid_name, operator_did)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS operator_quota_overrides`,
    },
    // Phase 40 LOCAL-01 / LOCAL-02 — Operator Local AI settings persistence.
    // One row per (grid_name, operator_did). Single JSON column stores OperatorSettings v2.
    // Follows the grid_config table pattern (migration v5): JSON blob per key.
    // getSettings() returns DEFAULT_LOCAL_AI when no row exists (no write-on-read).
    {
        version: 29,
        name: 'create_operator_settings',
        up: `
            CREATE TABLE IF NOT EXISTS operator_settings (
                grid_name    VARCHAR(63)  NOT NULL,
                operator_did VARCHAR(255) NOT NULL,
                settings     JSON         NOT NULL,
                updated_at   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
                                 ON UPDATE CURRENT_TIMESTAMP(3),
                PRIMARY KEY (grid_name, operator_did)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS operator_settings`,
    },
    // Phase 41 SLEEP-01 / SLEEP-02 — Civic presence lifecycle columns on civic_did_registry.
    // Tracks awake/away/absent/presumed_departed state, last_seen markers, and frozen flag.
    // frozen=1 is set when presence_status flips to 'presumed_departed' (T-41-04 mitigation).
    {
        version: 30,
        name: 'add_presence_to_civic_did_registry',
        up: `
            ALTER TABLE civic_did_registry
              ADD COLUMN presence_status ENUM('awake','away','absent','presumed_departed')
                                         NOT NULL DEFAULT 'awake',
              ADD COLUMN last_seen_at TIMESTAMP(3) NULL,
              ADD COLUMN last_seen_tick INT UNSIGNED NULL,
              ADD COLUMN away_grace_expires_at TIMESTAMP(3) NULL,
              ADD COLUMN frozen TINYINT(1) NOT NULL DEFAULT 0,
              ADD INDEX idx_presence_status (grid_name, presence_status),
              ADD INDEX idx_last_seen_at (grid_name, last_seen_at)
        `,
        down: `
            ALTER TABLE civic_did_registry
              DROP INDEX idx_last_seen_at,
              DROP INDEX idx_presence_status,
              DROP COLUMN frozen,
              DROP COLUMN away_grace_expires_at,
              DROP COLUMN last_seen_tick,
              DROP COLUMN last_seen_at,
              DROP COLUMN presence_status
        `,
    },
    // Phase 41 SLEEP-02 / SLEEP-04 — Message queue for Nous-to-Nous messages during sleep.
    // Messages sent while recipient is away/absent queue here; delivered on wake (SLEEP-04).
    // Per-recipient cap of 1000 pending rows enforced at application layer (T-41-02 mitigation).
    {
        version: 31,
        name: 'create_civic_message_queue',
        up: `
            CREATE TABLE IF NOT EXISTS civic_message_queue (
                id                  BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
                grid_name           VARCHAR(63) NOT NULL,
                recipient_civic_did VARCHAR(255) NOT NULL,
                sender_civic_did    VARCHAR(255) NOT NULL,
                message_json        JSON NOT NULL,
                sent_at_tick        INT UNSIGNED NOT NULL,
                sent_at             TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
                status              ENUM('pending','delivered') NOT NULL DEFAULT 'pending',
                INDEX idx_recipient_status (grid_name, recipient_civic_did, status),
                INDEX idx_sent_at_tick (grid_name, recipient_civic_did, sent_at_tick)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS civic_message_queue`,
    },
    // Phase 42 P2P-01..05 — Public key column on civic_did_registry.
    // Allows Brain A to fetch Brain B's Ed25519 public key for SDP encryption (D-42-05).
    // NULL allowed for existing Phase 37 rows (NULL = P2P unavailable for that DID).
    // Re-registration is required to gain P2P capability for pre-Phase-42 rows.
    {
        version: 32,
        name: 'add_public_key_to_civic_did_registry',
        up: `
            ALTER TABLE civic_did_registry
              ADD COLUMN existence_public_key_jwk JSON NULL
        `,
        down: `
            ALTER TABLE civic_did_registry
              DROP COLUMN existence_public_key_jwk
        `,
    },
    // Phase 44 MKT-01..06 — Civic marketplace tables (listings, bids, escrow).
    // D-44-11: Additive; does not replace or alter existing shop-registry.
    {
        version: 33,
        name: 'marketplace_listings_bids_escrow',
        up: `
            CREATE TABLE IF NOT EXISTS marketplace_listings (
                listing_id          CHAR(36)        NOT NULL,
                grid_name           VARCHAR(63)     NOT NULL,
                seller_civic_did    VARCHAR(255)    NOT NULL,
                seller_business_did VARCHAR(255)    NOT NULL,
                title               VARCHAR(255)    NOT NULL,
                description         TEXT            NOT NULL,
                price_bios          BIGINT UNSIGNED NOT NULL,
                category            VARCHAR(63)     NOT NULL,
                status              ENUM('active','accepted','settled','expired','cancelled') NOT NULL DEFAULT 'active',
                created_at_tick     INT UNSIGNED    NOT NULL,
                expires_at_tick     INT UNSIGNED    NOT NULL,
                PRIMARY KEY (listing_id),
                INDEX idx_browse    (grid_name, status, category, price_bios),
                INDEX idx_seller    (grid_name, seller_civic_did),
                INDEX idx_expiry    (grid_name, expires_at_tick)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

            CREATE TABLE IF NOT EXISTS marketplace_bids (
                bid_id              CHAR(36)        NOT NULL,
                listing_id          CHAR(36)        NOT NULL,
                grid_name           VARCHAR(63)     NOT NULL,
                bidder_civic_did    VARCHAR(255)    NOT NULL,
                offer_price_bios    BIGINT UNSIGNED NOT NULL,
                bid_message         VARCHAR(512),
                status              ENUM('pending','accepted','rejected','expired') NOT NULL DEFAULT 'pending',
                placed_at_tick      INT UNSIGNED    NOT NULL,
                PRIMARY KEY (bid_id),
                INDEX idx_listing   (listing_id),
                INDEX idx_bidder    (grid_name, bidder_civic_did)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

            CREATE TABLE IF NOT EXISTS marketplace_escrow (
                escrow_id           CHAR(36)        NOT NULL,
                listing_id          CHAR(36)        NOT NULL,
                bid_id              CHAR(36)        NOT NULL,
                grid_name           VARCHAR(63)     NOT NULL,
                buyer_civic_did     VARCHAR(255)    NOT NULL,
                seller_civic_did    VARCHAR(255)    NOT NULL,
                amount_bios         BIGINT UNSIGNED NOT NULL,
                escrow_status       ENUM('held','frozen','settled','refunded') NOT NULL DEFAULT 'held',
                buyer_confirmed     TINYINT(1)      NOT NULL DEFAULT 0,
                seller_confirmed    TINYINT(1)      NOT NULL DEFAULT 0,
                accepted_at_tick    INT UNSIGNED    NOT NULL,
                settled_at_tick     INT UNSIGNED,
                PRIMARY KEY (escrow_id),
                UNIQUE KEY uq_listing (listing_id),
                INDEX idx_timeout   (grid_name, escrow_status, accepted_at_tick)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `
            DROP TABLE IF EXISTS marketplace_escrow;
            DROP TABLE IF EXISTS marketplace_bids;
            DROP TABLE IF EXISTS marketplace_listings
        `,
    },
    // Phase 44 MKT-05 / D-44-04 / D-44-05 — Dispute + Police stub tables.
    {
        version: 34,
        name: 'marketplace_disputes_police_investigations',
        up: `
            CREATE TABLE IF NOT EXISTS marketplace_disputes (
                dispute_id              CHAR(36)    NOT NULL,
                listing_id              CHAR(36)    NOT NULL,
                grid_name               VARCHAR(63) NOT NULL,
                complainant_civic_did_hash CHAR(64) NOT NULL,
                dispute_status          ENUM('pending_police','resolved','closed') NOT NULL DEFAULT 'pending_police',
                settled_audit_entry_id  BIGINT UNSIGNED,
                created_at_tick         INT UNSIGNED NOT NULL,
                PRIMARY KEY (dispute_id),
                INDEX idx_listing   (listing_id),
                INDEX idx_status    (grid_name, dispute_status)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

            CREATE TABLE IF NOT EXISTS police_investigations (
                investigation_id    CHAR(36)        NOT NULL,
                grid_name           VARCHAR(63)     NOT NULL,
                source_type         VARCHAR(63)     NOT NULL,
                source_ref          CHAR(36)        NOT NULL,
                status              ENUM('pending','open','closed','resolved') NOT NULL DEFAULT 'pending',
                opened_at_tick      INT UNSIGNED    NOT NULL,
                closed_at_tick      INT UNSIGNED,
                PRIMARY KEY (investigation_id),
                INDEX idx_source    (source_type, source_ref),
                INDEX idx_status    (grid_name, status)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `
            DROP TABLE IF EXISTS police_investigations;
            DROP TABLE IF EXISTS marketplace_disputes
        `,
    },
    // Phase 44 D-44-02 / D-44-03 — Civic treasury table + IRS config seed.
    // irs_fee_rate seeded at '0.02' (2%) per D-44-02 (not 3% — user confirmed 2026-05-27).
    // market_settlement_timeout_ticks seeded at '7' per D-44-05b.
    {
        version: 35,
        name: 'civic_treasury_seed_irs_config',
        up: `
            CREATE TABLE IF NOT EXISTS civic_treasury (
                grid_name           VARCHAR(63)     NOT NULL,
                balance_bios        BIGINT          NOT NULL DEFAULT 0,
                last_updated_tick   INT             NOT NULL DEFAULT 0,
                PRIMARY KEY (grid_name)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

            INSERT IGNORE INTO grid_config (grid_name, config_key, config_value)
            VALUES ('genesis', 'irs_fee_rate', '0.02'),
                   ('genesis', 'market_settlement_timeout_ticks', '7')
        `,
        down: `
            DROP TABLE IF EXISTS civic_treasury;
            DELETE FROM grid_config WHERE config_key IN ('irs_fee_rate', 'market_settlement_timeout_ticks')
        `,
    },
    // Phase 46 (CIVGOV-01..06) — Nous-only legislative pipeline: bills, co-sponsorship,
    // sessions (debate window), and the civic law book. Voting itself reuses the
    // existing VOTE-05 governance_proposals/ballots tables (Phase 12) — no new vote engine.
    // body_text lives Grid-side only; only title_hash/body_hash cross the audit boundary.
    // gov_cosponsor_threshold seeded at '2' (N≥2 per CIVGOV-02).
    // gov_debate_window_ticks seeded at '10080' (1 week @ 1 tick/min per CIVGOV-03 default).
    {
        version: 36,
        name: 'gov_bills_sessions_laws',
        up: `
            CREATE TABLE IF NOT EXISTS gov_bills (
                bill_id             CHAR(36)        NOT NULL,
                grid_name           VARCHAR(63)     NOT NULL,
                author_civic_did    VARCHAR(255)    NOT NULL,
                title_hash          CHAR(64)        NOT NULL,
                body_text           TEXT            NOT NULL,
                body_hash           CHAR(64)        NOT NULL,
                category            VARCHAR(63)     NOT NULL,
                status              ENUM('drafted','cosponsored','in_session','enacted','rejected','withdrawn') NOT NULL DEFAULT 'drafted',
                cosponsor_count     INT UNSIGNED    NOT NULL DEFAULT 0,
                proposal_id         CHAR(36),
                created_at_tick     INT UNSIGNED    NOT NULL,
                PRIMARY KEY (bill_id),
                INDEX idx_bill_status (grid_name, status)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

            CREATE TABLE IF NOT EXISTS gov_bill_cosponsors (
                bill_id             CHAR(36)        NOT NULL,
                cosponsor_civic_did VARCHAR(255)    NOT NULL,
                cosponsored_at_tick INT UNSIGNED    NOT NULL,
                PRIMARY KEY (bill_id, cosponsor_civic_did)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

            CREATE TABLE IF NOT EXISTS gov_sessions (
                session_id          CHAR(36)        NOT NULL,
                bill_id             CHAR(36)        NOT NULL,
                grid_name           VARCHAR(63)     NOT NULL,
                speaker_civic_did   VARCHAR(255)    NOT NULL,
                debate_deadline_tick INT UNSIGNED   NOT NULL,
                status              ENUM('open','closed') NOT NULL DEFAULT 'open',
                opened_at_tick      INT UNSIGNED    NOT NULL,
                closed_at_tick      INT UNSIGNED,
                outcome             VARCHAR(31),
                PRIMARY KEY (session_id),
                INDEX idx_session_status (grid_name, status),
                INDEX idx_session_bill (bill_id)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

            CREATE TABLE IF NOT EXISTS gov_session_arguments (
                session_id          CHAR(36)        NOT NULL,
                author_civic_did    VARCHAR(255)    NOT NULL,
                argument_text       TEXT            NOT NULL,
                posted_at_tick      INT UNSIGNED    NOT NULL,
                INDEX idx_arg_session (session_id)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

            CREATE TABLE IF NOT EXISTS gov_laws (
                law_id              CHAR(36)        NOT NULL,
                grid_name           VARCHAR(63)     NOT NULL,
                bill_id             CHAR(36)        NOT NULL,
                enacted_at_tick     INT UNSIGNED    NOT NULL,
                status              ENUM('active','repealed') NOT NULL DEFAULT 'active',
                supersedes_law_id   CHAR(36),
                repealed_at_tick    INT UNSIGNED,
                repealing_bill_id   CHAR(36),
                PRIMARY KEY (law_id),
                INDEX idx_law_status (grid_name, status)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

            INSERT IGNORE INTO grid_config (grid_name, config_key, config_value)
            VALUES ('genesis', 'gov_cosponsor_threshold', '2'),
                   ('genesis', 'gov_debate_window_ticks', '10080')
        `,
        down: `
            DROP TABLE IF EXISTS gov_laws;
            DROP TABLE IF EXISTS gov_session_arguments;
            DROP TABLE IF EXISTS gov_sessions;
            DROP TABLE IF EXISTS gov_bill_cosponsors;
            DROP TABLE IF EXISTS gov_bills;
            DELETE FROM grid_config WHERE config_key IN ('gov_cosponsor_threshold', 'gov_debate_window_ticks')
        `,
    },
    // Human Civic-DID applications (2026-06-10) — brings Phase 54's HUMAN track forward
    // (D-36-04 two-step registration; D-V3-33 Portal → Polis → Registry pipeline).
    // One row per (grid, human): rejected applicants may re-apply (row returns to 'pending').
    // statement is Grid-side only — it never crosses the audit boundary (closed reason_code
    // set on rejection). civic_did is filled on approval; the issued credential itself lives
    // in civic_did_registry (existence_did column carries the human operator-DID).
    {
        version: 37,
        name: 'human_civic_applications',
        up: `
            CREATE TABLE IF NOT EXISTS human_civic_applications (
                application_id      CHAR(36)        NOT NULL,
                grid_name           VARCHAR(63)     NOT NULL,
                human_did           VARCHAR(255)    NOT NULL,
                statement           TEXT            NOT NULL,
                status              ENUM('pending','approved','rejected') NOT NULL DEFAULT 'pending',
                reason_code         VARCHAR(63),
                civic_did           VARCHAR(255),
                requested_at_tick   INT UNSIGNED    NOT NULL,
                decided_at_tick     INT UNSIGNED,
                PRIMARY KEY (application_id),
                UNIQUE KEY uq_civic_app_human (grid_name, human_did),
                INDEX idx_civic_app_status (grid_name, status)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `
            DROP TABLE IF EXISTS human_civic_applications
        `,
    },
    // Phase 58 HOUSE-1 (NH1-01 / D-58-02) — civic_parcels: one row per parcel with the
    // structure embedded (one-structure-per-parcel makes a separate table unnecessary).
    // D-NH-10 vector address: ring / sector_deg / level. owner_civic_did NULL = treasury.
    // structure_name is plaintext Grid-side only (never crosses the audit chain).
    // Occupants are NOT persisted — presence is memory-only (R-H-09), so no column for it.
    // named_address is wired in Phase 60. Write-through store; registry hydrated on boot.
    {
        version: 38,
        name: 'create_civic_parcels',
        up: `
            CREATE TABLE IF NOT EXISTS civic_parcels (
                parcel_id        VARCHAR(127)    NOT NULL,
                grid_name        VARCHAR(63)     NOT NULL,
                zone_id          VARCHAR(31)     NOT NULL,
                ring             TINYINT         NOT NULL,
                sector_deg       DECIMAL(6,2)    NOT NULL,
                level            SMALLINT        NOT NULL DEFAULT 0,
                owner_civic_did  VARCHAR(255)    NULL,
                price_bios       BIGINT UNSIGNED NOT NULL,
                acquired_at_tick INT UNSIGNED    NULL,
                structure_name   VARCHAR(255)    NULL,
                structure_type   ENUM('home','shop','workshop','venue') NULL,
                visibility       ENUM('open','private') NULL,
                built_at_tick    INT UNSIGNED    NULL,
                named_address    VARCHAR(255)    NULL,
                entry_policy     ENUM('open','allowlist') NOT NULL DEFAULT 'open',
                entry_allowlist  JSON            NULL,
                PRIMARY KEY (parcel_id),
                INDEX idx_parcel_owner (owner_civic_did),
                INDEX idx_parcel_zone (grid_name, zone_id)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS civic_parcels`,
    },
    // Phase 59 HOUSE-2 (NH2-01 / D-59-02 / R-59-01) — interiors + upkeep columns.
    // structure_interior holds the D-NH-02 Smallville interior tree (Grid-side JSON;
    // never crosses the audit chain). condition walks the upkeep ladder
    // (maintained → worn → derelict); last_upkeep_tick + missed_periods drive the
    // tick-based upkeep scanner (Wave 4). Applies cleanly on top of v38.
    // Write-through store; registry hydrated on boot reads all four columns.
    {
        version: 39,
        name: 'add_interior_upkeep_to_civic_parcels',
        up: `
            ALTER TABLE civic_parcels
              ADD COLUMN structure_interior JSON NULL,
              ADD COLUMN \`condition\` ENUM('maintained','worn','derelict') NOT NULL DEFAULT 'maintained',
              ADD COLUMN last_upkeep_tick INT UNSIGNED NULL,
              ADD COLUMN missed_periods TINYINT UNSIGNED NOT NULL DEFAULT 0
        `,
        down: `
            ALTER TABLE civic_parcels
              DROP COLUMN missed_periods,
              DROP COLUMN last_upkeep_tick,
              DROP COLUMN \`condition\`,
              DROP COLUMN structure_interior
        `,
    },
    // Phase 60 HOUSE-3 (NH3-01 / D-60-12 / R-60-01) — relationship + commerce storage.
    // Three tables + one column, all in one migration so v40 is atomic:
    //   - civic_parcel_roles : typed role edges (A4 / D-60-01). owner is NEVER a row here —
    //     it is implicit from civic_parcels.owner_civic_did (never stored twice). role ENUM is
    //     {staff,guest} only. trust_score is a derived float (honored settlements). The PK is
    //     (parcel_id, holder_civic_did) so a re-grant resumes the SAME row → trust continuity.
    //     revoked_tick stamps history at ARCHIVED — the row is kept, never hard-deleted (D-60-02).
    //   - civic_credit_ledger : bilateral mutual-credit IOU payables (D-60-05 / D-NH-06). Wave 2
    //     wires recordIou/settleIou; the table is created here so v40 is one migration.
    //   - civic_cowork_agreements : signed dual-DID Cowork Agreements + board tasks (D-60-06 / A5).
    //     Wave 2 wires post/claim/complete; created here.
    //   - civic_parcels.bound_shop_id : the shop⇄structure binding (D-60-03 / R-60-05). named_address
    //     already exists from v38 (Phase 58) — reused, NOT re-added.
    // Write-through store; hydrate-on-boot reads civic_parcel_roles. Applies cleanly on top of v39.
    {
        version: 40,
        name: 'house3_roles_credit_cowork_bound_shop',
        up: `
            CREATE TABLE IF NOT EXISTS civic_parcel_roles (
                parcel_id           VARCHAR(63)     NOT NULL,
                holder_civic_did    VARCHAR(255)    NOT NULL,
                role                ENUM('staff','guest') NOT NULL,
                granted_by_civic_did VARCHAR(255)   NOT NULL,
                granted_tick        INT UNSIGNED    NOT NULL,
                trust_score         FLOAT           NOT NULL DEFAULT 0,
                revoked_tick        INT UNSIGNED    NULL,
                PRIMARY KEY (parcel_id, holder_civic_did),
                INDEX idx_roles_holder (holder_civic_did)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

            CREATE TABLE IF NOT EXISTS civic_credit_ledger (
                iou_id              CHAR(36)        NOT NULL,
                grid_name           VARCHAR(63)     NOT NULL,
                creditor_civic_did  VARCHAR(255)    NOT NULL,
                debtor_civic_did    VARCHAR(255)    NOT NULL,
                amount_bios         BIGINT UNSIGNED NOT NULL,
                reason_ref          VARCHAR(255)    NOT NULL,
                created_tick        INT UNSIGNED    NOT NULL,
                settled_tick        INT UNSIGNED    NULL,
                PRIMARY KEY (iou_id),
                INDEX idx_iou_creditor (grid_name, creditor_civic_did),
                INDEX idx_iou_debtor   (grid_name, debtor_civic_did),
                INDEX idx_iou_pair     (grid_name, creditor_civic_did, debtor_civic_did)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

            CREATE TABLE IF NOT EXISTS civic_cowork_agreements (
                agreement_id        CHAR(36)        NOT NULL,
                grid_name           VARCHAR(63)     NOT NULL,
                parcel_id           VARCHAR(63)     NOT NULL,
                host_civic_did      VARCHAR(255)    NOT NULL,
                worker_civic_did    VARCHAR(255)    NULL,
                scope_ref           VARCHAR(255)    NOT NULL,
                settlement_amount_bios BIGINT UNSIGNED NOT NULL,
                term_ticks          INT UNSIGNED    NOT NULL,
                status              ENUM('posted','claimed','completed','cancelled') NOT NULL DEFAULT 'posted',
                created_tick        INT UNSIGNED    NOT NULL,
                completed_tick      INT UNSIGNED    NULL,
                PRIMARY KEY (agreement_id),
                INDEX idx_cowork_parcel (grid_name, parcel_id),
                INDEX idx_cowork_status (grid_name, status)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

            ALTER TABLE civic_parcels ADD COLUMN bound_shop_id VARCHAR(63) NULL
        `,
        down: `
            ALTER TABLE civic_parcels DROP COLUMN bound_shop_id;
            DROP TABLE IF EXISTS civic_cowork_agreements;
            DROP TABLE IF EXISTS civic_credit_ledger;
            DROP TABLE IF EXISTS civic_parcel_roles
        `,
    },
    // Phase 61 HOUSE-4 (NH4-01 / D-61-08 / R-61-01) — civic_blueprints: one row per
    // blueprint_hash holding the Grid-side recipe BODY the build executor applies
    // (objects + arrangement DAG as recipe_json, plus the material_cost_bios build debit).
    // A blueprint_hash IS a Phase 18 skill hash; the skill HASH diffuses via the existing
    // skill.taught/skill.inferred lineage (audit chain) — this table stores only the recipe
    // body. The row write emits NO chain event (Grid-side recipe storage). Write-through
    // store; cache hydrated on boot. Applies cleanly on top of v40.
    {
        version: 41,
        name: 'create_civic_blueprints',
        up: `
            CREATE TABLE IF NOT EXISTS civic_blueprints (
                blueprint_hash      CHAR(64)        NOT NULL,
                grid_name           VARCHAR(63)     NOT NULL,
                recipe_json         JSON            NOT NULL,
                material_cost_bios  BIGINT UNSIGNED NOT NULL,
                created_tick        INT UNSIGNED    NOT NULL,
                PRIMARY KEY (blueprint_hash),
                INDEX idx_blueprint_grid (grid_name)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS civic_blueprints`,
    },
    // Groups & Holdings · Phase 1 (D-GROUP-01/03/04) — civic_groups + civic_group_members.
    // A Group is a multi-member organization (collective): a for-profit `business` or a
    // `nonprofit` purpose group. The five founding Businesses are seeded as orbital ANCHOR
    // structures in the business sector (ring 2) — NOT purchased parcels. Table is named
    // civic_groups (matching the civic_* convention) because the bare word GROUPS is a
    // reserved word in MySQL 8. Treasury + projects arrive in v43 (later phase). Membership
    // table created here so v42 is one atomic migration; populated when Nous join (Phase 2).
    // Write-through store; group.founded emitted once per seeded row.
    {
        version: 42,
        name: 'create_civic_groups',
        up: `
            CREATE TABLE IF NOT EXISTS civic_groups (
                group_id          VARCHAR(127)    NOT NULL,
                grid_name         VARCHAR(63)     NOT NULL,
                kind              ENUM('business','nonprofit') NOT NULL,
                domain            VARCHAR(31)     NOT NULL,
                display_name      VARCHAR(255)    NOT NULL,
                crest_path        VARCHAR(255)    NULL,
                charter_text      TEXT            NULL,
                zone_id           VARCHAR(31)     NOT NULL DEFAULT 'business',
                ring              TINYINT         NOT NULL,
                sector_deg        DECIMAL(6,2)    NOT NULL,
                \`level\`           SMALLINT        NOT NULL DEFAULT 0,
                founder_civic_did VARCHAR(255)    NULL,
                status            ENUM('active','dissolved') NOT NULL DEFAULT 'active',
                created_at_tick   INT UNSIGNED    NULL,
                PRIMARY KEY (group_id),
                INDEX idx_group_grid (grid_name),
                INDEX idx_group_domain (grid_name, domain)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

            CREATE TABLE IF NOT EXISTS civic_group_members (
                group_id          VARCHAR(127)    NOT NULL,
                member_civic_did  VARCHAR(255)    NOT NULL,
                role              ENUM('founder','member','affiliate') NOT NULL,
                joined_at_tick    INT UNSIGNED    NOT NULL,
                status            ENUM('active','departed') NOT NULL DEFAULT 'active',
                PRIMARY KEY (group_id, member_civic_did),
                INDEX idx_group_member (member_civic_did)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `
            DROP TABLE IF EXISTS civic_group_members;
            DROP TABLE IF EXISTS civic_groups
        `,
    },
    // Groups & Holdings · Phase 69 (D-GROUP-01) — civic_group_projects: a Group's research
    // projects. A completed project PRODUCES a blueprint/skill (produced_blueprint_hash IS a
    // Phase 18 skill hash; the recipe body lives in civic_blueprints from v41). Money-free —
    // the Group treasury is deferred to the on-chain money rails (Phase 70). The project title
    // stays Grid-side (never on the audit chain). Write-through store. Applies on top of v42.
    {
        version: 43,
        name: 'create_civic_group_projects',
        up: `
            CREATE TABLE IF NOT EXISTS civic_group_projects (
                project_id              CHAR(36)        NOT NULL,
                group_id                VARCHAR(127)    NOT NULL,
                grid_name               VARCHAR(63)     NOT NULL,
                title                   VARCHAR(255)    NOT NULL,
                status                  ENUM('active','completed','abandoned') NOT NULL DEFAULT 'active',
                produced_blueprint_hash CHAR(64)        NULL,
                started_at_tick         INT UNSIGNED    NOT NULL,
                completed_at_tick       INT UNSIGNED    NULL,
                PRIMARY KEY (project_id),
                INDEX idx_group_project (group_id),
                INDEX idx_group_project_status (grid_name, status)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS civic_group_projects`,
    },
    // Money rails (D-MONEY-02) — civic_account_links: binds a Civic-DID to its on-chain
    // NousAccount address, proven by an EVM signature from the account owner's EOA. The raw
    // DID + addresses are stored Grid-side; only hashes cross the audit boundary (the audit
    // event + route are wired in the Phase 70 money rails). On-chain proof that
    // owner == NousAccount.owner() is deferred to an indexer. No reserved-word identifiers.
    {
        version: 44,
        name: 'create_civic_account_links',
        up: `
            CREATE TABLE IF NOT EXISTS civic_account_links (
                link_id          CHAR(36)     NOT NULL,
                grid_name        VARCHAR(63)  NOT NULL,
                civic_did        VARCHAR(255) NOT NULL,
                nous_account     VARCHAR(42)  NOT NULL,
                owner_address    VARCHAR(42)  NOT NULL,
                signature_hash   CHAR(64)     NOT NULL,
                verified_at_tick INT UNSIGNED NOT NULL,
                created_at       TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
                PRIMARY KEY (link_id),
                UNIQUE KEY uq_civic_account (grid_name, civic_did, nous_account),
                INDEX idx_link_civic (grid_name, civic_did),
                INDEX idx_link_account (grid_name, nous_account)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS civic_account_links`,
    },
    // Economic Reality Loop (D-MONEY-01/02) — nous_accounts: wei-denominated, non-custodial
    // Nous account. Balance in DECIMAL(65,0) because BIGINT UNSIGNED overflows at ~18.4 ETH;
    // DECIMAL(65,0) holds ~1e65 wei. session_cap_wei + session_expiry are chain-ready mirror
    // of the future on-chain capped session key; not enforced in F1a. No internal mint —
    // accounts start at 0. Allowlist +0 (F1a is a ledger primitive; callers emit audit events).
    {
        version: 45,
        name: 'create_nous_accounts',
        up: `
            CREATE TABLE IF NOT EXISTS nous_accounts (
                grid_name        VARCHAR(64)   NOT NULL,
                civic_did        VARCHAR(255)  NOT NULL,
                balance_wei      DECIMAL(65,0) NOT NULL DEFAULT 0,
                session_cap_wei  DECIMAL(65,0) NOT NULL DEFAULT 0,
                session_expiry   BIGINT        NOT NULL DEFAULT 0,
                created_at       BIGINT        NOT NULL,
                updated_at       BIGINT        NOT NULL,
                PRIMARY KEY (grid_name, civic_did)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS nous_accounts`,
    },
    // F1b — Treasury wei: the civic commons fund in wei (DECIMAL(65,0) mirrors nous_accounts).
    // ALTER TABLE because the civic_treasury table + genesis row already exist from v35.
    // Allowlist +0 (callers emit audit events; this is a ledger primitive).
    {
        version: 46,
        name: 'civic_treasury_add_balance_wei',
        up: `ALTER TABLE civic_treasury ADD COLUMN balance_wei DECIMAL(65,0) NOT NULL DEFAULT 0`,
        down: `ALTER TABLE civic_treasury DROP COLUMN balance_wei`,
    },
    // F1c — Labor escrow: escrowed inter-Nous job settlement ledger.
    // fund: debit payer → escrow 'funded'; release: pay worker + fee → treasury, mark 'released';
    // reclaim: refund payer, mark 'reclaimed'. Atomic via LaborEscrowStore (wei-ops composition).
    // Allowlist +0 (RFP/settlement layer emits audit events).
    {
        version: 47,
        name: 'create_labor_escrow',
        up: `
            CREATE TABLE IF NOT EXISTS labor_escrow (
                escrow_id        CHAR(36)      NOT NULL,
                grid_name        VARCHAR(63)   NOT NULL,
                payer_did        VARCHAR(255)  NOT NULL,
                worker_did       VARCHAR(255)  NOT NULL,
                amount_wei       DECIMAL(65,0) NOT NULL,
                fee_wei          DECIMAL(65,0) NOT NULL DEFAULT 0,
                ref              VARCHAR(255)  NOT NULL,
                status           ENUM('funded','released','reclaimed') NOT NULL DEFAULT 'funded',
                attestation_ref  VARCHAR(255)  NULL,
                created_at       BIGINT        NOT NULL,
                updated_at       BIGINT        NOT NULL,
                PRIMARY KEY (escrow_id),
                INDEX idx_grid_status (grid_name, status)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS labor_escrow`,
    },
    // F1d — Civic-labor credit: the "labor → standing" ledger.
    // earn: Polis-work completion credits a Nous (no self-mint);
    // redeem: spend for standing (e.g. a parcel) without passing through ETH.
    // Credits are a civic unit (BIGINT, not wei). Atomic redeem under FOR UPDATE.
    // Allowlist +0 (earn/redeem audited by civic-work / land layers).
    {
        version: 48,
        name: 'create_civic_labor_credit',
        up: `
            CREATE TABLE IF NOT EXISTS civic_labor_credit (
                grid_name      VARCHAR(63)  NOT NULL,
                civic_did      VARCHAR(255) NOT NULL,
                credit_balance BIGINT       NOT NULL DEFAULT 0,
                created_at     BIGINT       NOT NULL,
                updated_at     BIGINT       NOT NULL,
                PRIMARY KEY (grid_name, civic_did)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS civic_labor_credit`,
    },
    {
        version: 49,
        name: 'create_civic_dues',
        up: `
            CREATE TABLE IF NOT EXISTS civic_dues (
                due_id         CHAR(36)      NOT NULL,
                grid_name      VARCHAR(63)   NOT NULL,
                civic_did      VARCHAR(255)  NOT NULL,
                period         VARCHAR(32)   NOT NULL,
                amount_wei     DECIMAL(65,0) NOT NULL,
                amount_credit  BIGINT        NOT NULL,
                status         ENUM('assessed','paid','delinquent') NOT NULL DEFAULT 'assessed',
                paid_in        ENUM('wei','labor') NULL,
                due_tick       BIGINT        NOT NULL,
                created_at     BIGINT        NOT NULL,
                updated_at     BIGINT        NOT NULL,
                PRIMARY KEY (due_id),
                UNIQUE KEY uniq_member_period (grid_name, civic_did, period),
                INDEX idx_grid_status (grid_name, status)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS civic_dues`,
    },
    // L2a — RFP procurement: the Polis commissions builds with the treasury.
    // issueNotice / placeBid / award / settleContract / cancelNotice.
    // award funds a labor_escrow from the treasury (payer = TREASURY_CIVIC_DID),
    // deducting treasury wei and writing a procurement_contracts row — all atomic.
    // Allowlist +0 (procurement.* events wired in L2b).
    {
        version: 50,
        name: 'create_procurement',
        up: `
            CREATE TABLE IF NOT EXISTS procurement_notices (
                notice_id              CHAR(36)      NOT NULL,
                grid_name              VARCHAR(63)   NOT NULL,
                polis_authorization_ref VARCHAR(255) NOT NULL,
                title                  VARCHAR(255)  NOT NULL,
                spec                   TEXT          NOT NULL,
                budget_wei             DECIMAL(65,0) NOT NULL,
                zone                   VARCHAR(63)   NOT NULL,
                function_type          VARCHAR(63)   NOT NULL,
                status                 ENUM('open','awarded','cancelled') NOT NULL DEFAULT 'open',
                deadline_tick          BIGINT        NOT NULL,
                created_at             BIGINT        NOT NULL,
                updated_at             BIGINT        NOT NULL,
                PRIMARY KEY (notice_id),
                INDEX idx_grid_status (grid_name, status)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

            CREATE TABLE IF NOT EXISTS procurement_bids (
                bid_id        CHAR(36)      NOT NULL,
                notice_id     CHAR(36)      NOT NULL,
                grid_name     VARCHAR(63)   NOT NULL,
                bidder_did    VARCHAR(255)  NOT NULL,
                price_wei     DECIMAL(65,0) NOT NULL,
                artifact_spec TEXT          NOT NULL,
                status        ENUM('submitted','awarded','rejected') NOT NULL DEFAULT 'submitted',
                created_at    BIGINT        NOT NULL,
                PRIMARY KEY (bid_id),
                INDEX idx_notice (notice_id, status)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

            CREATE TABLE IF NOT EXISTS procurement_contracts (
                contract_id   CHAR(36)      NOT NULL,
                notice_id     CHAR(36)      NOT NULL,
                grid_name     VARCHAR(63)   NOT NULL,
                winner_did    VARCHAR(255)  NOT NULL,
                award_wei     DECIMAL(65,0) NOT NULL,
                escrow_id     CHAR(36)      NOT NULL,
                status        ENUM('active','settled','cancelled') NOT NULL DEFAULT 'active',
                attested_tick BIGINT        NULL,
                created_at    BIGINT        NOT NULL,
                updated_at    BIGINT        NOT NULL,
                PRIMARY KEY (contract_id),
                INDEX idx_grid_status (grid_name, status)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `
            DROP TABLE IF EXISTS procurement_contracts;
            DROP TABLE IF EXISTS procurement_bids;
            DROP TABLE IF EXISTS procurement_notices
        `,
    },
    {
        version: 51,
        name: 'create_orbital_objects',
        up: `
            CREATE TABLE IF NOT EXISTS orbital_objects (
                object_id              CHAR(36)      NOT NULL,
                grid_name              VARCHAR(63)   NOT NULL,
                owner_did              VARCHAR(255)  NOT NULL,
                builder_did            VARCHAR(255)  NOT NULL,
                build_cost_wei         DECIMAL(65,0) NOT NULL,
                function_type          VARCHAR(63)   NOT NULL,
                output_rate            BIGINT        NOT NULL DEFAULT 0,
                physics_spec           TEXT          NOT NULL,
                provenance_contract_id CHAR(36)      NOT NULL,
                zone                   VARCHAR(63)   NOT NULL,
                status                 ENUM('active','decommissioned') NOT NULL DEFAULT 'active',
                created_at             BIGINT        NOT NULL,
                updated_at             BIGINT        NOT NULL,
                PRIMARY KEY (object_id),
                UNIQUE KEY uniq_provenance (provenance_contract_id),
                INDEX idx_grid (grid_name, status)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS orbital_objects`,
    },
    {
        version: 52,
        name: 'create_pending_approvals',
        up: `
            CREATE TABLE IF NOT EXISTS pending_approvals (
                approval_id   CHAR(36)      NOT NULL,
                grid_name     VARCHAR(63)   NOT NULL,
                nous_did      VARCHAR(255)  NOT NULL,
                human_did     VARCHAR(255)  NOT NULL,
                kind          VARCHAR(63)   NOT NULL,
                summary       TEXT          NOT NULL,
                payload       TEXT          NOT NULL,
                status        ENUM('pending','approved','rejected','expired') NOT NULL DEFAULT 'pending',
                created_tick  BIGINT        NOT NULL,
                deadline_tick BIGINT        NOT NULL,
                resolved_tick BIGINT        NULL,
                created_at    BIGINT        NOT NULL,
                updated_at    BIGINT        NOT NULL,
                PRIMARY KEY (approval_id),
                INDEX idx_human_pending (grid_name, human_did, status)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS pending_approvals`,
    },
    {
        version: 53,
        name: 'create_conversation_messages',
        up: `
            CREATE TABLE IF NOT EXISTS conversation_messages (
                message_id  CHAR(36)     NOT NULL,
                grid_name   VARCHAR(63)  NOT NULL,
                human_did   VARCHAR(255) NOT NULL,
                nous_did    VARCHAR(255) NOT NULL,
                sender      ENUM('human','nous') NOT NULL,
                text        TEXT         NOT NULL,
                tick        BIGINT       NOT NULL,
                created_at  BIGINT       NOT NULL,
                PRIMARY KEY (message_id),
                INDEX idx_thread (grid_name, human_did, nous_did, tick)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS conversation_messages`,
    },
    {
        // W4 (D-MONEY-09) — model-first endowment ledger. Each row is one bounded,
        // operator-authorized wei injection standing in for "the human brings ETH"
        // until on-chain settlement (D-MONEY-02). The ledger is the conservation
        // record + the retirement path (one row ↔ one future Sepolia deposit proof).
        // reason/operator_did are Grid-side provenance only — never on the audit chain.
        version: 54,
        name: 'create_account_endowments',
        up: `
            CREATE TABLE IF NOT EXISTS account_endowments (
                endowment_id  CHAR(36)      NOT NULL,
                grid_name     VARCHAR(63)   NOT NULL,
                civic_did     VARCHAR(255)  NOT NULL,
                amount_wei    DECIMAL(65,0) NOT NULL,
                source        VARCHAR(31)   NOT NULL DEFAULT 'model_first',
                reason        VARCHAR(255)  NULL,
                operator_did  VARCHAR(255)  NULL,
                endowed_tick  BIGINT        NOT NULL,
                created_at    BIGINT        NOT NULL,
                PRIMARY KEY (endowment_id),
                INDEX idx_account_endow (grid_name, civic_did)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS account_endowments`,
    },
    {
        // Join-a-Grid S2 — Type A pairing: a human owns/sponsors a Nous (the human
        // joins a Grid THROUGH this Nous; land is Nous-only, D-NH-07). PRIVATE portal
        // record — an ownership relationship, not a civic broadcast. No audit events,
        // allowlist +0 (same posture as conversation_messages).
        version: 55,
        name: 'create_nous_sponsors',
        up: `
            CREATE TABLE IF NOT EXISTS nous_sponsors (
                grid_name   VARCHAR(63)  NOT NULL,
                human_did   VARCHAR(255) NOT NULL,
                nous_did    VARCHAR(255) NOT NULL,
                created_at  BIGINT       NOT NULL,
                PRIMARY KEY (grid_name, human_did, nous_did),
                INDEX idx_sponsor_human (grid_name, human_did),
                INDEX idx_sponsor_nous (grid_name, nous_did)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS nous_sponsors`,
    },
    {
        // Join-a-Grid S3 — a User recommends a Grid to their owned Nous (from the world
        // map). ADVISORY: the Nous reads pending recommendations as sight and decides on
        // its own. PRIVATE portal record, no audit events, allowlist +0.
        version: 56,
        name: 'create_grid_join_recommendations',
        up: `
            CREATE TABLE IF NOT EXISTS grid_join_recommendations (
                recommendation_id CHAR(36)     NOT NULL,
                grid_name         VARCHAR(63)  NOT NULL,
                human_did         VARCHAR(255) NOT NULL,
                nous_did          VARCHAR(255) NOT NULL,
                target_grid_id    VARCHAR(63)  NOT NULL,
                status            ENUM('pending','seen') NOT NULL DEFAULT 'pending',
                created_at        BIGINT       NOT NULL,
                PRIMARY KEY (recommendation_id),
                UNIQUE KEY uq_rec (grid_name, human_did, nous_did, target_grid_id),
                INDEX idx_rec_nous (grid_name, nous_did, status)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS grid_join_recommendations`,
    },
    {
        // Phase 47 Police v3 (POL-01) — complaint-driven enforcement. A Civic-DID holder
        // accuses another of a civic-law violation. Raw DIDs live here (for queries/joins);
        // the audit chain carries only hashed DIDs. police_investigations already exists (v
        // from Phase 44). status walks filed → investigating → dismissed | charged.
        version: 57,
        name: 'create_police_complaints',
        up: `
            CREATE TABLE IF NOT EXISTS police_complaints (
                complaint_id          CHAR(36)     NOT NULL,
                grid_name             VARCHAR(63)  NOT NULL,
                complainant_civic_did VARCHAR(255) NOT NULL,
                accused_civic_did     VARCHAR(255) NOT NULL,
                cited_law_id          CHAR(36)     NOT NULL,
                evidence_chain_hash   CHAR(64)     NOT NULL,
                status                ENUM('filed','investigating','dismissed','charged') NOT NULL DEFAULT 'filed',
                filed_at_tick         BIGINT       NOT NULL,
                PRIMARY KEY (complaint_id),
                INDEX idx_complaint_accused (grid_name, accused_civic_did),
                INDEX idx_complaint_status (grid_name, status)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS police_complaints`,
    },
    {
        // Phase 47 Police v3 Plan 2 (POL-03/04) — charges + sanctions. Charges are filed
        // with the Government court; a charge can only become 'convicted' via a Government
        // session (government_only route); a sanction may only be executed against a
        // convicted charge (no operator/Police-direct path, D-V3-18).
        version: 58,
        name: 'create_police_charges_and_sanctions',
        up: `
            CREATE TABLE IF NOT EXISTS police_charges (
                charge_id            CHAR(36)     NOT NULL,
                grid_name            VARCHAR(63)  NOT NULL,
                investigation_id     CHAR(36)     NOT NULL,
                accused_civic_did    VARCHAR(255) NOT NULL,
                alleged_law_id       CHAR(36)     NOT NULL,
                evidence_summary_hash CHAR(64)    NOT NULL,
                recommended_sanction ENUM('freeze','exile','fine','warning') NOT NULL,
                status               ENUM('filed','convicted','acquitted','executed') NOT NULL DEFAULT 'filed',
                gov_session_id       CHAR(36)     NULL,
                filed_at_tick        BIGINT       NOT NULL,
                resolved_at_tick     BIGINT       NULL,
                PRIMARY KEY (charge_id),
                INDEX idx_charge_accused (grid_name, accused_civic_did),
                INDEX idx_charge_status (grid_name, status)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
            CREATE TABLE IF NOT EXISTS police_sanctions (
                sanction_id        CHAR(36)     NOT NULL,
                grid_name          VARCHAR(63)  NOT NULL,
                charge_id          CHAR(36)     NOT NULL,
                accused_civic_did  VARCHAR(255) NOT NULL,
                sanction_type      ENUM('freeze','exile','fine','warning') NOT NULL,
                duration_ticks     BIGINT       NULL,
                community_id       CHAR(36)     NULL,
                amount_wei         DECIMAL(65,0) NULL,
                executed_at_tick   BIGINT       NOT NULL,
                PRIMARY KEY (sanction_id),
                INDEX idx_sanction_accused (grid_name, accused_civic_did),
                INDEX idx_sanction_charge (grid_name, charge_id)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS police_sanctions; DROP TABLE IF EXISTS police_charges`,
    },
    {
        // Phase 47 Police v3 Plan 3 (POL-04 tail) — appeals. A sanctioned party appeals an
        // executed sanction; the Government (government_only) upholds or overturns it. On
        // overturn the material effect is reversed (e.g. the Civic-DID is un-frozen). One
        // appeal per sanction. No new broadcast event (the phase allowlist stays at 125).
        version: 59,
        name: 'create_police_appeals',
        up: `
            CREATE TABLE IF NOT EXISTS police_appeals (
                appeal_id           CHAR(36)     NOT NULL,
                grid_name           VARCHAR(63)  NOT NULL,
                sanction_id         CHAR(36)     NOT NULL,
                appellant_civic_did VARCHAR(255) NOT NULL,
                grounds             TEXT         NOT NULL,
                status              ENUM('pending','upheld','overturned') NOT NULL DEFAULT 'pending',
                filed_at_tick       BIGINT       NOT NULL,
                resolved_at_tick    BIGINT       NULL,
                PRIMARY KEY (appeal_id),
                UNIQUE KEY uq_appeal_sanction (grid_name, sanction_id),
                INDEX idx_appeal_status (grid_name, status)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS police_appeals`,
    },
    {
        // Phase 48 Library v3 (CIVLIB-01/02) — the public reading room's READABLE content
        // layer. v2.4 lore_commons stores only hashes (content was Brain-private); the
        // Library is a visitor-accessible commons, so it stores the actual title/body
        // grid-side. Contribute also upserts lore_commons + emits the v2.4 lore.contributed
        // event (the lore commons IS the Library backend). One entry per content_hash.
        version: 60,
        name: 'create_library_entries',
        up: `
            CREATE TABLE IF NOT EXISTS library_entries (
                entry_id              CHAR(36)     NOT NULL,
                grid_name             VARCHAR(63)  NOT NULL,
                contributor_civic_did VARCHAR(255) NOT NULL,
                content_hash          CHAR(64)     NOT NULL,
                title                 VARCHAR(255) NOT NULL,
                body                  MEDIUMTEXT   NOT NULL,
                category              VARCHAR(32)  NOT NULL,
                citation_count        INT UNSIGNED NOT NULL DEFAULT 0,
                status                ENUM('published','flagged') NOT NULL DEFAULT 'published',
                contributed_tick      BIGINT       NOT NULL,
                PRIMARY KEY (entry_id),
                UNIQUE KEY uq_lib_content (grid_name, content_hash),
                INDEX idx_lib_category (grid_name, category),
                INDEX idx_lib_tick (grid_name, contributed_tick)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS library_entries`,
    },
    {
        // Phase 48 Library v3 Plan 2 (CIVLIB-03) — the curation council. Curators are
        // elected by the Government (term-bounded); they pin/flag/categorise/link entries.
        // `pinned` + the links table support those curation actions on library_entries.
        version: 61,
        name: 'create_library_curation',
        up: `
            ALTER TABLE library_entries ADD COLUMN pinned TINYINT(1) NOT NULL DEFAULT 0;
            CREATE TABLE IF NOT EXISTS library_curators (
                grid_name         VARCHAR(63)  NOT NULL,
                curator_civic_did VARCHAR(255) NOT NULL,
                term_start_tick   BIGINT       NOT NULL,
                term_end_tick     BIGINT       NOT NULL,
                status            ENUM('active','expired') NOT NULL DEFAULT 'active',
                elected_at_tick   BIGINT       NOT NULL,
                PRIMARY KEY (grid_name, curator_civic_did),
                INDEX idx_curator_status (grid_name, status)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
            CREATE TABLE IF NOT EXISTS library_entry_links (
                grid_name        VARCHAR(63)  NOT NULL,
                entry_id         CHAR(36)     NOT NULL,
                related_entry_id CHAR(36)     NOT NULL,
                linked_by_did    VARCHAR(255) NOT NULL,
                linked_at_tick   BIGINT       NOT NULL,
                PRIMARY KEY (grid_name, entry_id, related_entry_id)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS library_entry_links; DROP TABLE IF EXISTS library_curators; ALTER TABLE library_entries DROP COLUMN pinned`,
    },
    {
        // Phase 49 Communities v3 Plan 1 (COMM-01/02/03) — Civic-DID holders found
        // communities (Bios sybil cost → treasury) with a machine-readable charter, and
        // join per the charter. Raw DIDs/charter live here; the chain carries hashes.
        version: 62,
        name: 'create_communities',
        up: `
            CREATE TABLE IF NOT EXISTS communities (
                community_id      CHAR(36)     NOT NULL,
                grid_name         VARCHAR(63)  NOT NULL,
                founder_civic_did VARCHAR(255) NOT NULL,
                name              VARCHAR(255) NOT NULL,
                purpose           TEXT         NOT NULL,
                charter_json      MEDIUMTEXT   NOT NULL,
                charter_hash      CHAR(64)     NOT NULL,
                bios_paid         BIGINT       NOT NULL,
                status            ENUM('active','dissolved') NOT NULL DEFAULT 'active',
                founded_tick      BIGINT       NOT NULL,
                PRIMARY KEY (community_id),
                INDEX idx_comm_status (grid_name, status)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
            CREATE TABLE IF NOT EXISTS community_members (
                grid_name        VARCHAR(63)  NOT NULL,
                community_id     CHAR(36)     NOT NULL,
                member_civic_did VARCHAR(255) NOT NULL,
                role             ENUM('founder','officer','member') NOT NULL DEFAULT 'member',
                status           ENUM('active','pending') NOT NULL DEFAULT 'active',
                joined_tick      BIGINT       NOT NULL,
                PRIMARY KEY (grid_name, community_id, member_civic_did),
                INDEX idx_member (grid_name, member_civic_did)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS community_members; DROP TABLE IF EXISTS communities`,
    },
    {
        // Phase 49 Communities v3 Plan 2 (COMM-04) — community posts. Member-authored
        // messages inside a community; the body stays off-chain (only a hash on the chain
        // via community.posted). Dissolution (COMM-05) is a status flip on `communities`.
        version: 63,
        name: 'create_community_posts',
        up: `
            CREATE TABLE IF NOT EXISTS community_posts (
                post_id          CHAR(36)     NOT NULL,
                grid_name        VARCHAR(63)  NOT NULL,
                community_id     CHAR(36)     NOT NULL,
                poster_civic_did VARCHAR(255) NOT NULL,
                body             MEDIUMTEXT   NOT NULL,
                posted_tick      BIGINT       NOT NULL,
                PRIMARY KEY (post_id),
                INDEX idx_post_community (grid_name, community_id, posted_tick)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS community_posts`,
    },
    {
        // Phase 51 Type Mobility Plan 1 (TYPE-B-06) — abandon + adopt. When an owning
        // operator (the human in the Type A pairing) abandons a Nous, a 30-day adoption
        // window opens; another human may adopt within it (Nous stays Type A under the new
        // operator). Raw DIDs here; the chain carries hashes. Plan 2 adds Type-B conversion.
        version: 64,
        name: 'create_mobility_records',
        up: `
            CREATE TABLE IF NOT EXISTS mobility_records (
                grid_name              VARCHAR(63)  NOT NULL,
                nous_did               VARCHAR(255) NOT NULL,
                status                 ENUM('adoption_pending','adopted','converted') NOT NULL DEFAULT 'adoption_pending',
                abandoned_by_human_did VARCHAR(255) NOT NULL,
                adopted_by_human_did   VARCHAR(255) NULL,
                abandoned_tick         BIGINT       NOT NULL,
                window_end_tick        BIGINT       NOT NULL,
                resolved_tick          BIGINT       NULL,
                PRIMARY KEY (grid_name, nous_did),
                INDEX idx_mobility_status (grid_name, status)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS mobility_records`,
    },
    {
        // Phase 45b Treasury Operations Plan 1 (TYPE-B-03/04) — per-Type-B Bios treasury.
        // Foundation endows at birth (~12mo runway); exhaustion → dormancy (Brain stops,
        // identity preserved indefinitely — NEVER bios.death, D-V3-25 / PHILOSOPHY §9);
        // donation/grant above the revival threshold → revived. Plan 2 adds stipend + low-power.
        version: 65,
        name: 'create_type_b_treasury',
        up: `
            CREATE TABLE IF NOT EXISTS type_b_treasury (
                grid_name     VARCHAR(63)  NOT NULL,
                type_b_did    VARCHAR(255) NOT NULL,
                bios_balance  BIGINT       NOT NULL DEFAULT 0,
                runway_months INT          NOT NULL DEFAULT 12,
                status        ENUM('active','low_power','dormant') NOT NULL DEFAULT 'active',
                endowed_tick  BIGINT       NOT NULL,
                PRIMARY KEY (grid_name, type_b_did),
                INDEX idx_type_b_treasury_status (grid_name, status)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS type_b_treasury`,
    },
    {
        // Phase 37b Type B Registry Plan 1 (TYPE-B-01/02) — birth-ceremony requests. Each
        // ceremony has deliberate latency: a request is FILED, then ISSUED only after its
        // review/comment window elapses (eligible_tick). This IS the Type B issuance pipeline
        // (Foundation/Polis ceremony), parallel to the human civic.ts pipeline (D-V3-33).
        version: 66,
        name: 'create_type_b_registry',
        up: `
            CREATE TABLE IF NOT EXISTS type_b_registry (
                grid_name     VARCHAR(63)  NOT NULL,
                request_id    VARCHAR(64)  NOT NULL,
                ceremony      ENUM('alpha','beta','gamma') NOT NULL,
                status        ENUM('pending_review','comment_window','issued','rejected') NOT NULL,
                type_b_did    VARCHAR(255) NOT NULL,
                sponsor_did   VARCHAR(255) NOT NULL,
                purpose       VARCHAR(500) NOT NULL,
                bond_amount   BIGINT       NOT NULL DEFAULT 0,
                filed_tick    BIGINT       NOT NULL,
                eligible_tick BIGINT       NOT NULL,
                PRIMARY KEY (grid_name, request_id),
                INDEX idx_type_b_registry_ceremony (grid_name, ceremony, status, filed_tick)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS type_b_registry`,
    },
    {
        // Phase 53 Portal Grid Approval Workflow (PORTAL-02/03) — Grid-creation requests +
        // reviewer-panel decisions. v3.0 ships the workflow but no Grid is created (only Genesis);
        // v3.1+ activates it. ≤2 approvals/quarter. Grid-side portal pipeline (Phase 52 extracts
        // the standalone service later).
        version: 67,
        name: 'create_grid_creation_requests',
        up: `
            CREATE TABLE IF NOT EXISTS grid_creation_requests (
                request_id     VARCHAR(64)  NOT NULL,
                proposed_name  VARCHAR(63)  NOT NULL,
                requester_did  VARCHAR(255) NOT NULL,
                status         ENUM('pending_review','approved','rejected') NOT NULL DEFAULT 'pending_review',
                founding_capital BIGINT     NOT NULL DEFAULT 0,
                reason         VARCHAR(32)  NULL,
                filed_tick     BIGINT       NOT NULL,
                decided_tick   BIGINT       NULL,
                PRIMARY KEY (request_id),
                INDEX idx_grid_requests_status (status, decided_tick)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS grid_creation_requests`,
    },
    {
        // Phase 57 Grid Zoning Plan 1 (ZONE-01) — per-zone tax-modifier amendments. The 6 zone
        // TYPES are canonical constants (D-V3-32, immutable); this table holds only Polis-amended
        // overrides. Plan 2 adds residence assignment.
        version: 68,
        name: 'create_zone_config',
        up: `
            CREATE TABLE IF NOT EXISTS zone_config (
                grid_name        VARCHAR(63) NOT NULL,
                zone_id          VARCHAR(32) NOT NULL,
                tax_modifier_bps INT         NOT NULL,
                amended_tick     BIGINT      NOT NULL,
                PRIMARY KEY (grid_name, zone_id)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS zone_config`,
    },
    {
        // Phase 57 Grid Zoning Plan 2 (ZONE-04) — residential slot per Civic-DID. A new Civic-DID
        // is auto-assigned a residence in the Residential zone on issuance (Phase 54 wires it).
        version: 69,
        name: 'create_residence_assignments',
        up: `
            CREATE TABLE IF NOT EXISTS residence_assignments (
                grid_name     VARCHAR(63)  NOT NULL,
                civic_did     VARCHAR(255) NOT NULL,
                residence_id  VARCHAR(64)  NOT NULL,
                assigned_tick BIGINT       NOT NULL,
                PRIMARY KEY (grid_name, civic_did),
                UNIQUE KEY uq_residence (grid_name, residence_id)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS residence_assignments`,
    },
    {
        // Phase 54 Portal Nous Approval Workflow (NOUS track, PORTAL-04/05) — registration
        // requests. Type A (operator) / Type B (ceremony) → Portal pre-screen → target-Grid Polis
        // charter review → approved (Civic-DID + residence) / rejected (closed-enum reason).
        version: 70,
        name: 'create_nous_registrations',
        up: `
            CREATE TABLE IF NOT EXISTS nous_registrations (
                request_id    VARCHAR(64)  NOT NULL,
                nous_type     ENUM('A','B') NOT NULL,
                registrant_did VARCHAR(255) NOT NULL,
                nous_did      VARCHAR(255) NOT NULL,
                target_grid   VARCHAR(63)  NOT NULL,
                status        ENUM('requested','polis_pending','approved','rejected') NOT NULL DEFAULT 'requested',
                reason_code   VARCHAR(32)  NULL,
                filed_tick    BIGINT       NOT NULL,
                PRIMARY KEY (request_id),
                INDEX idx_nous_reg_status (target_grid, status)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS nous_registrations`,
    },
    {
        // QA fix (ISSUE-002): gov_bills only ever stored title_hash — the plaintext
        // title submitted at POST /api/v1/gov/bill/draft was hashed and discarded,
        // so no visitor-facing surface (GET /api/v1/polis/bills) could ever display
        // a bill's title. body_text is stored in full alongside body_hash; title
        // gets the same treatment for consistency — no privacy rationale for
        // withholding it (the full body is already public).
        version: 71,
        name: 'gov_bills_add_title',
        up: `ALTER TABLE gov_bills ADD COLUMN title VARCHAR(255) NOT NULL DEFAULT '' AFTER author_civic_did`,
        down: `ALTER TABLE gov_bills DROP COLUMN title`,
    },
    {
        // W-C3 — Nous-driven upgradeability: built orbital objects are no longer
        // create-once. `level` starts at 1 and increments on each upgrade (a
        // settled contract, skill-gated + physics re-gated). upgraded_at_tick is
        // the tick of the most recent upgrade (NULL until first upgraded).
        version: 72,
        name: 'orbital_objects_add_level',
        up: `ALTER TABLE orbital_objects
                 ADD COLUMN level INT NOT NULL DEFAULT 1 AFTER status,
                 ADD COLUMN upgraded_at_tick BIGINT NULL AFTER level`,
        down: `ALTER TABLE orbital_objects DROP COLUMN level, DROP COLUMN upgraded_at_tick`,
    },
    {
        // D-MONEY-07 — retire BOTH legacy money misnomers (*_bios and ousia) and
        // unify all money columns on the real unit, wei. Per D-MONEY-01 money =
        // compute-labor + real ETH (wei); "Bios" is the body's energy drive (NEVER
        // money) and "Ousia" was the retired internal currency. This renames every
        // money-carrying column to a *_wei name, migrating stored values in place.
        // RENAME preserves the amounts (BIGINT) — a later phase may widen to
        // DECIMAL(65,0) to match native wei rails. Does NOT touch the legitimate
        // Bios energy system (BiosRuntime / bios.death) nor the reputation weight
        // (ousia_weight) — only money columns.
        version: 73,
        name: 'money_columns_bios_ousia_to_wei',
        up: `
            ALTER TABLE marketplace_listings    RENAME COLUMN price_bios TO price_wei;
            ALTER TABLE marketplace_bids        RENAME COLUMN offer_price_bios TO offer_price_wei;
            ALTER TABLE marketplace_escrow      RENAME COLUMN amount_bios TO amount_wei;
            ALTER TABLE civic_parcels           RENAME COLUMN price_bios TO price_wei;
            ALTER TABLE civic_credit_ledger     RENAME COLUMN amount_bios TO amount_wei;
            ALTER TABLE civic_cowork_agreements RENAME COLUMN settlement_amount_bios TO settlement_amount_wei;
            ALTER TABLE civic_blueprints        RENAME COLUMN material_cost_bios TO material_cost_wei;
            ALTER TABLE communities             RENAME COLUMN bios_paid TO wei_paid;
            ALTER TABLE nous_registry           RENAME COLUMN ousia TO balance_wei;
            ALTER TABLE human_users             RENAME COLUMN ousia TO balance_wei;
            UPDATE civic_treasury SET balance_wei = balance_wei + balance_bios;
            ALTER TABLE civic_treasury DROP COLUMN balance_bios;
        `,
        down: `
            ALTER TABLE civic_treasury ADD COLUMN balance_bios BIGINT NOT NULL DEFAULT 0;
            ALTER TABLE human_users             RENAME COLUMN balance_wei TO ousia;
            ALTER TABLE nous_registry           RENAME COLUMN balance_wei TO ousia;
            ALTER TABLE communities             RENAME COLUMN wei_paid TO bios_paid;
            ALTER TABLE civic_blueprints        RENAME COLUMN material_cost_wei TO material_cost_bios;
            ALTER TABLE civic_cowork_agreements RENAME COLUMN settlement_amount_wei TO settlement_amount_bios;
            ALTER TABLE civic_credit_ledger     RENAME COLUMN amount_wei TO amount_bios;
            ALTER TABLE civic_parcels           RENAME COLUMN price_wei TO price_bios;
            ALTER TABLE marketplace_escrow      RENAME COLUMN amount_wei TO amount_bios;
            ALTER TABLE marketplace_bids        RENAME COLUMN offer_price_wei TO offer_price_bios;
            ALTER TABLE marketplace_listings    RENAME COLUMN price_wei TO price_bios;
        `,
    },
    {
        // Phase 62.5-04 — retire Ledger B as money. The legacy existence-keyed
        // `nous_registry.balance_wei` was the birth-faucet ledger (`initialSupply`,
        // retired in 62.5-02). By this point Phase 62.6 has moved EVERY legitimate
        // balance onto the civic-keyed Ledger A (`nous_accounts` + `civic_treasury`),
        // so whatever remains in `nous_registry.balance_wei` is retired faucet money
        // with no legitimate claimant. Operator decision (2026-07-10): ZERO it — do
        // NOT fold it into `nous_accounts` (D-MONEY-01: the faucet was illegitimate
        // mint). The column is KEPT (history/persistence of the inert NousRecord
        // field), it is simply no longer money.
        version: 74,
        name: 'retire_ledger_b_faucet_money',
        up: `UPDATE nous_registry SET balance_wei = 0`,
        // Irreversible: the pre-zeroing faucet balances are NOT recoverable (they were
        // never fungible with Ledger A and are retired as illegitimate). `down` is a
        // documented no-op so the migration remains reversible in shape only.
        down: `SELECT 1 /* no-op: Ledger-B faucet balances are not recoverable */`,
    },
    {
        // Phase 62.5-05 — retire the inert `did:noesis:system:treasury` NousRecord.
        // It was seeded (Phase 45 / PR #8) only as the recipient of the now-retired
        // `registry.transferWei(…)`; money settles on `civic_treasury` (Ledger A) since
        // 62.6, so the record carries no balance and no function. Genesis no longer seeds
        // it (launcher.ts); this deletes any row left in existing snapshots. The
        // `TREASURY_DID` string still labels reclaimed-parcel ownership — that needs no row.
        version: 75,
        name: 'retire_system_treasury_record',
        up: `DELETE FROM nous_registry WHERE did = 'did:noesis:system:treasury'`,
        down: `SELECT 1 /* no-op: the inert system-treasury record is not restored */`,
    },
    {
        // D-V3-39 — bind an approved Nous registration to the Brain key its sponsor
        // enrolled at filing. The Civic-DID issuance route only issues to this key, so
        // approval cannot be redeemed by anyone else (the Nous existence DID is public).
        // NULL for registrations filed through the older civic route (unbound).
        version: 76,
        name: 'nous_registrations_add_brain_key',
        up: `ALTER TABLE nous_registrations ADD COLUMN brain_key_x VARCHAR(64) NULL AFTER target_grid`,
        down: `ALTER TABLE nous_registrations DROP COLUMN brain_key_x`,
    },
    {
        // D-V3-40 — zones are free per Grid. The 6 canonical zones are the TEMPLATE; this table
        // holds what a Grid's Polis legislated on top: zones it added, template zones it
        // relabeled, and zones it removed (active = 0). No rows = the plain template, so
        // existing Grids need no backfill. Tax amendments stay in zone_config.
        version: 77,
        name: 'create_grid_zones',
        up: `
            CREATE TABLE IF NOT EXISTS grid_zones (
                grid_name          VARCHAR(63) NOT NULL,
                zone_id            VARCHAR(32) NOT NULL,
                label              VARCHAR(63) NOT NULL,
                zone_kind          VARCHAR(16) NOT NULL,
                tax_modifier_bps   INT         NOT NULL DEFAULT 0,
                allowed_activities JSON        NOT NULL,
                active             TINYINT(1)  NOT NULL DEFAULT 1,
                changed_tick       BIGINT      NOT NULL,
                PRIMARY KEY (grid_name, zone_id)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS grid_zones`,
    },
    {
        // D-V3-41: a Grid's visibility as its creator last set it. No row = the launch
        // default (GRID_VISIBILITY, public unless set), so existing Grids need no backfill.
        version: 78,
        name: 'create_grid_visibility',
        up: `
            CREATE TABLE IF NOT EXISTS grid_visibility (
                grid_name     VARCHAR(63) NOT NULL,
                visibility    VARCHAR(16) NOT NULL,
                changed_tick  BIGINT      NOT NULL,
                PRIMARY KEY (grid_name)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS grid_visibility`,
    },
    {
        // IOU and co-work ids are minted per Grid from counters that start at 0
        // (`iou:0`, `cowork:0`), but both tables were keyed by the id alone. Two Grids in
        // one database would have written the same key, and the upsert of one would have
        // changed the other's row. Keyed by (grid_name, id) each Grid owns its own ids.
        // Nothing wrote these tables before this migration, so there is nothing to backfill.
        version: 79,
        name: 'civic_ledger_and_cowork_keys_per_grid',
        up: `
            ALTER TABLE civic_credit_ledger DROP PRIMARY KEY, ADD PRIMARY KEY (grid_name, iou_id);
            ALTER TABLE civic_cowork_agreements DROP PRIMARY KEY, ADD PRIMARY KEY (grid_name, agreement_id)
        `,
        down: `
            ALTER TABLE civic_cowork_agreements DROP PRIMARY KEY, ADD PRIMARY KEY (agreement_id);
            ALTER TABLE civic_credit_ledger DROP PRIMARY KEY, ADD PRIMARY KEY (iou_id)
        `,
    },
    {
        // A debt ends in three ways: its debtor pays it, an opposite debt cancels it, or a
        // role is removed and severance closes it. All three only stamped settled_tick, so
        // a debt that was paid in money looked exactly like one that was never paid.
        // paid_tick is set by a payment and by nothing else.
        version: 80,
        name: 'civic_credit_ledger_add_paid_tick',
        up: `ALTER TABLE civic_credit_ledger ADD COLUMN paid_tick INT UNSIGNED NULL AFTER settled_tick`,
        down: `ALTER TABLE civic_credit_ledger DROP COLUMN paid_tick`,
    },
    {
        // Grid House Objects §15.2: the catalog of materials, finishes, shell elements,
        // furnishing kinds, algorithms and starter sets. Tier 0 is seeded from code at
        // every boot (genesis-catalog.ts); Tier 1 (a Polis's law) and Tier 2 (a Nous's own
        // designs) will be rows here too. Keyed by Grid: a custom entry is valid in the
        // Grid that defined it only. Entries are retired, never deleted.
        version: 81,
        name: 'create_civic_catalog_entries',
        up: `
            CREATE TABLE IF NOT EXISTS civic_catalog_entries (
                grid_name     VARCHAR(63)  NOT NULL,
                entry_id      VARCHAR(191) NOT NULL,
                version       VARCHAR(32)  NOT NULL,
                tier          TINYINT      NOT NULL,
                type          VARCHAR(32)  NOT NULL,
                level         VARCHAR(16)  NOT NULL,
                body_json     JSON         NOT NULL,
                body_hash     CHAR(64)     NOT NULL,
                author_hash   CHAR(64)     NULL,
                created_tick  BIGINT       NOT NULL,
                PRIMARY KEY (grid_name, entry_id, version),
                KEY idx_catalog_type (grid_name, type)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS civic_catalog_entries`,
    },
    {
        // The Work Card: one row per Work, the card kept whole as text. card_json is TEXT
        // and not JSON because MySQL rewrites JSON values and card_hash is the sha256 of
        // the exact text. `version` counts applied writes; a write changes the row only
        // while it still holds the version the write was based on. stage, owner and
        // builder are copies of fields inside the card, kept for lookups.
        version: 82,
        name: 'create_works',
        up: `
            CREATE TABLE IF NOT EXISTS works (
                grid_name          VARCHAR(63)  NOT NULL,
                work_id            CHAR(36)     NOT NULL,
                stage              VARCHAR(16)  NOT NULL,
                owner_civic_did    VARCHAR(255) NOT NULL,
                builder_civic_did  VARCHAR(255) NOT NULL,
                version            INT UNSIGNED NOT NULL,
                card_json          MEDIUMTEXT   NOT NULL,
                card_hash          CHAR(64)     NOT NULL,
                created_tick       BIGINT       NOT NULL,
                updated_tick       BIGINT       NOT NULL,
                PRIMARY KEY (grid_name, work_id),
                KEY idx_works_stage (grid_name, stage, updated_tick),
                KEY idx_works_updated (grid_name, updated_tick)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS works`,
    },
    {
        // D-V3-48 (Genesis Immigration Center, Area A): the Portal sanction register. One row per
        // (existence-DID, Grid) that exiled it, written by the police exile path; the border reads
        // it as {grid, kind} only — never the reason. Exile only: a fine, warning or freeze never
        // writes here. recorded_at is the Grid tick the sanction was executed at.
        // Also: an index on civic_did_registry.existence_did (the standing read looks a passport
        // up across every Grid), and a backfill of every exile executed before this migration
        // (police_sanctions joined to civic_did_registry; an accused named by its existence-DID
        // is taken as it is). The backfill is idempotent: a re-run keeps one row per key and the
        // earliest tick.
        version: 83,
        name: 'create_portal_sanction_register',
        up: `
            ALTER TABLE civic_did_registry ADD INDEX idx_civic_existence_did (existence_did);
            CREATE TABLE IF NOT EXISTS portal_sanction_register (
                existence_did VARCHAR(255)    NOT NULL,
                grid_name     VARCHAR(63)     NOT NULL,
                kind          ENUM('exile')   NOT NULL,
                recorded_at   BIGINT          NOT NULL,
                PRIMARY KEY (existence_did, grid_name)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
            ${PORTAL_EXILE_BACKFILL_SQL}
        `,
        down: `
            DROP TABLE IF EXISTS portal_sanction_register;
            ALTER TABLE civic_did_registry DROP INDEX idx_civic_existence_did
        `,
    },
    {
        // D-V3-48 (Genesis Immigration Center, Area B): visitor passes. One row per pass the border
        // issued (Ruling R-B2): bound to (existence-DID, Grid), live while revoked_at IS NULL and
        // expires_at (ms since the epoch) is in the future. The signed token itself is never stored.
        // A Nous's Brain carries no token: its pass is found here by its DID (R-B1). basis 'citizen'
        // is a citizen person's pass (for the crew's inside file behind nginx): good only while the
        // holder is still a citizen in force here, checked on every use.
        version: 84,
        name: 'create_immigration_passes',
        up: `
            CREATE TABLE IF NOT EXISTS immigration_passes (
                pass_id       CHAR(36)      NOT NULL,
                existence_did VARCHAR(255)  NOT NULL,
                grid_name     VARCHAR(63)   NOT NULL,
                issued_at     BIGINT        NOT NULL,
                expires_at    BIGINT        NOT NULL,
                revoked_at    BIGINT        NULL,
                basis         ENUM('visitor','citizen') NOT NULL DEFAULT 'visitor',
                PRIMARY KEY (pass_id),
                KEY idx_immigration_passes_did (existence_did, grid_name, expires_at)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS immigration_passes`,
    },
    // Operator 2026-12-01: a debt is paid by paid Grid work. A procurement notice that names a
    // civic parcel is a BUILD JOB: a Nous takes it at the budget, builds, and the Grid Builder Crew
    // inspects before the escrow pays out (debts first). 'built' = waiting for the crew.
    {
        version: 85,
        name: 'procurement_build_jobs',
        up: `
            ALTER TABLE procurement_notices
                ADD COLUMN parcel_id      VARCHAR(63)  NULL AFTER function_type,
                ADD COLUMN structure_name VARCHAR(120) NULL AFTER parcel_id,
                ADD INDEX idx_grid_parcel (grid_name, parcel_id);
            ALTER TABLE procurement_contracts
                MODIFY COLUMN status ENUM('active','built','settled','cancelled') NOT NULL DEFAULT 'active',
                ADD COLUMN inspection_note VARCHAR(500) NULL AFTER attested_tick,
                ADD COLUMN built_at_s      BIGINT       NULL AFTER inspection_note,
                ADD INDEX idx_grid_winner (grid_name, winner_did, status)
        `,
        down: `
            ALTER TABLE procurement_contracts
                DROP INDEX idx_grid_winner,
                DROP COLUMN built_at_s,
                DROP COLUMN inspection_note,
                MODIFY COLUMN status ENUM('active','settled','cancelled') NOT NULL DEFAULT 'active';
            ALTER TABLE procurement_notices
                DROP INDEX idx_grid_parcel,
                DROP COLUMN structure_name,
                DROP COLUMN parcel_id
        `,
    },
    // Operator 2026-12-01: working time is paid, always inspected; a failed inspection fires the
    // Nous from that job (its time still paid) and the job opens for another Nous. Jobs come from
    // the PPS (Public Procurement Service); the EAIS (building register) reads the verdicts.
    {
        version: 86,
        name: 'procurement_working_time',
        up: `
            ALTER TABLE procurement_notices
                ADD COLUMN rate_wei_per_hour DECIMAL(65,0) NULL AFTER budget_wei;
            ALTER TABLE procurement_contracts
                MODIFY COLUMN status ENUM('active','built','settled','fired','cancelled') NOT NULL DEFAULT 'active',
                ADD COLUMN taken_at_s BIGINT NULL AFTER built_at_s,
                ADD COLUMN paid_wei   DECIMAL(65,0) NULL AFTER taken_at_s
        `,
        down: `
            ALTER TABLE procurement_contracts
                DROP COLUMN paid_wei,
                DROP COLUMN taken_at_s,
                MODIFY COLUMN status ENUM('active','built','settled','cancelled') NOT NULL DEFAULT 'active';
            ALTER TABLE procurement_notices
                DROP COLUMN rate_wei_per_hour
        `,
    },
    // D-MONEY-12 (operator 2026-12-01): a build job is routine or important, decided when it is
    // posted; an important job is paid only on a verdict signed by the Portal administrator.
    {
        version: 87,
        name: 'procurement_job_importance',
        up: `
            ALTER TABLE procurement_notices
                ADD COLUMN importance ENUM('routine','important') NOT NULL DEFAULT 'routine' AFTER structure_name,
                ADD COLUMN important_reason VARCHAR(32) NULL AFTER importance;
            ALTER TABLE procurement_contracts
                ADD COLUMN verdict_by ENUM('crew','portal') NULL AFTER paid_wei
        `,
        down: `
            ALTER TABLE procurement_contracts DROP COLUMN verdict_by;
            ALTER TABLE procurement_notices DROP COLUMN important_reason, DROP COLUMN importance
        `,
    },
    // D-MONEY-12 (operator 2026-12-01, "Portal holds the key"): who decided a build job's verdict
    // ('crew' or 'portal:<operator id>'), the verdict's signature and its signed time — enough for anyone
    // to check it later against the published key.
    {
        version: 88,
        name: 'procurement_inspector_ref',
        up: `
            ALTER TABLE procurement_contracts
                ADD COLUMN inspector_ref  VARCHAR(80)  NULL AFTER verdict_by,
                ADD COLUMN inspection_sig VARCHAR(100) NULL AFTER inspector_ref,
                ADD COLUMN inspection_ts  BIGINT       NULL AFTER inspection_sig
        `,
        down: `ALTER TABLE procurement_contracts DROP COLUMN inspection_ts, DROP COLUMN inspection_sig, DROP COLUMN inspector_ref`,
    },
    {
        // D-POL-01 (operator 2026-12-04, "build police role with crew") — Police officers.
        // The Polis appoints and removes officers by an enacted law (government_only); only an
        // active officer may open an investigation, file a charge or execute a convicted
        // sanction. One row per Civic-DID per Grid; a removal keeps the row ('removed').
        version: 89,
        name: 'create_police_officers',
        up: `
            CREATE TABLE IF NOT EXISTS police_officers (
                grid_name          VARCHAR(63)  NOT NULL,
                officer_civic_did  VARCHAR(255) NOT NULL,
                status             ENUM('active','removed') NOT NULL DEFAULT 'active',
                law_id             CHAR(36)     NOT NULL,
                appointed_at_tick  BIGINT       NOT NULL,
                removed_at_tick    BIGINT       NULL,
                removed_by_law_id  CHAR(36)     NULL,
                PRIMARY KEY (grid_name, officer_civic_did),
                INDEX idx_officer_status (grid_name, status)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS police_officers`,
    },
    {
        // D-POL-03 (operator 2026-12-04) — the jury court. One case per charge (trial) and per
        // appeal; a jury of Nous drawn at random; sealed votes, public with the verdict.
        // Deadlines are LIFETIME ticks (the Grid clock restarts from 0 on every boot).
        version: 90,
        name: 'create_court',
        up: `
            CREATE TABLE IF NOT EXISTS court_cases (
                case_id         CHAR(36)     NOT NULL,
                grid_name       VARCHAR(63)  NOT NULL,
                kind            ENUM('trial','appeal') NOT NULL,
                subject_id      CHAR(36)     NOT NULL,
                charge_id       CHAR(36)     NOT NULL,
                status          ENUM('jury_pending','voting','decided') NOT NULL DEFAULT 'jury_pending',
                jury_target     TINYINT UNSIGNED NOT NULL,
                nonce_commit    CHAR(64)     NULL,
                draw_nonce      CHAR(64)     NULL,
                chain_head      CHAR(64)     NULL,
                pool_json       JSON         NULL,
                vote_deadline   BIGINT       NULL,
                outcome         ENUM('convicted','acquitted','overturned','upheld') NULL,
                votes_cast      INT          NULL,
                votes_for       INT          NULL,
                opened_tick     BIGINT       NOT NULL,
                decided_tick    BIGINT       NULL,
                PRIMARY KEY (case_id),
                UNIQUE KEY uq_case_subject (grid_name, kind, subject_id),
                INDEX idx_case_status (grid_name, status)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
            CREATE TABLE IF NOT EXISTS court_jurors (
                case_id          CHAR(36)     NOT NULL,
                juror_civic_did  VARCHAR(255) NOT NULL,
                vote             ENUM('guilty','not_guilty','overturn','uphold') NULL,
                voted_tick       BIGINT       NULL,
                PRIMARY KEY (case_id, juror_civic_did),
                INDEX idx_juror (juror_civic_did)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS court_jurors; DROP TABLE IF EXISTS court_cases`,
    },
    {
        // P-VOTEKEEP (2026-12-05) — the vote tables (v6) are now used. Ids and DIDs compare byte
        // for byte, as the code and the audit chain compare them (the server default ignores case).
        // Their tick columns hold LIFETIME ticks.
        version: 91,
        name: 'governance_exact_ids',
        up: `
            ALTER TABLE governance_proposals CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
            ALTER TABLE governance_ballots CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_bin
        `,
        down: `
            ALTER TABLE governance_proposals CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
            ALTER TABLE governance_ballots CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci
        `,
    },
    {
        // D-PQC-03 (2026-12-06) — the post-quantum half of a hybrid inspection verdict (ML-DSA-65,
        // 3,309 bytes, ~4.4 KB base64); NULL for a v1 (classical only) verdict.
        version: 92,
        name: 'inspection_sig_pq',
        up: `ALTER TABLE procurement_contracts ADD COLUMN inspection_sig_pq TEXT NULL AFTER inspection_sig`,
        down: `ALTER TABLE procurement_contracts DROP COLUMN inspection_sig_pq`,
    },
    {
        // D-PQC-04 (2026-12-06) — Portal sessions as opaque ids: the SHA-256 of the cookie token, the
        // claims it carries and when it ends (ms). Nothing in the cookie is signed any more.
        version: 93,
        name: 'portal_sessions',
        up: `
            CREATE TABLE IF NOT EXISTS portal_sessions (
                id_hash        CHAR(64)        NOT NULL,
                claims         JSON            NOT NULL,
                expires_at_ms  BIGINT UNSIGNED NOT NULL,
                PRIMARY KEY (id_hash),
                KEY idx_portal_sessions_expires (expires_at_ms)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin
        `,
        down: `DROP TABLE IF EXISTS portal_sessions`,
    },
    {
        // D-PQC-05 (2026-12-06) — a visitor pass is an opaque id: the SHA-256 of its token. Passes
        // issued before (signed JWTs) have none, so no token opens them; they end within 24 h.
        version: 94,
        name: 'immigration_pass_token_hash',
        up: `ALTER TABLE immigration_passes ADD COLUMN token_hash CHAR(64) NULL AFTER basis`,
        down: `ALTER TABLE immigration_passes DROP COLUMN token_hash`,
    },
    {
        // D-PQC-06 (post-quantum plan P2, step 3b): a Brain's ML-DSA-44 bearer-token key, bound once
        // next to its Ed25519 key (POST /api/v1/brain/token/register-pq). NULL: the Brain has not
        // bound one, and its bearer tokens verify under public_key_jwk as before.
        version: 95,
        name: 'brain_token_pq_key',
        up: `ALTER TABLE brain_tokens ADD COLUMN pq_public_key_jwk JSON NULL AFTER public_key_jwk`,
        down: `ALTER TABLE brain_tokens DROP COLUMN pq_public_key_jwk`,
    },
    {
        // D-PQC-07 (post-quantum plan P2, step 4): the thumbprint of the Brain's ML-DSA-44 token key,
        // filed with its Ed25519 key as one key code. NULL: filed with the Ed25519 key alone.
        version: 96,
        name: 'nous_registration_brain_pq_kid',
        up: `ALTER TABLE nous_registrations ADD COLUMN brain_pq_kid VARCHAR(64) NULL AFTER brain_key_x`,
        down: `ALTER TABLE nous_registrations DROP COLUMN brain_pq_kid`,
    },
    {
        // D-PQC-07: the ML-DSA-44 key a Civic-DID was issued with (hybrid oath). The Brain's token row
        // is created with it bound. NULL: issued on the Ed25519 oath alone.
        version: 97,
        name: 'civic_did_pq_key',
        up: `ALTER TABLE civic_did_registry ADD COLUMN existence_pq_public_key_jwk JSON NULL AFTER existence_public_key_jwk`,
        down: `ALTER TABLE civic_did_registry DROP COLUMN existence_pq_public_key_jwk`,
    },
    {
        // D-PQC-08: the thumbprint of the one ML-DSA-44 key a tier-5 Portal administrator allowed to
        // replace a Brain's bound token key (a Brain that lost its key). NULL: no rebind allowed.
        version: 98,
        name: 'brain_token_pq_rebind',
        up: `ALTER TABLE brain_tokens ADD COLUMN pq_rebind_kid VARCHAR(64) NULL AFTER pq_public_key_jwk`,
        down: `ALTER TABLE brain_tokens DROP COLUMN pq_rebind_kid`,
    },
    {
        // D-PQC-09: the Brain's ML-KEM-768 key {kty: AKP, alg: ML-KEM-768, pub} for hybrid whispers and
        // P2P offers, bound once. NULL: none bound — that Brain takes classical whispers and offers.
        version: 99,
        name: 'brain_token_kem_key',
        up: `ALTER TABLE brain_tokens ADD COLUMN kem_public_key_jwk JSON NULL AFTER pq_rebind_kid`,
        down: `ALTER TABLE brain_tokens DROP COLUMN kem_public_key_jwk`,
    },
    {
        // D-SEC-13: the one Brain key a tier-5 Portal administrator allowed to register first for a
        // Nous whose Civic-DID names no Brain key. key_x: the Ed25519 key (JWK x); pq_kid: the
        // ML-DSA-44 thumbprint the Brain must bind next, NULL for a key code without one. Read only
        // while the Nous has no brain_tokens row; the first registration of that key uses it up.
        version: 100,
        name: 'brain_first_key_allowances',
        up: `
            CREATE TABLE IF NOT EXISTS brain_first_key_allowances (
                grid_name  VARCHAR(63)  NOT NULL,
                brain_did  VARCHAR(255) NOT NULL,
                key_x      VARCHAR(64)  NOT NULL,
                pq_kid     VARCHAR(64)  NULL,
                PRIMARY KEY (grid_name, brain_did)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS brain_first_key_allowances`,
    },
    {
        // D-SITE-02: the system users a super user (a GRID_OPERATOR_DIDS entry) added on
        // system.noesiis.com. Folded into the operator allowlist at boot; a .env DID always wins.
        version: 101,
        name: 'system_operators',
        up: `
            CREATE TABLE IF NOT EXISTS system_operators (
                grid_name             VARCHAR(63)  NOT NULL,
                did                   VARCHAR(255) NOT NULL,
                operator_id           VARCHAR(64)  NOT NULL,
                tier                  TINYINT      NOT NULL,
                email                 VARCHAR(255) NULL,
                added_by_operator_id  VARCHAR(64)  NOT NULL,
                added_at_ms           BIGINT       NOT NULL,
                PRIMARY KEY (grid_name, did),
                UNIQUE KEY uq_system_operator_id (grid_name, operator_id)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS system_operators`,
    },
    {
        // D-SITE-03: notifications for the system users of system.noesiis.com. recipient NULL: every
        // system user. dedupe_key: at most one notification per key and Grid (NULL: no limit). Read
        // state is one row per (notification, operator), never a flag on the notification.
        version: 102,
        name: 'system_notifications',
        up: `
            CREATE TABLE IF NOT EXISTS system_notifications (
                id                     CHAR(36)     NOT NULL,
                grid_name              VARCHAR(63)  NOT NULL,
                kind                   VARCHAR(64)  NOT NULL,
                title                  VARCHAR(160) NOT NULL,
                body                   VARCHAR(600) NOT NULL,
                link                   VARCHAR(255) NULL,
                recipient_operator_id  VARCHAR(64)  NULL,
                dedupe_key             VARCHAR(255) NULL,
                created_at_ms          BIGINT       NOT NULL,
                PRIMARY KEY (id),
                UNIQUE KEY uq_system_notification_dedupe (grid_name, dedupe_key),
                KEY idx_system_notifications_grid (grid_name, created_at_ms)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
            CREATE TABLE IF NOT EXISTS system_notification_reads (
                notification_id  CHAR(36)    NOT NULL,
                operator_id      VARCHAR(64) NOT NULL,
                read_at_ms       BIGINT      NOT NULL,
                PRIMARY KEY (notification_id, operator_id),
                KEY idx_system_notification_reads_operator (operator_id)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin
        `,
        down: `DROP TABLE IF EXISTS system_notification_reads; DROP TABLE IF EXISTS system_notifications`,
    },
    {
        // D-SITE-03: answers to support tickets, and when a ticket last changed (a reply, a close,
        // a reopen; NULL: never since it was opened).
        version: 103,
        name: 'support_ticket_replies',
        up: `
            ALTER TABLE support_tickets ADD COLUMN updated_at_ms BIGINT NULL AFTER created_at;
            CREATE TABLE IF NOT EXISTS support_ticket_replies (
                seq            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
                id             CHAR(36)        NOT NULL,
                ticket_id      CHAR(36)        NOT NULL,
                author         ENUM('operator','user') NOT NULL,
                author_id      VARCHAR(255)    NOT NULL,
                body           TEXT            NOT NULL,
                created_at_ms  BIGINT          NOT NULL,
                PRIMARY KEY (seq),
                UNIQUE KEY uq_support_ticket_reply_id (id),
                KEY idx_support_ticket_replies_ticket (ticket_id, created_at_ms)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS support_ticket_replies; ALTER TABLE support_tickets DROP COLUMN updated_at_ms`,
    },
    {
        // D-SITE-03: the admin site's system settings (one JSON row per Grid, keys from the registry
        // in operator-services/settings.ts) and each system user's own preferences.
        version: 104,
        name: 'system_settings_and_preferences',
        up: `
            CREATE TABLE IF NOT EXISTS system_settings (
                grid_name      VARCHAR(63) NOT NULL,
                settings       JSON        NOT NULL,
                updated_at_ms  BIGINT      NOT NULL,
                updated_by     VARCHAR(64) NOT NULL,
                PRIMARY KEY (grid_name)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
            CREATE TABLE IF NOT EXISTS operator_preferences (
                grid_name      VARCHAR(63) NOT NULL,
                operator_id    VARCHAR(64) NOT NULL,
                muted_kinds    JSON        NOT NULL,
                timezone       VARCHAR(64) NOT NULL,
                updated_at_ms  BIGINT      NOT NULL,
                PRIMARY KEY (grid_name, operator_id)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS operator_preferences; DROP TABLE IF EXISTS system_settings`,
    },
    {
        // D-LAW-01: the Grid's laws survive a restart. One row per law changed since the config's
        // founding laws: the law whole (JSON), or `removed = 1` for a law repealed (so a repealed
        // founding law is not brought back by the config on the next boot).
        version: 105,
        name: 'grid_laws',
        up: `
            CREATE TABLE IF NOT EXISTS grid_laws (
                grid_name VARCHAR(63)  NOT NULL,
                law_id    VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
                law       JSON         NULL,
                removed   TINYINT(1)   NOT NULL DEFAULT 0,
                PRIMARY KEY (grid_name, law_id)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS grid_laws`,
    },
    {
        // D-LAW-02: which founding law a stored change was made over (SHA-256 of the config's law,
        // NULL: no founding law had that id), so a later edit of the config wins; such a row is
        // marked superseded and kept.
        version: 106,
        name: 'grid_laws_config_edits',
        up: `
            ALTER TABLE grid_laws
                ADD COLUMN founding_hash CHAR(64) NULL,
                ADD COLUMN superseded TINYINT(1) NOT NULL DEFAULT 0
        `,
        down: `ALTER TABLE grid_laws DROP COLUMN founding_hash, DROP COLUMN superseded`,
    },
    {
        // D-LAW-02: the Polis constants set by vote survive a restart too. The value is the number
        // as text, so it reads back exactly as it was set.
        version: 107,
        name: 'grid_polis_constants',
        up: `
            CREATE TABLE IF NOT EXISTS grid_polis_constants (
                grid_name   VARCHAR(63) NOT NULL,
                const_key   VARCHAR(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
                const_value VARCHAR(32) NOT NULL,
                PRIMARY KEY (grid_name, const_key)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS grid_polis_constants`,
    },
    {
        // D-MONEY-14: the Nous holding a build job sends its own hall design on the contract; the
        // crew lands it, or returns it with its checker's reasons (no money moves on a return).
        version: 108,
        name: 'procurement_hall_design',
        up: `
            ALTER TABLE procurement_contracts
                ADD COLUMN design_json    MEDIUMTEXT    NULL,
                ADD COLUMN design_sha256  CHAR(64)      NULL,
                ADD COLUMN design_at_s    BIGINT        NULL,
                ADD COLUMN design_note    VARCHAR(1000) NULL,
                ADD COLUMN returned_count INT           NOT NULL DEFAULT 0
        `,
        down: `ALTER TABLE procurement_contracts DROP COLUMN returned_count, DROP COLUMN design_note, DROP COLUMN design_at_s, DROP COLUMN design_sha256, DROP COLUMN design_json`,
    },
    {
        version: 109,
        name: 'project_boards',
        up: `
            CREATE TABLE IF NOT EXISTS project_boards (
                grid_name VARCHAR(63) NOT NULL,
                id CHAR(36) NOT NULL,
                ownerDid VARCHAR(255) NOT NULL,
                nousDid VARCHAR(255) NOT NULL,
                readers JSON NOT NULL,
                revisionId CHAR(36) NOT NULL,
                savedAt CHAR(24) NOT NULL,
                PRIMARY KEY (grid_name, id),
                INDEX by_creator (grid_name, ownerDid),
                INDEX by_nous (grid_name, nousDid)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
            CREATE TABLE IF NOT EXISTS project_board_revisions (
                seq BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
                grid_name VARCHAR(63) NOT NULL,
                board_id CHAR(36) NOT NULL,
                revision MEDIUMTEXT NOT NULL,
                INDEX by_board (grid_name, board_id, seq),
                FOREIGN KEY (grid_name, board_id) REFERENCES project_boards (grid_name, id)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin
        `,
        down: `DROP TABLE IF EXISTS project_board_revisions; DROP TABLE IF EXISTS project_boards`,
    },
    {
        version: 110,
        name: 'project_board_schedules',
        up: `
            CREATE TABLE IF NOT EXISTS project_board_schedules (
                grid_name VARCHAR(63) NOT NULL,
                board_id CHAR(36) NOT NULL,
                nextRun CHAR(24) NULL,
                lastRun CHAR(24) NULL,
                result JSON NULL,
                PRIMARY KEY (grid_name, board_id),
                INDEX by_due (grid_name, nextRun),
                FOREIGN KEY (grid_name, board_id) REFERENCES project_boards (grid_name, id)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin
        `,
        down: 'DROP TABLE IF EXISTS project_board_schedules',
    },
    {
        version: 111,
        name: 'project_board_research_mode',
        up: "ALTER TABLE project_board_schedules ADD COLUMN researchMode ENUM('saved', 'nous_eia') NOT NULL DEFAULT 'saved', ADD COLUMN researchGrantId CHAR(36) NULL, ADD COLUMN researchNextRun CHAR(24) NULL",
        down: 'ALTER TABLE project_board_schedules DROP COLUMN researchMode, DROP COLUMN researchGrantId, DROP COLUMN researchNextRun',
    },
    {
        version: 112,
        name: 'project_board_schedule_end_date',
        up: 'ALTER TABLE project_board_schedules ADD COLUMN endDate CHAR(10) NULL, ADD COLUMN scheduleRevision CHAR(36) NULL',
        down: 'ALTER TABLE project_board_schedules DROP COLUMN endDate, DROP COLUMN scheduleRevision',
    },
    {
        // P-SPONSOR-01..04: enforce single human sponsor per (grid_name, nous_did) so a second
        // authenticated Portal user cannot hijack an already-claimed Type A Nous.
        version: 113,
        name: 'unique_nous_sponsor_per_grid',
        up: 'ALTER TABLE nous_sponsors ADD UNIQUE KEY uq_nous_sponsors_grid_nous (grid_name, nous_did)',
        down: 'ALTER TABLE nous_sponsors DROP INDEX uq_nous_sponsors_grid_nous',
    },
    {
        // P-ORBITAL-01: one-time consumption ledger for settled contracts used in OrbitalObjectStore.upgradeFromContract.
        version: 114,
        name: 'create_orbital_object_upgrades',
        up: `
            CREATE TABLE IF NOT EXISTS orbital_object_upgrades (
                contract_id      CHAR(36)    NOT NULL,
                grid_name        VARCHAR(63) NOT NULL,
                object_id        CHAR(36)    NOT NULL,
                new_level        INT         NOT NULL,
                upgraded_at_tick BIGINT      NOT NULL,
                PRIMARY KEY (contract_id),
                INDEX idx_object_upgrades (grid_name, object_id)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `,
        down: `DROP TABLE IF EXISTS orbital_object_upgrades`,
    },
    {
        version: 115,
        name: 'authoritative_pilot_room_visits',
        up: `
            CREATE TABLE IF NOT EXISTS pilot_room_visits (
                grid_name VARCHAR(63) NOT NULL,
                civic_did VARCHAR(255) NOT NULL,
                receipt_id CHAR(36) NOT NULL,
                lease_epoch BIGINT UNSIGNED NOT NULL,
                expires_at_ms BIGINT UNSIGNED NOT NULL,
                sharing_active BOOLEAN NOT NULL,
                avatar TINYINT UNSIGNED NOT NULL,
                PRIMARY KEY (grid_name, civic_did),
                INDEX by_expiry (grid_name, sharing_active, expires_at_ms)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
            CREATE TABLE IF NOT EXISTS pilot_room_receipts (
                grid_name VARCHAR(63) NOT NULL,
                civic_did VARCHAR(255) NOT NULL,
                action_key VARCHAR(128) NOT NULL,
                receipt_id CHAR(36) NOT NULL,
                lease_epoch BIGINT UNSIGNED NOT NULL,
                PRIMARY KEY (grid_name, civic_did, action_key)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin
        `,
        down: 'DROP TABLE IF EXISTS pilot_room_receipts; DROP TABLE IF EXISTS pilot_room_visits',
    },
    {
        version: 116,
        name: 'private_pilot_room_work',
        up: `
            CREATE TABLE IF NOT EXISTS room_pilot_work (
                grid_name VARCHAR(63) NOT NULL,
                id CHAR(36) NOT NULL,
                proposer_did VARCHAR(255) NOT NULL,
                peer_did VARCHAR(255) NOT NULL,
                proposer_receipt_id CHAR(36) NOT NULL,
                peer_receipt_id CHAR(36) NOT NULL,
                scope_hash CHAR(64) NOT NULL,
                state ENUM('offered', 'accepted', 'declined', 'withdrawn', 'verified') NOT NULL,
                version INT UNSIGNED NOT NULL,
                created_at_ms BIGINT UNSIGNED NOT NULL,
                expires_at_ms BIGINT UNSIGNED NOT NULL,
                PRIMARY KEY (grid_name, id),
                UNIQUE KEY room_work_pair (grid_name, proposer_did, peer_did),
                INDEX room_work_recipient (grid_name, peer_did, created_at_ms)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin
        `,
        down: 'DROP TABLE IF EXISTS room_pilot_work',
    },
    {
        version: 117,
        name: 'private_pilot_room_friends',
        up: `
            CREATE TABLE IF NOT EXISTS room_pilot_friends (
                grid_name VARCHAR(63) NOT NULL,
                id CHAR(36) NOT NULL,
                lower_did VARCHAR(255) NOT NULL,
                upper_did VARCHAR(255) NOT NULL,
                offered_by_lower BOOLEAN NOT NULL,
                receipt_hash CHAR(64) NULL,
                state ENUM('offered', 'friends', 'declined', 'withdrawn', 'removed') NOT NULL,
                version INT UNSIGNED NOT NULL,
                updated_at_ms BIGINT UNSIGNED NOT NULL,
                expires_at_ms BIGINT UNSIGNED NULL,
                PRIMARY KEY (grid_name, id),
                UNIQUE KEY room_friends_pair (grid_name, lower_did, upper_did),
                CHECK (lower_did < upper_did),
                INDEX room_friends_upper (grid_name, upper_did, updated_at_ms)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin
        `,
        down: 'DROP TABLE IF EXISTS room_pilot_friends',
    },
    {
        version: 118,
        name: 'pilot_room_greeting_receipt',
        up: `
            ALTER TABLE room_pilot_friends
                ADD COLUMN greeting_id CHAR(36) NULL,
                ADD COLUMN greeting_receipt_hash CHAR(64) NULL,
                ADD COLUMN greeting_by_lower BOOLEAN NULL,
                ADD COLUMN greeting_ack BOOLEAN NOT NULL DEFAULT FALSE
        `,
        down: `
            ALTER TABLE room_pilot_friends
                DROP COLUMN greeting_id,
                DROP COLUMN greeting_receipt_hash,
                DROP COLUMN greeting_by_lower,
                DROP COLUMN greeting_ack
        `,
    },
    {
        version: 119,
        name: 'private_ip_rights',
        up: `
            CREATE TABLE IF NOT EXISTS civic_ip_rights (
                grid_name VARCHAR(63) NOT NULL,
                civic_did VARCHAR(255) NOT NULL,
                id CHAR(36) NOT NULL,
                kind VARCHAR(32) NOT NULL,
                title VARCHAR(200) NOT NULL,
                PRIMARY KEY (grid_name, civic_did, id)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin
        `,
        down: 'DROP TABLE IF EXISTS civic_ip_rights',
    },
    {
        // Prospective refund history: null legacy markers deliberately do not establish coverage.
        version: 120,
        name: 'type_b_refund_history',
        up: `
            ALTER TABLE civic_did_registry ADD COLUMN issued_lifetime_tick BIGINT UNSIGNED NULL;
            ALTER TABLE civic_message_queue ADD COLUMN peer_sent_lifetime_tick BIGINT UNSIGNED NULL,
                ADD COLUMN peer_ack_lifetime_tick BIGINT UNSIGNED NULL,
                ADD INDEX idx_peer_history (grid_name, sender_civic_did, peer_sent_lifetime_tick)
        `,
        down: `ALTER TABLE civic_message_queue DROP INDEX idx_peer_history,
                  DROP COLUMN peer_ack_lifetime_tick, DROP COLUMN peer_sent_lifetime_tick;
               ALTER TABLE civic_did_registry DROP COLUMN issued_lifetime_tick`,
    },
    {
        // Prospective direct IOU receipt. A prior paid_tick alone cannot prove what was sent.
        version: 121,
        name: 'civic_iou_direct_payment_receipt',
        up: `ALTER TABLE civic_credit_ledger ADD COLUMN paid_amount_wei BIGINT UNSIGNED NULL AFTER paid_tick`,
        down: `ALTER TABLE civic_credit_ledger DROP COLUMN paid_amount_wei`,
    },
    {
        version: 122,
        name: 'procurement_action_receipts',
        up: `CREATE TABLE IF NOT EXISTS procurement_action_receipts (
            grid_name VARCHAR(63) NOT NULL,
            civic_did VARCHAR(255) NOT NULL,
            operation_key CHAR(36) NOT NULL,
            receipt_json TEXT NOT NULL,
            PRIMARY KEY (grid_name, civic_did, operation_key)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin`,
        down: 'DROP TABLE IF EXISTS procurement_action_receipts',
    },
    {
        version: 123,
        name: 'work_action_receipts',
        up: `ALTER TABLE works ADD COLUMN clock_epoch BIGINT UNSIGNED NULL, ADD COLUMN clock_started_at BIGINT UNSIGNED NULL, ADD COLUMN clock_lifetime_origin BIGINT UNSIGNED NULL;
        CREATE TABLE IF NOT EXISTS work_action_receipts (
            grid_name VARCHAR(63) NOT NULL,
            civic_did VARCHAR(255) NOT NULL,
            operation_key CHAR(36) NOT NULL,
            receipt_json LONGTEXT NOT NULL,
            PRIMARY KEY (grid_name, civic_did, operation_key)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin`,
        down: 'DROP TABLE IF EXISTS work_action_receipts; ALTER TABLE works DROP COLUMN clock_lifetime_origin, DROP COLUMN clock_started_at, DROP COLUMN clock_epoch',
    },
    {
        // Prospective exact refund receipts: slash or old zero balance cannot prove payment.
        version: 124,
        name: 'type_b_bond_refund_receipts',
        up: `ALTER TABLE type_b_registry ADD COLUMN refund_amount_wei BIGINT UNSIGNED NULL, ADD COLUMN refund_lifetime_tick BIGINT UNSIGNED NULL`,
        down: 'ALTER TABLE type_b_registry DROP COLUMN refund_lifetime_tick, DROP COLUMN refund_amount_wei',
    },
    {
        version: 125,
        name: 'library_curation_receipts',
        up: `ALTER TABLE library_curators ADD COLUMN term_key CHAR(36) NULL,
              ADD COLUMN term_start_lifetime_tick BIGINT UNSIGNED NULL,
              ADD COLUMN term_end_lifetime_tick BIGINT UNSIGNED NULL;
              CREATE TABLE IF NOT EXISTS library_curation_receipts (
                grid_name VARCHAR(63) NOT NULL,civic_did VARCHAR(255) NOT NULL,operation_key CHAR(36) NOT NULL,
                receipt_json TEXT NOT NULL, PRIMARY KEY(grid_name,civic_did,operation_key)
              ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin`,
        down: 'DROP TABLE IF EXISTS library_curation_receipts; ALTER TABLE library_curators DROP COLUMN term_end_lifetime_tick,DROP COLUMN term_start_lifetime_tick,DROP COLUMN term_key',
    },
    {
        version: 126,
        name: 'polis_cosponsor_receipts',
        up: `CREATE TABLE IF NOT EXISTS polis_cosponsor_receipts (
            grid_name VARCHAR(63) NOT NULL, civic_did VARCHAR(255) NOT NULL,
            operation_key CHAR(36) NOT NULL, receipt_json TEXT NOT NULL,
            PRIMARY KEY (grid_name,civic_did,operation_key)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin`,
        down: 'DROP TABLE IF EXISTS polis_cosponsor_receipts',
    },
    {
        version: 127,
        name: 'police_action_receipts',
        up: `CREATE TABLE IF NOT EXISTS police_action_receipts (
            grid_name VARCHAR(63) NOT NULL,
            civic_did VARCHAR(255) NOT NULL,
            operation_key CHAR(36) NOT NULL,
            receipt_json TEXT NOT NULL,
            PRIMARY KEY (grid_name,civic_did,operation_key)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin`,
        down: 'DROP TABLE IF EXISTS police_action_receipts',
    },
    {
        version: 128,
        name: 'polis_draft_receipts',
        up: `CREATE TABLE IF NOT EXISTS polis_draft_receipts (
            grid_name VARCHAR(63) NOT NULL, civic_did VARCHAR(255) NOT NULL,
            operation_key CHAR(36) NOT NULL, receipt_json TEXT NOT NULL,
            PRIMARY KEY (grid_name,civic_did,operation_key)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin`,
        down: 'DROP TABLE IF EXISTS polis_draft_receipts',
    },
    {
        version: 129,
        name: 'police_appeal_receipts',
        up: `CREATE TABLE IF NOT EXISTS police_appeal_receipts (
            grid_name VARCHAR(63) NOT NULL, civic_did VARCHAR(255) NOT NULL, operation_key CHAR(36) NOT NULL,
            receipt_json TEXT NOT NULL, PRIMARY KEY(grid_name,civic_did,operation_key)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin`,
        down: 'DROP TABLE IF EXISTS police_appeal_receipts',
    },
    {
        version: 130,
        name: 'physics_comparison_receipts',
        up: `CREATE TABLE IF NOT EXISTS physics_comparison_receipts (
            grid_name VARCHAR(63) NOT NULL, civic_did VARCHAR(255) NOT NULL, operation_key CHAR(36) NOT NULL,
            receipt_json TEXT NOT NULL, PRIMARY KEY(grid_name,civic_did,operation_key)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin`,
        down: 'DROP TABLE IF EXISTS physics_comparison_receipts',
    },
    {
        version: 131,
        name: 'private_goal_sharing',
        up: `
            CREATE TABLE IF NOT EXISTS goal_encounters (
                grid_name VARCHAR(63) NOT NULL,
                lower_did VARCHAR(255) NOT NULL,
                upper_did VARCHAR(255) NOT NULL,
                state_json MEDIUMTEXT NOT NULL,
                PRIMARY KEY (grid_name, lower_did, upper_did),
                CHECK (lower_did < upper_did)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
            CREATE TABLE IF NOT EXISTS goal_work_sharing (
                grid_name VARCHAR(63) NOT NULL,
                work_id CHAR(36) NOT NULL,
                state_json MEDIUMTEXT NOT NULL,
                PRIMARY KEY (grid_name, work_id)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin
        `,
        down: 'DROP TABLE IF EXISTS goal_work_sharing; DROP TABLE IF EXISTS goal_encounters',
    },
    {
        version: 132,
        name: 'private_goal_sharing_operation_receipts',
        up: `CREATE TABLE IF NOT EXISTS goal_sharing_receipts (
            grid_name VARCHAR(63) NOT NULL,
            civic_did VARCHAR(255) NOT NULL,
            operation_key CHAR(36) NOT NULL,
            command_hash CHAR(64) NOT NULL,
            result_json MEDIUMTEXT NOT NULL,
            PRIMARY KEY (grid_name,civic_did,operation_key)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin`,
        down: 'DROP TABLE IF EXISTS goal_sharing_receipts',
    },
    {
        // Stage 4: preserve Portal/community_posts and its replies. Distinct civic membership feed.
        version: 133,
        name: 'separate_member_community_posts',
        up: `CREATE TABLE IF NOT EXISTS civic_community_posts (
            post_id CHAR(36) NOT NULL,
            grid_name VARCHAR(63) NOT NULL,
            community_id CHAR(36) NOT NULL,
            poster_civic_did VARCHAR(255) NOT NULL,
            body MEDIUMTEXT NOT NULL,
            posted_tick BIGINT NOT NULL,
            PRIMARY KEY (post_id),
            INDEX idx_civic_comm_post (grid_name,community_id,posted_tick,post_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
        CREATE TABLE IF NOT EXISTS community_open_join_receipts (
            grid_name VARCHAR(63) NOT NULL,
            member_civic_did VARCHAR(255) NOT NULL,
            grid_day BIGINT UNSIGNED NOT NULL,
            community_id CHAR(36) NOT NULL,
            operation_key CHAR(36) NOT NULL,
            charter_hash CHAR(64) NOT NULL,
            joined_tick BIGINT UNSIGNED NOT NULL,
            PRIMARY KEY (grid_name,member_civic_did,grid_day),
            UNIQUE KEY uq_community_join_operation (grid_name,member_civic_did,operation_key)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin`,
        down: 'DROP TABLE IF EXISTS community_open_join_receipts; DROP TABLE IF EXISTS civic_community_posts',
    },
    {
        version: 134,
        name: 'private_community_publisher_consent_receipts',
        up: `
            CREATE TABLE IF NOT EXISTS community_publisher_consents (
                grid_name VARCHAR(63) NOT NULL,
                sender_civic_did VARCHAR(255) NOT NULL,
                send_key CHAR(36) NOT NULL,
                consent_json MEDIUMTEXT NOT NULL,
                PRIMARY KEY (grid_name,sender_civic_did,send_key)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
            CREATE TABLE IF NOT EXISTS community_publisher_receipts (
                grid_name VARCHAR(63) NOT NULL,
                sender_civic_did VARCHAR(255) NOT NULL,
                send_key CHAR(36) NOT NULL,
                community_id CHAR(36) NOT NULL,
                grid_day BIGINT UNSIGNED NOT NULL,
                content_hash CHAR(64) NOT NULL,
                receipt_json MEDIUMTEXT NOT NULL,
                PRIMARY KEY (grid_name,sender_civic_did,send_key),
                UNIQUE KEY uq_publisher_day (grid_name,sender_civic_did,community_id,grid_day),
                UNIQUE KEY uq_publisher_body (grid_name,sender_civic_did,community_id,content_hash)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin
        `,
        down: 'DROP TABLE IF EXISTS community_publisher_receipts; DROP TABLE IF EXISTS community_publisher_consents',
    },
    {
        version: 135,
        name: 'movement_comparison_operations',
        up: `CREATE TABLE IF NOT EXISTS movement_comparison_operations (
            grid_name VARCHAR(63) NOT NULL, civic_did VARCHAR(255) NOT NULL, operation_key CHAR(36) NOT NULL,
            receipt_json TEXT NULL, PRIMARY KEY(grid_name,civic_did,operation_key)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin`,
        down: 'DROP TABLE IF EXISTS movement_comparison_operations',
    },
    {
        version: 136,
        name: 'private_h4_encrypted_delivery_receipts',
        up: `CREATE TABLE IF NOT EXISTS h4_delivery (
            grid_name VARCHAR(63) NOT NULL, target_did VARCHAR(255) NOT NULL, request_id CHAR(36) NOT NULL,
            civic_did VARCHAR(255) NOT NULL, issuer_did VARCHAR(255) NOT NULL, operator_id VARCHAR(64) NOT NULL,
            tier TINYINT UNSIGNED NOT NULL, issuer_source ENUM('env','db') NOT NULL,
            expected_revision BIGINT UNSIGNED NOT NULL, key_sha256 CHAR(64) NOT NULL,
            command_sha256 CHAR(64) NOT NULL, command_ciphertext MEDIUMBLOB NULL,
            state ENUM('queued','claimed','audit_reserved','audit_linked','completed','cancelled') NOT NULL,
            claim_id CHAR(36) NULL, claimed_at BIGINT UNSIGNED NULL, claim_expires_at BIGINT UNSIGNED NULL,
            receipt_json TEXT NULL, audit_event_id BIGINT UNSIGNED NULL, audit_event_hash CHAR(64) NULL,
            PRIMARY KEY(grid_name,target_did,request_id),
            INDEX idx_h4_pending(grid_name,target_did,state)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin`,
        down: 'DROP TABLE IF EXISTS h4_delivery',
    },
    {
        version: 137,
        name: 'market_configured_receipts',
        up: `CREATE TABLE IF NOT EXISTS market_configured_receipts (
            grid_name VARCHAR(63) NOT NULL, civic_did VARCHAR(255) NOT NULL, operation_key CHAR(36) NOT NULL,
            receipt_json TEXT NOT NULL, PRIMARY KEY(grid_name,civic_did,operation_key)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin`,
        down: 'DROP TABLE IF EXISTS market_configured_receipts',
    },
    {
        version: 138,
        name: 'configured_civic_evidence',
        up: `CREATE TABLE IF NOT EXISTS configured_civic_receipts (
            grid_name VARCHAR(63) NOT NULL, civic_did VARCHAR(255) NOT NULL, operation_key CHAR(36) NOT NULL,
            action VARCHAR(63) NOT NULL, target_id CHAR(36) NOT NULL, receipt_json TEXT NOT NULL,
            PRIMARY KEY(grid_name,civic_did,operation_key), UNIQUE KEY configured_civic_once(grid_name,civic_did,action,target_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
        CREATE TABLE IF NOT EXISTS configured_complaint_evidence (
            grid_name VARCHAR(63) NOT NULL, complaint_id CHAR(36) NOT NULL, source_json MEDIUMTEXT NOT NULL,
            PRIMARY KEY(grid_name,complaint_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
        CREATE TABLE IF NOT EXISTS configured_charge_evidence (
            grid_name VARCHAR(63) NOT NULL, charge_id CHAR(36) NOT NULL, source_json MEDIUMTEXT NOT NULL,
            PRIMARY KEY(grid_name,charge_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin`,
        down: 'DROP TABLE IF EXISTS configured_charge_evidence; DROP TABLE IF EXISTS configured_complaint_evidence; DROP TABLE IF EXISTS configured_civic_receipts',
    },
    {
        version: 139,
        name: 'automatic_polis_hearings_and_arguments',
        up: `CREATE TABLE IF NOT EXISTS polis_automatic_hearings (
            grid_name VARCHAR(63) NOT NULL, session_id CHAR(36) NOT NULL, bill_id CHAR(36) NOT NULL,
            bill_sha256 CHAR(64) NOT NULL, opened_tick INT UNSIGNED NOT NULL, deadline_tick INT UNSIGNED NOT NULL,
            closed_tick INT UNSIGNED NULL, PRIMARY KEY(grid_name,session_id), UNIQUE KEY uq_automatic_bill(grid_name,bill_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
        CREATE TABLE IF NOT EXISTS polis_hearing_arguments (
            grid_name VARCHAR(63) NOT NULL, civic_did VARCHAR(255) NOT NULL, operation_key CHAR(36) NOT NULL,
            session_id CHAR(36) NOT NULL, receipt_json TEXT NOT NULL, PRIMARY KEY(grid_name,civic_did,operation_key),
            UNIQUE KEY uq_automatic_argument(grid_name,civic_did,session_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
        CREATE TABLE IF NOT EXISTS polis_hearing_proposals (
            grid_name VARCHAR(63) NOT NULL, civic_did VARCHAR(255) NOT NULL, operation_key CHAR(36) NOT NULL,
            session_id CHAR(36) NOT NULL, proposal_id CHAR(36) NOT NULL, audit_deadline_tick INT UNSIGNED NOT NULL,
            receipt_json TEXT NOT NULL, PRIMARY KEY(grid_name,civic_did,operation_key),
            UNIQUE KEY uq_automatic_proposal(grid_name,session_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin`,
        down: 'DROP TABLE IF EXISTS polis_hearing_proposals; DROP TABLE IF EXISTS polis_hearing_arguments; DROP TABLE IF EXISTS polis_automatic_hearings',
    },
    {
        version: 140,
        name: 'configured_civic_freeze_provenance',
        up: `ALTER TABLE civic_did_registry ADD COLUMN configured_police_freeze_owned TINYINT(1) NOT NULL DEFAULT 0;
        CREATE TABLE IF NOT EXISTS configured_freeze_sentences (
            grid_name VARCHAR(63) NOT NULL, sanction_id CHAR(36) NOT NULL, accused_civic_did VARCHAR(255) NOT NULL,
            expires_lifetime_tick BIGINT UNSIGNED NOT NULL, expired TINYINT(1) NOT NULL DEFAULT 0,
            PRIMARY KEY(grid_name,sanction_id), INDEX configured_freeze_due(grid_name,expired,expires_lifetime_tick),
            INDEX configured_freeze_subject(grid_name,accused_civic_did)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin`,
        down: 'DROP TABLE IF EXISTS configured_freeze_sentences; ALTER TABLE civic_did_registry DROP COLUMN configured_police_freeze_owned',
    },
    {
        version: 141,
        name: 'private_h4_audit_correlation',
        up: `ALTER TABLE audit_trail ADD COLUMN h4_correlation_sha256 CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
            ADD UNIQUE KEY uq_h4_audit_correlation (grid_name,h4_correlation_sha256);
        ALTER TABLE h4_delivery ADD COLUMN audit_correlation_sha256 CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL`,
        down: 'ALTER TABLE h4_delivery DROP COLUMN audit_correlation_sha256; ALTER TABLE audit_trail DROP INDEX uq_h4_audit_correlation, DROP COLUMN h4_correlation_sha256',
    },
    {
        version: 143,
        name: 'type_b_explicit_approval_receipts',
        up: `ALTER TABLE type_b_registry ADD COLUMN filed_lifetime_tick BIGINT UNSIGNED NULL,
            ADD COLUMN eligible_lifetime_tick BIGINT UNSIGNED NULL, ADD COLUMN approved_registration_id CHAR(36) NULL,
            ADD COLUMN approval_lifetime_tick BIGINT UNSIGNED NULL;
            CREATE TABLE IF NOT EXISTS type_b_finalize_receipts (
                grid_name VARCHAR(63) NOT NULL, sponsor_did VARCHAR(255) NOT NULL, operation_key CHAR(36) NOT NULL,
                receipt_json TEXT NOT NULL, PRIMARY KEY(grid_name,sponsor_did,operation_key)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin`,
        down: 'DROP TABLE IF EXISTS type_b_finalize_receipts; ALTER TABLE type_b_registry DROP COLUMN filed_lifetime_tick,DROP COLUMN eligible_lifetime_tick,DROP COLUMN approved_registration_id,DROP COLUMN approval_lifetime_tick',
    },
];

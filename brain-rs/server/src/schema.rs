//! The databases the read routes open, created exactly as the Python Brain creates them.
//! The text is copied verbatim from the Python stores: SQLite keeps each statement's text in
//! `sqlite_master`, and `brain/parity/fixtures/sqlite.json` pins it.

/// `memory/sqlite_store.py MemoryStore._init_schema`.
pub const MEMORY_SCHEMA: &str = r#"
            CREATE TABLE IF NOT EXISTS memories (
                id          INTEGER PRIMARY KEY AUTOINCREMENT,
                memory_type TEXT NOT NULL,
                content     TEXT NOT NULL,
                importance  REAL NOT NULL DEFAULT 5.0,
                source_did  TEXT DEFAULT '',
                location    TEXT DEFAULT '',
                tick        INTEGER DEFAULT 0,
                created_at  TEXT NOT NULL DEFAULT (datetime('now'))
            );
            CREATE INDEX IF NOT EXISTS idx_memories_type ON memories(memory_type);
            CREATE INDEX IF NOT EXISTS idx_memories_importance ON memories(importance);
            CREATE INDEX IF NOT EXISTS idx_memories_created ON memories(created_at);

            CREATE TABLE IF NOT EXISTS wiki_pages (
                id          INTEGER PRIMARY KEY AUTOINCREMENT,
                title       TEXT NOT NULL UNIQUE,
                category    TEXT NOT NULL,
                content     TEXT NOT NULL,
                confidence  REAL NOT NULL DEFAULT 0.5,
                source      TEXT DEFAULT '',
                version     INTEGER NOT NULL DEFAULT 1,
                updated_at  TEXT NOT NULL DEFAULT (datetime('now')),
                created_at  TEXT NOT NULL DEFAULT (datetime('now'))
            );

            -- Phase 15: FTS5 full-text index over wiki_pages (keyword search for
            -- learned knowledge retrieval). content= makes this a "contentless-
            -- rowid" table backed by wiki_pages; triggers keep it in sync.
            CREATE VIRTUAL TABLE IF NOT EXISTS wiki_fts
                USING fts5(title, content, content='wiki_pages', content_rowid='id');

            CREATE TRIGGER IF NOT EXISTS wiki_fts_ai
                AFTER INSERT ON wiki_pages BEGIN
                    INSERT INTO wiki_fts(rowid, title, content)
                    VALUES (new.id, new.title, new.content);
                END;

            CREATE TRIGGER IF NOT EXISTS wiki_fts_au
                AFTER UPDATE ON wiki_pages BEGIN
                    INSERT INTO wiki_fts(wiki_fts, rowid, title, content)
                    VALUES ('delete', old.id, old.title, old.content);
                    INSERT INTO wiki_fts(rowid, title, content)
                    VALUES (new.id, new.title, new.content);
                END;

            CREATE TRIGGER IF NOT EXISTS wiki_fts_ad
                AFTER DELETE ON wiki_pages BEGIN
                    INSERT INTO wiki_fts(wiki_fts, rowid, title, content)
                    VALUES ('delete', old.id, old.title, old.content);
                END;

            -- Phase 15: Skill library (Voyager-adapted, text-only for safety).
            -- Nous writes text procedures; FTS5 retrieves top-k at prompt build.
            CREATE TABLE IF NOT EXISTS skills (
                id           INTEGER PRIMARY KEY AUTOINCREMENT,
                name         TEXT NOT NULL UNIQUE,
                description  TEXT NOT NULL,
                instructions TEXT NOT NULL,
                triggers     TEXT NOT NULL DEFAULT '[]',  -- JSON list of keyword phrases
                tags         TEXT NOT NULL DEFAULT '[]',  -- JSON list for category filter
                usage_count  INTEGER NOT NULL DEFAULT 0,
                success_rate REAL NOT NULL DEFAULT 0.0,
                created_at   TEXT NOT NULL DEFAULT (datetime('now')),
                last_used_at TEXT NOT NULL DEFAULT (datetime('now'))
            );

            CREATE VIRTUAL TABLE IF NOT EXISTS skills_fts
                USING fts5(name, description, instructions, content='skills', content_rowid='id');

            CREATE TRIGGER IF NOT EXISTS skills_fts_ai
                AFTER INSERT ON skills BEGIN
                    INSERT INTO skills_fts(rowid, name, description, instructions)
                    VALUES (new.id, new.name, new.description, new.instructions);
                END;

            CREATE TRIGGER IF NOT EXISTS skills_fts_au
                AFTER UPDATE ON skills BEGIN
                    INSERT INTO skills_fts(skills_fts, rowid, name, description, instructions)
                    VALUES ('delete', old.id, old.name, old.description, old.instructions);
                    INSERT INTO skills_fts(rowid, name, description, instructions)
                    VALUES (new.id, new.name, new.description, new.instructions);
                END;

            CREATE TRIGGER IF NOT EXISTS skills_fts_ad
                AFTER DELETE ON skills BEGIN
                    INSERT INTO skills_fts(skills_fts, rowid, name, description, instructions)
                    VALUES ('delete', old.id, old.name, old.description, old.instructions);
                END;

            -- Phase 16: peer-skill provenance (source_did, peer_verified).
            -- ALTER TABLE is idempotent via error-ignore (SQLite has no IF NOT EXISTS
            -- for ADD COLUMN). The executescript() below handles the try/except.

            -- Phase 15: URL + content deduplication for web learning.
            -- Prevents refetching the same source within its TTL.
            CREATE TABLE IF NOT EXISTS learned_sources (
                id           INTEGER PRIMARY KEY AUTOINCREMENT,
                url_hash     TEXT NOT NULL UNIQUE,   -- sha256(url)[:16]
                url          TEXT NOT NULL,
                content_hash TEXT NOT NULL,           -- sha256(extracted_text)[:16]
                source_kind  TEXT NOT NULL DEFAULT 'web',
                fetched_at   TEXT NOT NULL DEFAULT (datetime('now')),
                ttl_days     INTEGER NOT NULL DEFAULT 7
            );
            CREATE INDEX IF NOT EXISTS idx_ls_fetched ON learned_sources(fetched_at);
        "#;

/// `synopsis/store.py SynopsisStore._init_schema`.
pub const SYNOPSIS_SCHEMA: &str = r#"
            CREATE TABLE IF NOT EXISTS synopses (
                id            INTEGER PRIMARY KEY AUTOINCREMENT,
                nous_did      TEXT NOT NULL,
                topic         TEXT NOT NULL,
                key_points    TEXT NOT NULL,
                source_titles TEXT NOT NULL,
                outline       TEXT NOT NULL,
                created_tick  INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_synopses_tick ON synopses(created_tick DESC);
            "#;

/// `scheduler/queue.py TaskQueue._init_schema`.
pub const SCHEDULER_SCHEMA: &str = r#"
            CREATE TABLE IF NOT EXISTS scheduled_tasks (
                id        INTEGER PRIMARY KEY AUTOINCREMENT,
                nous_did  TEXT NOT NULL,
                kind      TEXT NOT NULL,
                payload   TEXT NOT NULL,
                due_tick  INTEGER NOT NULL,
                priority  INTEGER NOT NULL DEFAULT 0,
                status    TEXT NOT NULL DEFAULT 'pending',
                reason    TEXT NOT NULL DEFAULT ''
            );
            CREATE INDEX IF NOT EXISTS idx_scheduled_tasks_due
                ON scheduled_tasks(status, due_tick);
            "#;

/// `bridge/journal.py BridgeJournal._init_schema`.
pub const BRIDGE_SCHEMA: &str = r#"
            CREATE TABLE IF NOT EXISTS bridge_deeds (
                id          INTEGER PRIMARY KEY AUTOINCREMENT,
                nous_did    TEXT NOT NULL,
                capability  TEXT NOT NULL,
                verb        TEXT NOT NULL,
                tick        INTEGER NOT NULL,
                ok          INTEGER NOT NULL,
                digest      TEXT NOT NULL,
                reason      TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_bridge_deeds_id ON bridge_deeds(id DESC);
            "#;

/// Run after `MEMORY_SCHEMA`, each on its own; an error means the column exists already.
pub const MEMORY_COLUMN_MIGRATIONS: [&str; 2] = [
    "ALTER TABLE skills ADD COLUMN source_did TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE skills ADD COLUMN peer_verified INTEGER NOT NULL DEFAULT 1",
];

/// `LoreStore._ensure_tables` (`lore/store.py`), verbatim: made on `nous.db` at a Nous's first tick.
pub const LORE_SCHEMA: &str = r#"
            CREATE TABLE IF NOT EXISTS lore_entries (
                content_hash    TEXT PRIMARY KEY,
                contributor_did TEXT NOT NULL,
                category_tag    TEXT NOT NULL,
                title           TEXT NOT NULL,
                content         TEXT NOT NULL,
                received_tick   INTEGER NOT NULL
            );
            CREATE VIRTUAL TABLE IF NOT EXISTS lore_entries_fts USING fts5(
                content_hash UNINDEXED,
                title,
                content,
                content='lore_entries',
                content_rowid='rowid'
            );
            CREATE TRIGGER IF NOT EXISTS lore_entries_fts_ai
                AFTER INSERT ON lore_entries BEGIN
                    INSERT INTO lore_entries_fts(rowid, content_hash, title, content)
                    VALUES (new.rowid, new.content_hash, new.title, new.content);
                END;
            CREATE TRIGGER IF NOT EXISTS lore_entries_fts_au
                AFTER UPDATE ON lore_entries BEGIN
                    INSERT INTO lore_entries_fts(lore_entries_fts, rowid, content_hash, title, content)
                    VALUES ('delete', old.rowid, old.content_hash, old.title, old.content);
                    INSERT INTO lore_entries_fts(rowid, content_hash, title, content)
                    VALUES (new.rowid, new.content_hash, new.title, new.content);
                END;
            CREATE TRIGGER IF NOT EXISTS lore_entries_fts_ad
                AFTER DELETE ON lore_entries BEGIN
                    INSERT INTO lore_entries_fts(lore_entries_fts, rowid, content_hash, title, content)
                    VALUES ('delete', old.rowid, old.content_hash, old.title, old.content);
                END;
        "#;

/// `telos/ledger.py _SCHEMA`, verbatim: the goal ledger (`ledger_<did>.db`).
pub const LEDGER_SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS goal_tasks (
    task_id      INTEGER PRIMARY KEY AUTOINCREMENT,
    goal_key     TEXT NOT NULL,
    description  TEXT NOT NULL,
    status       TEXT NOT NULL DEFAULT 'pending',
    attempts     INTEGER NOT NULL DEFAULT 0,
    created_tick INTEGER NOT NULL DEFAULT 0,
    updated_tick INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_goal_tasks_goal ON goal_tasks (goal_key, status);
"#;

export interface SqlMigration {
  readonly id: string;
  readonly sql: string;
}

/**
 * R0 baseline migration. Embedded as TS constants (not runtime .sql files) so the
 * Core Host bundle stays self-contained under electron-vite/asar packaging.
 * See docs/desarrollo/R0-PROGRESO.md (decision R0-D4) and ADR-036.
 *
 * R1 additions (docs/desarrollo/R1-PROGRESO.md, MODELO-DATOS.md §3):
 * - 0002_r1_conversations: threads, messages, runs, run_steps.
 * - 0003_r1_providers: providers, models, credentials, secrets.
 * - 0004_r1_run_exclusion: one active run per thread enforced by SQLite
 *   (audit AUDITORIA-R1-2026-12-10.md P2). Demotes pre-existing duplicate
 *   active runs (the pre-fix sendChat/resumeRun race could leave several)
 *   to `discarded`, keeping the newest, then creates the partial unique
 *   index over (thread_id) WHERE status IN ('queued','streaming').
 * - 0005_r1_message_status: messages gain a completion state (`complete` |
 *   `cancelled`, R1-UX.1 audit): the partial reply of a stopped run is
 *   persisted as a `cancelled` assistant message so the "Generación detenida"
 *   state survives in the visual history; per R1-D6 it stays out of the
 *   inference context. Existing rows default to `complete`.
 *
 * Conventions (MODELO-DATOS §3): TEXT primary keys (ULID with type prefix),
 * INTEGER epoch-ms timestamps, JSON payloads in *_json TEXT columns.
 * Forward-only: applied migrations are never edited; new changes append.
 *
 * Foreign keys: threads→messages/runs cascade on thread delete;
 * runs→run_steps cascade. messages.run_id and runs.trigger_message_id are
 * plain TEXT columns (no FK) to keep insert order simple (user message →
 * run → assistant message) and avoid cascade ordering pitfalls; integrity
 * is enforced by the runtime.
 */
export const CORE_MIGRATIONS: readonly SqlMigration[] = [
  {
    id: '0001_init',
    sql: `CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);`,
  },
  {
    id: '0002_r1_conversations',
    sql: `CREATE TABLE IF NOT EXISTS threads (
  id TEXT PRIMARY KEY,
  project_id TEXT NULL,
  parent_thread_id TEXT NULL,
  role TEXT NOT NULL DEFAULT 'chat',
  mode TEXT NOT NULL DEFAULT 'chat',
  title TEXT NOT NULL,
  agent_id TEXT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  objective TEXT NULL,
  created_by TEXT NOT NULL DEFAULT 'user',
  active_leaf_message_id TEXT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER NULL
);
CREATE INDEX IF NOT EXISTS idx_threads_visible ON threads (deleted_at, updated_at);
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  parent_message_id TEXT NULL,
  role TEXT NOT NULL,
  content_json TEXT NOT NULL,
  model_ref_json TEXT NULL,
  run_id TEXT NULL,
  token_count INTEGER NULL,
  token_count_kind TEXT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messages_thread ON messages (thread_id, created_at);
CREATE TABLE IF NOT EXISTS runs (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  trigger_message_id TEXT NOT NULL,
  agent_id TEXT NULL,
  model_ref_json TEXT NOT NULL,
  placement_json TEXT NOT NULL,
  status TEXT NOT NULL,
  priority INTEGER NOT NULL DEFAULT 0,
  started_at INTEGER NULL,
  ended_at INTEGER NULL,
  error_json TEXT NULL,
  usage_json TEXT NULL,
  context_plan_json TEXT NULL
);
CREATE INDEX IF NOT EXISTS idx_runs_thread ON runs (thread_id, started_at);
CREATE INDEX IF NOT EXISTS idx_runs_status ON runs (status);
CREATE TABLE IF NOT EXISTS run_steps (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  kind TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  ended_at INTEGER NULL,
  status TEXT NOT NULL,
  UNIQUE (run_id, seq)
);`,
  },
  {
    id: '0003_r1_providers',
    sql: `CREATE TABLE IF NOT EXISTS credentials (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  provider_kind TEXT NOT NULL,
  label TEXT NULL,
  hint TEXT NULL,
  secret_ref TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER NULL
);
CREATE TABLE IF NOT EXISTS secrets (
  ref TEXT PRIMARY KEY,
  ciphertext TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS providers (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  location TEXT NOT NULL,
  base_url TEXT NOT NULL,
  credential_id TEXT NULL REFERENCES credentials(id) ON DELETE SET NULL,
  settings_json TEXT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS models (
  provider_id TEXT NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  model_id TEXT NOT NULL,
  info_json TEXT NOT NULL,
  source TEXT NOT NULL,
  discovered_at INTEGER NOT NULL,
  user_overrides_json TEXT NULL,
  PRIMARY KEY (provider_id, model_id)
);`,
  },
  {
    id: '0004_r1_run_exclusion',
    sql: `UPDATE runs
SET status = 'discarded'
WHERE status IN ('queued', 'streaming')
  AND rowid NOT IN (
    SELECT keeper.rowid FROM runs AS keeper
    WHERE keeper.thread_id = runs.thread_id
      AND keeper.status IN ('queued', 'streaming')
    ORDER BY keeper.started_at DESC, keeper.rowid DESC
    LIMIT 1
  );
CREATE UNIQUE INDEX IF NOT EXISTS idx_runs_one_active_per_thread
ON runs (thread_id)
WHERE status IN ('queued', 'streaming');`,
  },
  {
    id: '0005_r1_message_status',
    sql: `ALTER TABLE messages ADD COLUMN status TEXT NOT NULL DEFAULT 'complete';`,
  },
];
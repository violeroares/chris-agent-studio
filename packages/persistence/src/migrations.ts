import { DELETED_TABLES, SCRUBBED_TABLES } from './conversation-purge';
export interface SqlMigration {
  readonly id: string;
  readonly sql: string;
}

/**
 * Triggers for 0023. Rows that stay are emptied as they are written (recursive triggers are off, so
 * emptying does not fire them again); rows that are only content are not taken at all.
 */
function deletedConversationGuard(deletedTables: readonly string[]): string {
  const deleted = (thread: string) => `EXISTS (SELECT 1 FROM threads WHERE id = ${thread} AND deleted_at IS NOT NULL)`;
  const scrubbed = SCRUBBED_TABLES.flatMap(({ table, columns, set, owner }) =>
    ['INSERT', `UPDATE OF ${columns.join(', ')}`].map(
      (event, index) => `CREATE TRIGGER guard_${table}_${String(index)} AFTER ${event} ON ${table}
WHEN ${deleted(owner('NEW.'))} BEGIN UPDATE ${table} SET ${set} WHERE rowid = NEW.rowid; END;`,
    ),
  );
  const refused = deletedTables.map(
    (table) => `CREATE TRIGGER guard_${table} BEFORE INSERT ON ${table}
WHEN ${deleted('NEW.thread_id')} BEGIN SELECT RAISE(IGNORE); END;`,
  );
  const title = `CREATE TRIGGER guard_threads AFTER UPDATE OF title, objective ON threads
WHEN NEW.deleted_at IS NOT NULL BEGIN UPDATE threads SET title = '', objective = NULL WHERE rowid = NEW.rowid; END;`;
  const checkpoints = `CREATE TRIGGER guard_checkpoints AFTER INSERT ON checkpoints
WHEN ${deleted('NEW.thread_id')} BEGIN UPDATE checkpoints SET thread_id = NULL, run_id = NULL WHERE rowid = NEW.rowid; END;`;
  return [...scrubbed, ...refused, title, checkpoints].join('\n');
}

function workPlans(): string {
  const deleted = `EXISTS (SELECT 1 FROM threads WHERE id = NEW.thread_id AND deleted_at IS NOT NULL)`;
  const guards = ['plans', 'plan_events']
    .map((table) => `CREATE TRIGGER guard_${table} BEFORE INSERT ON ${table}\nWHEN ${deleted} BEGIN SELECT RAISE(IGNORE); END;`)
    .join('\n');
  // One row per task of a list that can be read; `n` is its position and `total` how many there are.
  const tasks = `FROM plans p JOIN thread_plans old ON old.thread_id = p.thread_id, json_each(old.tasks) task`;
  const total = `json_array_length(old.tasks)`;
  const origin = (index: string) => `CASE WHEN json_valid(old.origins_json) THEN old.origins_json ->> ('$[' || ${index} || ']') END`;
  const status = (row: string) => `json_extract(${row}.value, '$.status')`;
  const lastCall = (column: string) => `(SELECT ${column} FROM tool_calls c WHERE c.thread_id = old.thread_id
    AND c.tool_name = 'plan.update' AND c.status = 'succeeded' ORDER BY c.started_at DESC, c.seq DESC LIMIT 1)`;
  const event = (seq: string, change: string, from: string, index: string, where = '') => `INSERT INTO plan_events (plan_id, thread_id, seq, run_id, tool_call_id, change_json, origin_json, at)
SELECT p.id, p.thread_id, ${seq}, p.anchor_run_id, NULL, ${change}, ${origin(index)}, p.updated_at
${from}${where};`;
  const header = `FROM plans p JOIN thread_plans old ON old.thread_id = p.thread_id`;
  return `CREATE TABLE plans (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL,
  number INTEGER NOT NULL,
  state TEXT NOT NULL,
  anchor_run_id TEXT NULL,
  anchor_offset INTEGER NULL,
  last_run_id TEXT NULL,
  origin_plan_id TEXT NULL,
  version INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (thread_id, number)
);
CREATE UNIQUE INDEX idx_plans_active ON plans (thread_id) WHERE state = 'active';
CREATE TABLE plan_events (
  plan_id TEXT NOT NULL,
  thread_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  run_id TEXT NULL,
  tool_call_id TEXT NULL,
  change_json TEXT NOT NULL,
  origin_json TEXT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (plan_id, seq)
);
CREATE INDEX idx_plan_events_thread ON plan_events (thread_id);
ALTER TABLE tool_calls ADD COLUMN plan_id TEXT NULL;
ALTER TABLE tool_calls ADD COLUMN plan_task TEXT NULL;
CREATE INDEX idx_tool_calls_plan ON tool_calls (plan_id) WHERE plan_id IS NOT NULL;
INSERT INTO plans (id, thread_id, number, state, anchor_run_id, anchor_offset, last_run_id, origin_plan_id, version, created_at, updated_at)
SELECT 'pln_' || substr(hex(randomblob(16)), 1, 26), old.thread_id, 1,
  CASE WHEN EXISTS (SELECT 1 FROM json_each(old.tasks) task WHERE ${status('task')} <> 'completed') THEN 'active' ELSE 'closed' END,
  ${lastCall('c.run_id')}, ${lastCall('c.text_offset')}, ${lastCall('c.run_id')}, NULL, 1,
  coalesce(CAST(strftime('%s', old.updated_at) AS INTEGER), 0) * 1000, coalesce(CAST(strftime('%s', old.updated_at) AS INTEGER), 0) * 1000
FROM thread_plans old JOIN threads t ON t.id = old.thread_id AND t.deleted_at IS NULL
WHERE CASE WHEN json_valid(old.tasks) THEN json_array_length(old.tasks) > 0 ELSE 0 END;
${event('1', `json_object('kind', 'created', 'title', '')`, header, '0')}
${event('2 + task.key', `json_object('kind', 'task_added', 'task', 't' || (task.key + 1), 'parent', NULL, 'title', json_extract(task.value, '$.title'), 'before', NULL)`, tasks, 'task.key')}
${event(
    `1 + ${total} + (SELECT count(*) FROM json_each(old.tasks) earlier WHERE earlier.key <= task.key AND ${status('earlier')} <> 'pending')`,
    `json_object('kind', 'status', 'task', 't' || (task.key + 1), 'from', 'pending', 'to', ${status('task')})`,
    tasks,
    'task.key',
    ` WHERE ${status('task')} <> 'pending'`,
  )}
${event(
    `2 + ${total} + (SELECT count(*) FROM json_each(old.tasks) other WHERE ${status('other')} <> 'pending')`,
    `json_object('kind', 'state', 'state', 'closed')`,
    header,
    '0',
    ` WHERE p.state = 'closed'`,
  )}
${guards}`;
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
 * R2 additions (docs/desarrollo/R2-PROGRESO.md):
 * - 0006_r2_agents_projects: agents, projects, project_folders. threads
 *   already has project_id/agent_id since 0002.
 * - 0007_r2_memory_context: memories (+ FTS5 index) and compactions.
 * - 0008_r2_project_docs: text documents of a project.
 * - 0009_r2_memory_rejections: suggestions the user rejected (not re-proposed).
 * - 0010_r2_folders_read_only: folder access recorded by R2 is always read-only.
 *
 * R3 additions (docs/desarrollo/R3-PROGRESO.md):
 * - 0011_r3_tools_permissions: tool_calls, approvals, operation_journal,
 *   permission_rules, checkpoints and the agents' tool policy. Approvals and
 *   the journal deliberately have no foreign keys: the audit trail must
 *   survive the deletion of the conversation or project it came from.
 * - 0012_r3_command_rule_identity: command rules carry shell and timeout; older command
 *   rules are removed (ambiguous, ADR-055).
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
  {
    id: '0006_r2_agents_projects',
    sql: `CREATE TABLE agents (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL DEFAULT 'own',
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT '',
  instructions TEXT NOT NULL DEFAULT '',
  model_preference_json TEXT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  instructions TEXT NOT NULL DEFAULT '',
  default_agent_id TEXT NULL REFERENCES agents(id) ON DELETE SET NULL,
  default_model_json TEXT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE project_folders (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  path TEXT NOT NULL,
  path_key TEXT NOT NULL,
  kind TEXT NOT NULL,
  access TEXT NOT NULL,
  added_at INTEGER NOT NULL,
  UNIQUE (project_id, path_key)
);
CREATE INDEX idx_threads_project ON threads (project_id);`,
  },
  {
    id: '0007_r2_memory_context',
    sql: `CREATE TABLE memories (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL,
  scope_id TEXT NULL,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  source TEXT NOT NULL,
  status TEXT NOT NULL,
  pinned INTEGER NOT NULL DEFAULT 0,
  source_thread_id TEXT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_memories_scope ON memories (scope, scope_id, status);
CREATE VIRTUAL TABLE memories_fts USING fts5(
  title, content, content='memories', content_rowid='rowid',
  tokenize='unicode61 remove_diacritics 2'
);
CREATE TRIGGER memories_fts_insert AFTER INSERT ON memories BEGIN
  INSERT INTO memories_fts (rowid, title, content) VALUES (new.rowid, new.title, new.content);
END;
CREATE TRIGGER memories_fts_delete AFTER DELETE ON memories BEGIN
  INSERT INTO memories_fts (memories_fts, rowid, title, content)
  VALUES ('delete', old.rowid, old.title, old.content);
END;
CREATE TRIGGER memories_fts_update AFTER UPDATE ON memories BEGIN
  INSERT INTO memories_fts (memories_fts, rowid, title, content)
  VALUES ('delete', old.rowid, old.title, old.content);
  INSERT INTO memories_fts (rowid, title, content) VALUES (new.rowid, new.title, new.content);
END;
CREATE TABLE compactions (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  covers_from_message_id TEXT NOT NULL,
  covers_to_message_id TEXT NOT NULL,
  summary_json TEXT NOT NULL,
  model_ref_json TEXT NOT NULL,
  input_tokens INTEGER NOT NULL,
  output_tokens INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  superseded_by TEXT NULL
);
CREATE INDEX idx_compactions_thread ON compactions (thread_id, superseded_by);`,
  },
  {
    id: '0008_r2_project_docs',
    sql: `CREATE TABLE project_docs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_project_docs_project ON project_docs (project_id);`,
  },
  {
    id: '0009_r2_memory_rejections',
    sql: `CREATE TABLE memory_rejections (
  scope TEXT NOT NULL,
  scope_id TEXT NOT NULL,
  content_key TEXT NOT NULL,
  rejected_at INTEGER NOT NULL,
  PRIMARY KEY (scope, scope_id, content_key)
);`,
  },
  {
    id: '0010_r2_folders_read_only',
    // R2 grants folders read-only; write access is decided with the tools in R3.
    sql: `UPDATE project_folders SET access = 'read' WHERE access <> 'read';`,
  },
  {
    id: '0011_r3_tools_permissions',
    sql: `ALTER TABLE agents ADD COLUMN tool_policy_json TEXT NULL;
CREATE TABLE tool_calls (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  thread_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  provider_call_id TEXT NOT NULL,
  tool_name TEXT NOT NULL,
  tool_version TEXT NOT NULL,
  trust_level TEXT NOT NULL,
  effects_json TEXT NOT NULL,
  status TEXT NOT NULL,
  input_summary TEXT NOT NULL,
  view_json TEXT NULL,
  result_text TEXT NULL,
  result_truncated INTEGER NOT NULL DEFAULT 0,
  error_code TEXT NULL,
  approval_id TEXT NULL,
  operation_digest TEXT NULL,
  checkpoint_id TEXT NULL,
  started_at INTEGER NOT NULL,
  ended_at INTEGER NULL,
  UNIQUE (run_id, seq)
);
CREATE INDEX idx_tool_calls_thread ON tool_calls (thread_id, started_at);
CREATE TABLE approvals (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL,
  thread_id TEXT NOT NULL,
  project_id TEXT NULL,
  tool_call_id TEXT NOT NULL,
  tool_name TEXT NOT NULL,
  tool_version TEXT NOT NULL,
  trust_level TEXT NOT NULL,
  effects_json TEXT NOT NULL,
  view_json TEXT NOT NULL,
  operation_digest TEXT NOT NULL,
  data_leaves_device INTEGER NOT NULL DEFAULT 0,
  rule_pattern_json TEXT NULL,
  status TEXT NOT NULL,
  decision TEXT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  decided_at INTEGER NULL,
  consumed_at INTEGER NULL
);
CREATE INDEX idx_approvals_status ON approvals (status, created_at);
CREATE INDEX idx_approvals_thread ON approvals (thread_id);
CREATE TABLE operation_journal (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL,
  tool_call_id TEXT NOT NULL,
  tool_name TEXT NOT NULL,
  summary TEXT NOT NULL,
  operation_digest TEXT NOT NULL,
  phase TEXT NOT NULL,
  idempotent INTEGER NOT NULL,
  trust_level TEXT NOT NULL,
  checkpoint_id TEXT NULL,
  canonical_json TEXT NULL,
  outcome TEXT NULL,
  resolution TEXT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX idx_journal_call ON operation_journal (tool_call_id, phase);
CREATE TABLE permission_rules (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  folder TEXT NOT NULL,
  command TEXT NULL,
  cwd TEXT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_rules_project ON permission_rules (project_id);
CREATE TABLE checkpoints (
  id TEXT PRIMARY KEY,
  project_id TEXT NULL,
  thread_id TEXT NULL,
  run_id TEXT NULL,
  folder_path TEXT NOT NULL,
  reason TEXT NOT NULL,
  file_count INTEGER NOT NULL,
  bytes INTEGER NOT NULL,
  complete INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  restored_at INTEGER NULL
);
CREATE INDEX idx_checkpoints_project ON checkpoints (project_id, created_at);`,
  },
  {
    // R3 independent verification (H1): a command rule is the exact operation, so it now carries
    // the interpreter and the timeout. Rules saved before have neither and may even cover commands
    // that write (ADR-055), so they are ambiguous: they are removed and must be granted again.
    id: '0012_r3_command_rule_identity',
    sql: `ALTER TABLE permission_rules ADD COLUMN shell TEXT NULL;
ALTER TABLE permission_rules ADD COLUMN timeout_seconds INTEGER NULL;
DELETE FROM permission_rules WHERE kind = 'command';`,
  },
  {
    // R3.1 (R3.1-DISENO §2): the transcript of a run, so work done with tools survives the process.
    // Additive only: no existing row is rewritten. compactions.scope_json records which scope a
    // summary built from tool results belongs to (§0 bis B).
    id: '0013_r3_1_run_continuity',
    sql: `CREATE TABLE run_entries (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  kind TEXT NOT NULL,
  turn INTEGER NOT NULL,
  content_json TEXT NOT NULL,
  tool_call_id TEXT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (run_id, seq)
);
CREATE INDEX idx_run_entries_thread ON run_entries (thread_id, run_id, seq);
CREATE INDEX idx_run_entries_call ON run_entries (tool_call_id);
ALTER TABLE runs ADD COLUMN project_id TEXT NULL;
ALTER TABLE runs ADD COLUMN transcript_version INTEGER NULL;
ALTER TABLE runs ADD COLUMN stop_reason TEXT NULL;
ALTER TABLE runs ADD COLUMN attempts_json TEXT NULL;
ALTER TABLE tool_calls ADD COLUMN turn INTEGER NULL;
ALTER TABLE tool_calls ADD COLUMN call_key TEXT NULL;
ALTER TABLE compactions ADD COLUMN covers_to_entry_seq INTEGER NULL;
ALTER TABLE compactions ADD COLUMN covers_run_id TEXT NULL;
ALTER TABLE compactions ADD COLUMN scope_json TEXT NULL;`,
  },
  {
    id: '0014_r3_1_call_access',
    sql: `ALTER TABLE tool_calls ADD COLUMN access_json TEXT NULL;`,
  },
  {
    // What an answer and a memory the app derived depended on, so revoking a permission also
    // stops them from being sent. Additive only: existing rows stay null, which reads as unknown.
    id: '0015_r3_1_provenance',
    sql: `ALTER TABLE runs ADD COLUMN access_json TEXT NULL;
ALTER TABLE memories ADD COLUMN access_json TEXT NULL;`,
  },
  {
    // A-04: what each request to the summarizer spent. Additive; summaries made before are not counted.
    id: '0016_summarizer_usage',
    sql: `CREATE TABLE summarizer_usage (
  thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  input_tokens INTEGER NULL,
  output_tokens INTEGER NULL,
  exact INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_summarizer_usage_thread ON summarizer_usage (thread_id);`,
  },
  {
    // UX-04/UX-06: permission mode and matrix per level. Additive; without rows everything asks, as before.
    id: '0017_permission_settings',
    sql: `CREATE TABLE permission_settings (
  scope TEXT NOT NULL,
  target_id TEXT NOT NULL,
  layer_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (scope, target_id)
);`,
  },
  {
    // UX-10: where in the answer each call happened, so the chat can show them in order. Additive.
    id: '0018_r3_tool_call_position',
    sql: `ALTER TABLE tool_calls ADD COLUMN text_offset INTEGER NULL;`,
  },
  {
    // V2.5 E8: pinned and archived conversations, and whether the title is still nobody's choice. Additive.
    id: '0019_thread_organization',
    sql: `ALTER TABLE threads ADD COLUMN pinned_at INTEGER NULL;
ALTER TABLE threads ADD COLUMN archived_at INTEGER NULL;
ALTER TABLE threads ADD COLUMN auto_title INTEGER NOT NULL DEFAULT 0;`,
  },
  {
    // V2.5 E11: the agent's work plan of each conversation. Additive.
    id: '0020_thread_plans',
    sql: `CREATE TABLE thread_plans (
  thread_id TEXT PRIMARY KEY REFERENCES threads(id) ON DELETE CASCADE,
  tasks TEXT NOT NULL,
  updated_at TEXT NOT NULL
);`,
  },
  {
    // V2.5 E12: deliberately saved results. A deleted conversation leaves them unlinked. Additive.
    id: '0021_artifacts',
    sql: `CREATE TABLE artifacts (
  id TEXT PRIMARY KEY,
  thread_id TEXT NULL REFERENCES threads(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  kind TEXT NOT NULL,
  content TEXT NOT NULL,
  pinned INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_artifacts_thread ON artifacts (thread_id);`,
  },
  {
    // E11.1a: where each plan text was written, so it is only given back under that scope. Additive.
    id: '0022_plan_origins',
    sql: `ALTER TABLE thread_plans ADD COLUMN origins_json TEXT NULL;`,
  },
  {
    // E11.1a (H-03): whoever writes afterwards, a deleted conversation takes no content.
    id: '0023_deleted_conversation_guard',
    // The tables that existed then; later ones bring their own trigger.
    sql: deletedConversationGuard(DELETED_TABLES.filter((table) => table !== 'plans' && table !== 'plan_events')),
  },
  {
    // E11.1a: a saved artifact keeps its project on its own, and a rejection remembers where it came
    // from so it can go with that conversation. Additive.
    id: '0024_artifact_project_and_rejection_source',
    sql: `ALTER TABLE artifacts ADD COLUMN project_id TEXT NULL;
UPDATE artifacts SET project_id = (SELECT project_id FROM threads WHERE threads.id = artifacts.thread_id);
ALTER TABLE memory_rejections ADD COLUMN source_thread_id TEXT NULL;
CREATE TRIGGER guard_artifacts BEFORE INSERT ON artifacts
WHEN EXISTS (SELECT 1 FROM threads WHERE id = NEW.thread_id AND deleted_at IS NOT NULL) BEGIN SELECT RAISE(IGNORE); END;
CREATE TRIGGER guard_memories BEFORE INSERT ON memories
WHEN NEW.source = 'agent' AND EXISTS (SELECT 1 FROM threads WHERE id = NEW.source_thread_id AND deleted_at IS NOT NULL) BEGIN SELECT RAISE(IGNORE); END;`,
  },
  {
    // E11.1a: copies whose record is gone but whose files could not be removed yet.
    id: '0025_pending_file_deletions',
    sql: `CREATE TABLE pending_file_deletions (checkpoint_id TEXT PRIMARY KEY, created_at INTEGER NOT NULL);`,
  },
  {
    // E11.1a: which deletions already removed their content (earlier ones did not), and the key
    // under which rejected suggestions are remembered without their text.
    id: '0026_purged_conversations',
    sql: `ALTER TABLE threads ADD COLUMN purged_at INTEGER NULL;
CREATE TABLE profile_keys (name TEXT PRIMARY KEY, value TEXT NOT NULL);`,
  },
  {
    // E11.1b (ADR-092): work plans as a header and the events that make them. The lists of 0020 are
    // copied over (not those of deleted conversations) and their table is kept.
    id: '0027_work_plans',
    sql: workPlans(),
  },
  {
    // ADR-104: workspace trust per granted folder. Folders already granted were authorized by the
    // user, so they start trusted with the access they had.
    id: '0028_folder_trust',
    sql: `ALTER TABLE project_folders ADD COLUMN trusted INTEGER NOT NULL DEFAULT 1;`,
  },
  {
    // CAS 0.0.8 (ADR-107): attachments the person contributes to a message. Content lives in the
    // managed blob store (<data>/blobs/<sha256>), never in SQLite; these rows hold metadata and
    // relations. Additive: older conversations simply have no rows here.
    id: '0029_attachments',
    sql: `CREATE TABLE attachments (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  message_id TEXT NULL,
  name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  kind TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  status TEXT NOT NULL,
  extracted_chars INTEGER NULL,
  transformed INTEGER NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_attachments_message ON attachments (message_id);
CREATE INDEX idx_attachments_sha ON attachments (sha256);`,
  },
  {
    // CAS 0.0.8 (ADR-108): permission modes and rules after Claude Code replace the mode matrix.
    // Nothing is widened: "full access" becomes acceptEdits with a mark, so the person turns bypass
    // on themselves; "always ask" keeps asking to read through an ask rule.
    id: '0030_permission_modes',
    sql: `
ALTER TABLE tool_calls ADD COLUMN authorized_by TEXT NULL;
DROP TABLE permission_rules;
UPDATE permission_settings SET layer_json = json_patch('{}', json_object(
  'mode', CASE json_extract(layer_json, '$.mode')
    WHEN 'ask' THEN 'manual'
    WHEN 'develop' THEN 'acceptEdits'
    WHEN 'full' THEN (CASE scope WHEN 'agent' THEN NULL ELSE 'acceptEdits' END)
  END,
  'legacyFullAccess', json(CASE WHEN scope <> 'agent' AND json_extract(layer_json, '$.mode') = 'full' THEN 'true' END),
  'rules', json_object(
    'deny', json((SELECT json_group_array(tool) FROM (
      SELECT 'Read' AS tool WHERE json_extract(layer_json, '$.overrides.read') = 'deny'
      UNION ALL SELECT 'Edit' WHERE json_extract(layer_json, '$.overrides.write') = 'deny'
      UNION ALL SELECT 'Terminal' WHERE json_extract(layer_json, '$.overrides.command') = 'deny'
        OR json_extract(layer_json, '$.overrides.command_read') = 'deny'))),
    'ask', json((SELECT json_group_array(tool) FROM (
      SELECT 'Read' AS tool WHERE json_extract(layer_json, '$.overrides.read') = 'ask'
        OR (json_extract(layer_json, '$.mode') = 'ask' AND json_extract(layer_json, '$.overrides.read') IS NULL)
      UNION ALL SELECT 'Edit' WHERE json_extract(layer_json, '$.overrides.write') = 'ask'
      UNION ALL SELECT 'Terminal' WHERE json_extract(layer_json, '$.overrides.command') = 'ask'
        OR json_extract(layer_json, '$.overrides.command_read') = 'ask'))),
    'allow', json((SELECT json_group_array(tool) FROM (
      SELECT 'Read' AS tool WHERE json_extract(layer_json, '$.overrides.read') = 'allow'
      UNION ALL SELECT 'Edit' WHERE json_extract(layer_json, '$.overrides.write') = 'allow'
      UNION ALL SELECT 'Terminal' WHERE json_extract(layer_json, '$.overrides.command') = 'allow')))
  )
));
`,
  },
  {
    // CAS 0.0.9 (MOD-01): what the person chose for the reasoning of a model
    // (effort level) and, per run, the reasoning setting its request used.
    // Additive only: older rows read as "the provider default".
    id: '0031_reasoning_choices',
    sql: `ALTER TABLE runs ADD COLUMN reasoning_settings_json TEXT NULL;`,
  },
  {
    id: '0032_delegations',
    sql: `CREATE TABLE delegations (
  id TEXT PRIMARY KEY,
  parent_thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  parent_run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  parent_call_id TEXT NOT NULL,
  status TEXT NOT NULL,
  usage_json TEXT NULL,
  UNIQUE (parent_run_id, parent_call_id)
);
CREATE UNIQUE INDEX idx_delegations_active ON delegations (parent_thread_id) WHERE status = 'running';`,
  },
  {
    id: '0033_delegation_activity',
    sql: `DROP INDEX idx_delegations_active;
CREATE INDEX idx_delegations_thread ON delegations (parent_thread_id);
ALTER TABLE delegations ADD COLUMN activity_json TEXT NULL;`,
  },
  {
    id: '0034_delegation_privacy',
    sql: `DELETE FROM delegations WHERE parent_thread_id IN (SELECT id FROM threads WHERE deleted_at IS NOT NULL);
CREATE TRIGGER guard_delegations BEFORE INSERT ON delegations
WHEN EXISTS (SELECT 1 FROM threads WHERE id = NEW.parent_thread_id AND deleted_at IS NOT NULL)
BEGIN SELECT RAISE(IGNORE); END;`,
  },
  {
    // The project's Contexto tab: files the person incorporated (content in
    // the managed blob store, deduplicated by hash) and pins (references to
    // project resources; pinning never copies or grants access). Additive.
    id: '0035_project_resources',
    sql: `CREATE TABLE project_files (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  kind TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_project_files_project ON project_files (project_id);
CREATE INDEX idx_project_files_sha ON project_files (sha256);
CREATE TABLE project_pins (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  resource_key TEXT NOT NULL,
  kind TEXT NOT NULL,
  folder_id TEXT NULL,
  rel_path TEXT NULL,
  doc_id TEXT NULL,
  file_id TEXT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (project_id, resource_key)
);
CREATE INDEX idx_project_pins_project ON project_pins (project_id, created_at);`,
  },
];

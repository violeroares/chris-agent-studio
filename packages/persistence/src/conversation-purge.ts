import type { SqlDriver } from './driver';

/**
 * How each row that stays loses the content of a deleted conversation (E11.1a). Used by the purge
 * and, frozen, by the triggers of migration 0023: a new content column needs a new migration.
 * Attachments are not scrubbed here: their rows go with the thread by the cascade on
 * `attachments.thread_id`, and the Core Host removes their blobs afterwards (0.0.8, ADR-107).
 */
export const SCRUBBED_TABLES = [
  {
    table: 'messages',
    columns: ['content_json'],
    set: `content_json = '{"schemaVersion":1,"text":"","reasoning":null}'`,
    owner: (row: string) => `${row}thread_id`,
  },
  {
    table: 'runs',
    columns: ['error_json', 'attempts_json'],
    // The code says what happened; the message may quote what was said.
    set: `error_json = CASE WHEN error_json IS NULL THEN NULL ELSE json_object('code', CASE WHEN json_valid(error_json) THEN json_extract(error_json, '$.code') ELSE 'INTERNAL' END, 'message', '—', 'retryable', json('false')) END, attempts_json = NULL`,
    owner: (row: string) => `${row}thread_id`,
  },
  {
    table: 'run_steps',
    columns: ['payload_json'],
    set: `payload_json = '{}'`,
    owner: (row: string) => `(SELECT thread_id FROM runs WHERE id = ${row}run_id)`,
  },
  {
    table: 'tool_calls',
    columns: ['input_summary', 'view_json', 'result_text', 'provider_call_id'],
    set: `input_summary = '', view_json = NULL, result_text = NULL, provider_call_id = ''`,
    owner: (row: string) => `${row}thread_id`,
  },
  {
    table: 'approvals',
    columns: ['view_json', 'rule_pattern_json'],
    set: `view_json = '{"title":"","target":"","cwd":null,"lines":[],"preview":null,"warnings":[]}', rule_pattern_json = NULL`,
    owner: (row: string) => `${row}thread_id`,
  },
  {
    table: 'operation_journal',
    columns: ['summary', 'canonical_json'],
    set: `summary = '—', canonical_json = NULL`,
    owner: (row: string) => `(SELECT thread_id FROM runs WHERE id = ${row}run_id)`,
  },
] as const;

/** Tables whose rows are only content: they go. */
export const DELETED_TABLES = ['run_entries', 'compactions', 'thread_plans', 'plan_events', 'plans'] as const;

export interface PurgeChoices {
  /** Memory the user approved from this conversation. What was only suggested always goes. */
  readonly approvedMemories?: 'keep' | 'delete' | undefined;
}

/** Removes the content of a conversation already marked as deleted. Runs inside a transaction. */
export function purgeConversation(driver: SqlDriver, threadId: string, choices: PurgeChoices = {}): void {
  driver.run(`UPDATE threads SET title = '', objective = NULL, purged_at = ? WHERE id = ? AND deleted_at IS NOT NULL`, [
    Date.now(),
    threadId,
  ]);
  for (const { table, set, owner } of SCRUBBED_TABLES) {
    driver.run(`UPDATE ${table} SET ${set} WHERE ${owner(`${table}.`)} = ?`, [threadId]);
  }
  for (const table of DELETED_TABLES) {
    driver.run(`DELETE FROM ${table} WHERE thread_id = ?`, [threadId]);
  }
  driver.run('DELETE FROM delegations WHERE parent_thread_id = ?', [threadId]);
  // The keys of the artifacts stay; the link, which no longer leads anywhere, goes.
  driver.run(
    'UPDATE artifacts SET project_id = (SELECT project_id FROM threads WHERE id = ?), thread_id = NULL WHERE thread_id = ?',
    [threadId, threadId],
  );
  const which = choices.approvedMemories === 'delete' ? '' : " AND status = 'suggested'";
  driver.run(`DELETE FROM memories WHERE source_thread_id = ? AND source = 'agent'${which}`, [threadId]);
  driver.run('DELETE FROM memory_rejections WHERE source_thread_id = ?', [threadId]);
}

/** Merges the search index so removed memory is not left in older segments. */
export function compactSearchIndex(driver: SqlDriver): void {
  driver.run("INSERT INTO memories_fts(memories_fts) VALUES('optimize')");
}

/** Moves committed pages out of the log and empties it. Not forensic erasure; skipped if busy. */
export function checkpointWal(driver: SqlDriver): void {
  try {
    driver.all('PRAGMA wal_checkpoint(TRUNCATE)');
  } catch {
    // A transaction is open or another reader holds the log: the next checkpoint does it.
  }
}

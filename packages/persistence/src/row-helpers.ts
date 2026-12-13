import type { TranscriptAccess } from '@cas/protocol';
import type { z } from 'zod';
import { CasError } from '@cas/protocol';

/**
 * Shared row-mapping helpers for the typed repositories. SQLite stores
 * timestamps as INTEGER epoch-ms and structured payloads as TEXT JSON
 * (MODELO-DATOS.md §3); the protocol speaks ISO 8601 strings and typed
 * objects. These helpers keep that translation in one place and turn any
 * malformed/stored-invalid data into typed CasErrors (never a raw throw).
 */

export function toIso(epochMs: number): string {
  return new Date(epochMs).toISOString();
}

export function parseJsonColumn<T>(schema: z.ZodType<T>, json: string, column: string): T {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new CasError('E_INTERNAL', `column "${column}" holds malformed JSON`);
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new CasError('E_VALIDATION', `column "${column}" holds an invalid value`, parsed.error.issues);
  }
  return parsed.data;
}

export function parseNullableJsonColumn<T>(
  schema: z.ZodType<T>,
  json: string | null,
  column: string,
): T | null {
  return json === null ? null : parseJsonColumn(schema, json, column);
}

/** Escapes the LIKE wildcards so a user query is matched literally. */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}
/** A stored access record; anything unreadable counts as not recorded. */
export function parseAccess(json: string | null): TranscriptAccess | null {
  if (json === null) return null;
  try {
    const value = JSON.parse(json) as Partial<TranscriptAccess>;
    return Array.isArray(value.folderIds) && Array.isArray(value.toolGroups)
      ? {
          folderIds: value.folderIds,
          toolGroups: value.toolGroups,
          ...(Array.isArray(value.projectIds) ? { projectIds: value.projectIds } : {}),
          ...(Array.isArray(value.within) ? { within: value.within } : {}),
        }
      : null;
  } catch {
    return null;
  }
}

/**
 * Evidence that nothing from tools could have reached the conversation `thread` by `at`: it had
 * called no tool, and there was no approved memory derived from a conversation that did (or from an
 * unknown one) that it could have been given. A memory reaches only its own project, so only those
 * of the projects the conversation has been in count. `except` leaves out the memory being judged.
 */
export function cleanEvidenceSql(thread: string, at: string, except = "''"): string {
  return `(NOT EXISTS (SELECT 1 FROM tool_calls c WHERE c.thread_id = ${thread} AND c.started_at <= ${at})
    AND NOT EXISTS (SELECT 1 FROM memories m2 WHERE m2.source = 'agent' AND m2.status = 'active' AND m2.id <> ${except}
      AND m2.created_at <= ${at}
      AND (m2.scope = 'global' OR m2.scope_id IN (SELECT project_id FROM threads WHERE id = ${thread}
        UNION SELECT project_id FROM runs WHERE thread_id = ${thread}))
      AND (m2.source_thread_id IS NULL OR EXISTS (SELECT 1 FROM tool_calls d WHERE d.thread_id = m2.source_thread_id))))`;
}

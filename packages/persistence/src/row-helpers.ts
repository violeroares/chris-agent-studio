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
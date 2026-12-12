import {
  CasError,
  compactionDtoSchema,
  compactionSummarySchema,
  modelRefSchema,
  newEntityId,
  transcriptScopeSchema,
  type TranscriptScope,
  type CompactionDTO,
  type CompactionSummary,
  type ModelRef,
} from '@cas/protocol';
import type { SqlDriver } from './driver';
import { parseJsonColumn, parseNullableJsonColumn, toIso } from './row-helpers';
import { withTransaction } from './transaction';

interface CompactionRow {
  readonly id: string;
  readonly thread_id: string;
  readonly covers_from_message_id: string;
  readonly covers_to_message_id: string;
  readonly summary_json: string;
  readonly model_ref_json: string;
  readonly input_tokens: number;
  readonly output_tokens: number;
  readonly created_at: number;
  readonly superseded_by: string | null;
  readonly covers_run_id: string | null;
  readonly covers_to_entry_seq: number | null;
  readonly scope_json: string | null;
}

const COMPACTION_SELECT = `SELECT id, thread_id, covers_from_message_id, covers_to_message_id, summary_json,
  model_ref_json, input_tokens, output_tokens, created_at, superseded_by,
  covers_run_id, covers_to_entry_seq, scope_json FROM compactions`;

export interface CompactionCreateInput {
  readonly threadId: string;
  readonly coversFromMessageId: string;
  readonly coversToMessageId: string;
  readonly summary: CompactionSummary;
  readonly modelRef: ModelRef;
  readonly tokensBefore: number;
  readonly tokensAfter: number;
  readonly coversRunId?: string | null;
  readonly coversToEntrySeq?: number | null;
  readonly scope?: TranscriptScope | null;
}

function toDto(row: CompactionRow): CompactionDTO {
  const parsed = compactionDtoSchema.safeParse({
    id: row.id,
    threadId: row.thread_id,
    coversFromMessageId: row.covers_from_message_id,
    coversToMessageId: row.covers_to_message_id,
    summary: parseJsonColumn(compactionSummarySchema, row.summary_json, 'compactions.summary_json'),
    modelRef: parseJsonColumn(modelRefSchema, row.model_ref_json, 'compactions.model_ref_json'),
    // H5.3: the columns keep their original names (renaming needs a table rebuild
    // for no gain). `input_tokens` holds the estimated context BEFORE the
    // compaction and `output_tokens` the estimate AFTER it; the contract and
    // every caller use tokensBefore/tokensAfter.
    tokensBefore: row.input_tokens,
    tokensAfter: row.output_tokens,
    createdAt: toIso(row.created_at),
    supersededBy: row.superseded_by,
    coversRunId: row.covers_run_id,
    coversToEntrySeq: row.covers_to_entry_seq,
    scope: parseNullableJsonColumn(transcriptScopeSchema, row.scope_json, 'compactions.scope_json'),
  });
  if (!parsed.success) {
    throw new CasError('E_VALIDATION', 'compaction row failed schema validation', parsed.error.issues);
  }
  return parsed.data;
}

/**
 * Persists compaction summaries. Messages are never touched: the latest
 * non-superseded row decides which prefix of the history is replaced by its
 * summary when a request is built.
 */
export class CompactionRepository {
  constructor(private readonly driver: SqlDriver) {}

  latest(threadId: string): CompactionDTO | null {
    const row = this.driver.get<CompactionRow>(
      `${COMPACTION_SELECT} WHERE thread_id = ? AND superseded_by IS NULL ORDER BY created_at DESC, rowid DESC LIMIT 1`,
      [threadId],
    );
    return row === undefined ? null : toDto(row);
  }

  recordUsage(
    threadId: string,
    usage: { readonly inputTokens: number | null; readonly outputTokens: number | null; readonly exact: boolean },
  ): void {
    this.driver.run(
      'INSERT INTO summarizer_usage (thread_id, input_tokens, output_tokens, exact, created_at) VALUES (?, ?, ?, ?, ?)',
      [threadId, usage.inputTokens, usage.outputTokens, usage.exact ? 1 : 0, Date.now()],
    );
  }

  usageByThread(threadId: string): { inputTokens: number | null; outputTokens: number | null; exact: boolean }[] {
    return this.driver
      .all<{ input_tokens: number | null; output_tokens: number | null; exact: number }>(
        'SELECT input_tokens, output_tokens, exact FROM summarizer_usage WHERE thread_id = ?',
        [threadId],
      )
      .map((row) => ({ inputTokens: row.input_tokens, outputTokens: row.output_tokens, exact: row.exact === 1 }));
  }

  /** Oldest first. */
  list(threadId: string): CompactionDTO[] {
    return this.driver
      .all<CompactionRow>(`${COMPACTION_SELECT} WHERE thread_id = ? ORDER BY created_at ASC, rowid ASC`, [
        threadId,
      ])
      .map(toDto);
  }

  /** Inserts a compaction and supersedes the previous one atomically. */
  create(input: CompactionCreateInput): CompactionDTO {
    const now = Date.now();
    const id = newEntityId('cmp', now);
    withTransaction(this.driver, () => {
      this.driver.run('UPDATE compactions SET superseded_by = ? WHERE thread_id = ? AND superseded_by IS NULL', [
        id,
        input.threadId,
      ]);
      this.driver.run(
        `INSERT INTO compactions (id, thread_id, covers_from_message_id, covers_to_message_id, summary_json,
           model_ref_json, input_tokens, output_tokens, created_at, covers_run_id, covers_to_entry_seq, scope_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          input.threadId,
          input.coversFromMessageId,
          input.coversToMessageId,
          JSON.stringify(compactionSummarySchema.parse(input.summary)),
          JSON.stringify(modelRefSchema.parse(input.modelRef)),
          input.tokensBefore,
          input.tokensAfter,
          now,
          input.coversRunId ?? null,
          input.coversToEntrySeq ?? null,
          input.scope == null ? null : JSON.stringify(transcriptScopeSchema.parse(input.scope)),
        ],
      );
    });
    const created = this.latest(input.threadId);
    if (created === null) {
      throw new CasError('E_INTERNAL', 'compaction was not persisted');
    }
    return created;
  }
}

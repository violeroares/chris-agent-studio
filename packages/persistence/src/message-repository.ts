import {
  CasError,
  messageContentSchema,
  messageDtoSchema,
  messageRoleSchema,
  messageStatusSchema,
  modelRefSchema,
  newEntityId,
  tokenCountKindSchema,
  type MessageDTO,
  type MessageRole,
  type MessageStatus,
  type ModelRef,
  type TokenCountKind,
} from '@cas/protocol';
import type { SqlDriver } from './driver';
import { parseJsonColumn, toIso } from './row-helpers';

interface MessageRow {
  readonly id: string;
  readonly thread_id: string;
  readonly role: string;
  readonly content_json: string;
  readonly model_ref_json: string | null;
  readonly run_id: string | null;
  readonly token_count: number | null;
  readonly token_count_kind: string | null;
  readonly status: string;
  readonly created_at: number;
}

export interface MessageAppendInput {
  readonly threadId: string;
  readonly role: MessageRole;
  readonly text: string;
  readonly reasoning?: string | null;
  readonly boundaries?: MessageDTO['boundaries'];
  readonly modelRef?: ModelRef | null;
  readonly runId?: string | null;
  readonly tokenCount?: number | null;
  readonly tokenCountKind?: TokenCountKind | null;
  /** Completion state (R1-UX.1): defaults to `complete`. */
  readonly status?: MessageStatus;
  readonly createdAt?: number;
}

export interface MessageListParams {
  /** Return only the most recent N messages (still ordered oldest → newest). */
  readonly limit?: number;
}

const MESSAGE_COLUMNS = `id, thread_id, role, content_json, model_ref_json, run_id,
  token_count, token_count_kind, status, created_at`;

function toDto(row: MessageRow): MessageDTO {
  const content = parseJsonColumn(messageContentSchema, row.content_json, 'messages.content_json');
  const modelRef =
    row.model_ref_json === null ? null : parseJsonColumn(modelRefSchema, row.model_ref_json, 'messages.model_ref_json');
  const parsed = messageDtoSchema.safeParse({
    id: row.id,
    threadId: row.thread_id,
    role: row.role,
    text: content.text,
    reasoning: content.reasoning,
    ...(content.boundaries === undefined ? {} : { boundaries: content.boundaries }),
    modelRef,
    runId: row.run_id,
    tokenCount: row.token_count,
    tokenCountKind: row.token_count_kind,
    status: row.status,
    createdAt: toIso(row.created_at),
  });
  if (!parsed.success) {
    throw new CasError('E_VALIDATION', 'message row failed schema validation', parsed.error.issues);
  }
  return parsed.data;
}

/**
 * Persists conversation messages (MODELO-DATOS §3). Content is stored as
 * `{ schemaVersion, text, reasoning }` so reasoning stays separable for the
 * UI (R1 goal: "visualización diferenciada del razonamiento"). The runtime
 * appends the user message and the assistant message on completion — or, on
 * cancellation, the partial reply as a `cancelled` message (R1-UX.1 audit:
 * the stopped-generation state stays in the visual history, out of the
 * inference context) —; it decides thread recency via ThreadRepository.touch
 * within the same transaction.
 */
export class MessageRepository {
  constructor(private readonly driver: SqlDriver) {}

  append(input: MessageAppendInput): MessageDTO {
    const role = messageRoleSchema.parse(input.role);
    const status = messageStatusSchema.parse(input.status ?? 'complete');
    const createdAt = input.createdAt ?? Date.now();
    const id = newEntityId('msg', createdAt);
    const content = messageContentSchema.parse({
      schemaVersion: 1,
      text: input.text,
      reasoning: input.reasoning ?? null,
      ...(input.boundaries === undefined ? {} : { boundaries: input.boundaries }),
    });
    const modelRef = input.modelRef === undefined ? null : modelRefSchema.parse(input.modelRef);
    const tokenCountKind =
      input.tokenCountKind === undefined || input.tokenCountKind === null
        ? null
        : tokenCountKindSchema.parse(input.tokenCountKind);
    this.driver.run(
      `INSERT INTO messages (id, thread_id, role, content_json, model_ref_json, run_id,
         token_count, token_count_kind, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        input.threadId,
        role,
        JSON.stringify(content),
        modelRef === null ? null : JSON.stringify(modelRef),
        input.runId ?? null,
        input.tokenCount ?? null,
        tokenCountKind,
        status,
        createdAt,
      ],
    );
    return toDto({
      id,
      thread_id: input.threadId,
      role,
      content_json: JSON.stringify(content),
      model_ref_json: modelRef === null ? null : JSON.stringify(modelRef),
      run_id: input.runId ?? null,
      token_count: input.tokenCount ?? null,
      token_count_kind: tokenCountKind,
      status,
      created_at: createdAt,
    });
  }

  list(threadId: string, params: MessageListParams = {}): MessageDTO[] {
    const limit = params.limit;
    if (limit === undefined) {
      const rows = this.driver.all<MessageRow>(
        `SELECT ${MESSAGE_COLUMNS} FROM messages WHERE thread_id = ? ORDER BY created_at ASC`,
        [threadId],
      );
      return rows.map(toDto);
    }
    // Most recent N, returned oldest → newest for chat rendering.
    const rows = this.driver.all<MessageRow>(
      `SELECT ${MESSAGE_COLUMNS} FROM messages WHERE thread_id = ? ORDER BY created_at DESC LIMIT ?`,
      [threadId, limit],
    );
    return rows.reverse().map(toDto);
  }

  getById(messageId: string): MessageDTO | null {
    const row = this.driver.get<MessageRow>(`SELECT ${MESSAGE_COLUMNS} FROM messages WHERE id = ?`, [
      messageId,
    ]);
    return row === undefined ? null : toDto(row);
  }
}
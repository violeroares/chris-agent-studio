import type { MessageDTO, ModelMessage, ToolResultPart, TranscriptEntry, TranscriptPart, TranscriptScope } from '@cas/protocol';
import type { RunTranscript } from './transcript';

/**
 * Builds the history a model receives from the visible messages and the transcripts of their runs
 * (R3.1-DISENO §2, §0 bis B). Pure: nothing here reads or writes.
 */

export const OMITTED_RESULT_TEXT = 'Omitted by the application: this result belongs to a different scope.';
export const MISSING_RESULT_TEXT =
  'No result was recorded for this call: do not assume it happened, and do not repeat it without verifying.';

/** A piece of history that is kept or summarized whole. */
export interface HistoryBlock {
  readonly kind: 'message' | 'turn' | 'note';
  readonly messages: ModelMessage[];
  /** The message of a `message` block; for a turn, the message that started its run. */
  readonly messageId: string | null;
  readonly runId: string | null;
  /** Last transcript entry of a turn. */
  readonly seq: number;
  /** A request kept literal because part of its run is already summarized. */
  readonly pinned: boolean;
  /** Folders whose content the block carries, and the tool groups that read it. */
  readonly folderIds: readonly string[];
  readonly toolGroups: readonly string[];
}

export interface HistoryInput {
  /** Messages not covered by a compaction, complete ones only. */
  readonly messages: readonly MessageDTO[];
  readonly transcripts: readonly RunTranscript[];
  readonly scope: TranscriptScope;
  /** A compaction that cut inside a run: its request and the entry it summarized up to. */
  readonly resume?: { readonly trigger: MessageDTO; readonly afterSeq: number } | undefined;
}

function groupAllowed(group: string, scope: TranscriptScope): boolean {
  return scope.toolGroups === undefined || scope.toolGroups.includes(group);
}

/** Whether content gathered under `stored` may be sent under `current`. */
export function scopeAllows(stored: TranscriptScope, current: TranscriptScope): boolean {
  return (
    stored.projectId === current.projectId &&
    stored.agentId === current.agentId &&
    stored.folderIds.every((id) => current.folderIds.includes(id)) &&
    (stored.toolGroups ?? []).every((group) => groupAllowed(group, current))
  );
}

export function historyMessages(blocks: readonly HistoryBlock[]): ModelMessage[] {
  return blocks.flatMap((block) => block.messages);
}

function textMessage(role: ModelMessage['role'], text: string): ModelMessage {
  return { role, parts: [{ type: 'text', text }] };
}

function messageBlock(message: MessageDTO, text: string, pinned = false): HistoryBlock {
  return {
    kind: 'message',
    messages: [textMessage(message.role, text)],
    messageId: message.id,
    runId: message.runId ?? null,
    seq: -1,
    pinned,
    folderIds: [],
    toolGroups: [],
  };
}

interface Turn {
  readonly assistant: TranscriptEntry;
  readonly results: Map<string, ToolResultPart>;
  lastSeq: number;
}

function turnsOf(entries: readonly TranscriptEntry[]): Turn[] {
  const turns: Turn[] = [];
  const byRef = new Map<string, Turn>();
  for (const entry of [...entries].sort((a, b) => a.seq - b.seq)) {
    if (entry.kind === 'assistant') {
      const turn: Turn = { assistant: entry, results: new Map(), lastSeq: entry.seq };
      turns.push(turn);
      for (const part of entry.parts) {
        if (isCall(part)) byRef.set(part.ref, turn);
      }
    } else if (entry.kind === 'tool_result') {
      for (const part of entry.parts) {
        const turn = isResult(part) ? byRef.get(part.ref) : undefined;
        if (turn !== undefined && isResult(part)) {
          turn.results.set(part.ref, part);
          turn.lastSeq = Math.max(turn.lastSeq, entry.seq);
        }
      }
    }
  }
  return turns;
}

type CallPart = Extract<TranscriptPart, { type: 'tool_call'; ref: string }>;

function isCall(part: TranscriptPart): part is CallPart {
  return part.type === 'tool_call' && 'ref' in part;
}

function isResult(part: TranscriptPart): part is ToolResultPart {
  return part.type === 'tool_result' && 'ref' in part;
}

function textOf(part: TranscriptPart): string | null {
  return part.type === 'text' && 'text' in part && typeof part.text === 'string' ? part.text : null;
}

/** The final answer repeats what the turns already said; only what is new is kept. */
function remainder(text: string, turns: readonly Turn[]): string {
  let rest = text;
  for (const turn of turns) {
    const said = turn.assistant.parts.map(textOf).join('');
    if (said !== '' && rest.startsWith(said)) {
      rest = rest.slice(said.length).replace(/^\n+/, '');
    }
  }
  return rest;
}

export function buildHistory(input: HistoryInput): HistoryBlock[] {
  const byTrigger = new Map<string, RunTranscript[]>();
  for (const run of input.transcripts) {
    byTrigger.set(run.triggerMessageId, [...(byTrigger.get(run.triggerMessageId) ?? []), run]);
  }
  const used = new Set<string>();
  const wireId = (id: string): string => {
    let candidate = id;
    for (let index = 2; used.has(candidate); index += 1) {
      candidate = `${id.slice(0, 190)}_${String(index)}`;
    }
    used.add(candidate);
    return candidate;
  };

  const blocks: HistoryBlock[] = [];
  /** Turns of runs whose final answer has not appeared yet, by run. */
  const open = new Map<string, { turns: Turn[]; stopReason: string | null; included: boolean }>();

  const close = (): void => {
    for (const [runId, run] of open) {
      const reason = run.stopReason === null ? '' : ` (${run.stopReason})`;
      blocks.push({
        kind: 'note',
        messages: [textMessage('assistant', `[Application note: this run stopped before answering${reason}.]`)],
        messageId: null,
        runId,
        seq: -1,
        pinned: false,
        folderIds: [],
        toolGroups: [],
      });
    }
    open.clear();
  };

  const addTurns = (trigger: MessageDTO, afterSeq: number): void => {
    for (const run of byTrigger.get(trigger.id) ?? []) {
      const sameScope = run.projectId === input.scope.projectId && run.agentId === input.scope.agentId;
      const all = turnsOf(run.entries);
      const turns = all.filter((turn) => turn.lastSeq > afterSeq);
      for (const turn of turns) {
        const calls: ModelMessage['parts'] = [];
        const results: ModelMessage['parts'] = [];
        const folderIds: string[] = [];
        const toolGroups: string[] = [];
        for (const part of turn.assistant.parts) {
          const said = textOf(part);
          if (said !== null) {
            // What another scope's turns said is only visible through the answer the user got.
            if (sameScope && said !== '') calls.push({ type: 'text', text: said });
          } else if (isCall(part)) {
            const result = turn.results.get(part.ref);
            const folder = result?.folderId;
            const group = result?.toolGroup;
            const allowed =
              sameScope &&
              (folder === undefined || input.scope.folderIds.includes(folder)) &&
              (group === undefined || groupAllowed(group, input.scope));
            if (allowed && folder !== undefined) folderIds.push(folder);
            if (allowed && group !== undefined) toolGroups.push(group);
            const id = wireId(part.id);
            calls.push({ type: 'tool_call', id, name: part.name, arguments: allowed ? part.arguments : '{}' });
            results.push({
              type: 'tool_result',
              callId: id,
              name: part.name,
              text: !allowed ? OMITTED_RESULT_TEXT : (result?.text ?? MISSING_RESULT_TEXT),
              isError: result === undefined ? true : result.isError,
            });
          }
          // Reasoning and provider data are kept in storage and never sent.
        }
        if (calls.length === 0) continue;
        const messages: ModelMessage[] = [{ role: 'assistant', parts: calls }];
        if (results.length > 0) messages.push({ role: 'tool', parts: results });
        blocks.push({ kind: 'turn', messages, messageId: trigger.id, runId: run.runId, seq: turn.lastSeq, pinned: false, folderIds, toolGroups });
      }
      if (turns.length > 0) {
        open.set(run.runId, { turns: sameScope ? all : [], stopReason: run.stopReason, included: true });
      }
    }
  };

  if (input.resume !== undefined) {
    blocks.push(messageBlock(input.resume.trigger, input.resume.trigger.text, true));
    addTurns(input.resume.trigger, input.resume.afterSeq);
  }
  for (const message of input.messages) {
    if (message.role === 'user') {
      close();
      blocks.push(messageBlock(message, message.text));
      addTurns(message, -1);
      continue;
    }
    const run = message.runId === null || message.runId === undefined ? undefined : open.get(message.runId);
    if (run === undefined) {
      blocks.push(messageBlock(message, message.text));
      continue;
    }
    const rest = remainder(message.text, run.turns);
    if (rest !== '') {
      blocks.push(messageBlock(message, rest));
      open.delete(message.runId!);
    }
  }
  return blocks;
}

import type {
  AccessOwner,
  AccessPart,
  MessageDTO,
  ModelMessage,
  ToolResultPart,
  TranscriptAccess,
  TranscriptEntry,
  TranscriptPart,
  TranscriptScope,
} from '@cas/protocol';
import type { RunTranscript } from './transcript';

/**
 * Builds the history a model receives from the visible messages and the transcripts of their runs
 * (R3.1-DISENO §2, §0 bis B). Pure: nothing here reads or writes.
 */

export const OMITTED_RESULT_TEXT = 'Omitted by the application: this result belongs to a different scope.';
/** Reads shorter than this are not worth leaving out of old history. */
const REDUCIBLE_CHARS = 1_000;

/** The host's request to go on with a reply that reached the output limit. It carries no content. */
export const CONTINUE_REPLY_TEXT =
  '[Application note: your previous reply was cut off by the output limit. Continue exactly where it stopped, without repeating what you already wrote and without any introduction.]';

/** Stands where an answer is not sent: the conversation keeps its shape, the content stays on screen. */
export const WITHHELD_ANSWER_TEXT =
  '[Application note: the answer to this request is not included: it may hold information from access that is no longer granted.]';

export const MISSING_RESULT_TEXT =
  'No result was recorded for this call: do not assume it happened, and do not repeat it without verifying.';

/** A read whose result can be left out of a request: repeating it is harmless. */
export interface ReducibleResult {
  /** The persisted result: its run and reference. */
  readonly key: string;
  /** Its place in the block's tool message. */
  readonly index: number;
  readonly name: string;
  readonly arguments: string;
  readonly chars: number;
  /** The result as it would be sent. */
  readonly text: string;
  /** Where it came from: folders and tool group. */
  readonly source: string;
}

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
  readonly projectIds?: readonly string[];
  readonly within?: readonly AccessOwner[];
  /** For a part of a reply that is being continued: its text, as sent. */
  readonly fragment?: string;
  /** The results of the turn that may be left out. */
  readonly reducible?: readonly ReducibleResult[];
  /** Why something of it was left out of the request. */
  readonly excluded?: Exclusion;
}

export type Exclusion = 'access' | 'unknown';

export interface HistoryInput {
  /** Messages not covered by a compaction, complete ones only. */
  readonly messages: readonly MessageDTO[];
  readonly transcripts: readonly RunTranscript[];
  readonly scope: TranscriptScope;
  /**
   * What each run's final answer depended on, by run; null or absent when that cannot be known.
   * Left out altogether only where no transcripts exist, so no tool ever ran.
   */
  readonly answers?: ReadonlyMap<string, TranscriptAccess | null> | undefined;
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
    accessAllows({ folderIds: stored.folderIds, toolGroups: stored.toolGroups ?? [], projectIds: stored.projectIds, within: stored.within }, current)
  );
}

/** Whether every folder and tool group something depends on is still granted, in its project. */
export function accessAllows(access: TranscriptAccess, current: TranscriptScope): boolean {
  return (
    access.folderIds.every((id) => current.folderIds.includes(id)) &&
    access.toolGroups.every((group) => groupAllowed(group, current)) &&
    (access.projectIds ?? []).every((id) => id === current.projectId) &&
    (access.within ?? []).every((owner) => owner.projectId === current.projectId && owner.agentId === current.agentId)
  );
}

/** The restrictions of several things put together, each one once. */
export function mergeWithin(...lists: (readonly AccessOwner[] | undefined)[]): AccessOwner[] {
  const owners = new Map<string, AccessOwner>();
  for (const owner of lists.flatMap((list) => list ?? [])) owners.set(JSON.stringify([owner.projectId, owner.agentId]), owner);
  return [...owners.values()];
}

/** `within` as it is written: absent when nothing restricts. */
export function withinOf(owners: readonly AccessOwner[] | undefined): { within?: AccessOwner[] } {
  return owners === undefined || owners.length === 0 ? {} : { within: [...owners] };
}

function isAccess(part: TranscriptPart): part is AccessPart {
  return part.type === 'access' && 'folderIds' in part;
}

export function historyMessages(blocks: readonly HistoryBlock[]): ModelMessage[] {
  return blocks.flatMap((block) => block.messages);
}

function textMessage(role: ModelMessage['role'], text: string): ModelMessage {
  return { role, parts: [{ type: 'text', text }] };
}

function messageBlock(
  message: MessageDTO,
  text: string,
  pinned = false,
  access: TranscriptAccess = { folderIds: [], toolGroups: [] },
): HistoryBlock {
  return {
    kind: 'message',
    messages: [textMessage(message.role, text)],
    messageId: message.id,
    runId: message.runId ?? null,
    seq: -1,
    pinned,
    folderIds: access.folderIds,
    toolGroups: access.toolGroups,
    projectIds: access.projectIds ?? [],
    ...withinOf(access.within),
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

function groupsOf(result: ToolResultPart): string[] {
  return [...(result.toolGroup === undefined ? [] : [result.toolGroup]), ...(result.toolGroups ?? [])];
}

function isCall(part: TranscriptPart): part is CallPart {
  return part.type === 'tool_call' && 'ref' in part;
}

function isResult(part: TranscriptPart): part is ToolResultPart {
  return part.type === 'tool_result' && 'ref' in part;
}

function textOf(part: TranscriptPart): string | null {
  return part.type === 'text' && 'text' in part && typeof part.text === 'string' ? part.text : null;
}

/**
 * What the run answered at the end. Recorded apart; without that record the visible message cannot
 * be split safely, so it is used only when every turn in it may be sent.
 */
function finalAnswer(run: RunTranscript): string | null {
  // The latest one: an attempt that did not get to be recorded as completed may have left another.
  for (const entry of [...run.entries].sort((a, b) => b.seq - a.seq)) {
    for (const part of entry.parts) {
      if (part.type === 'final' && 'text' in part && typeof part.text === 'string') return part.text;
    }
  }
  return null;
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

  const latest = input.messages.findLast((message) => message.role === 'user')?.id ?? input.resume?.trigger.id;
  const blocks: HistoryBlock[] = [];
  /** Turns of runs whose final answer has not appeared yet, by run. */
  const open = new Map<string, RunTranscript>();
  const byRun = new Map(input.transcripts.map((run) => [run.runId, run]));

  const allowedTurn = (turn: Turn, run: RunTranscript): boolean => {
    const access = turn.assistant.parts.find(isAccess);
    return (
      run.projectId === input.scope.projectId &&
      run.agentId === input.scope.agentId &&
      access !== undefined &&
      accessAllows(access, input.scope) &&
      [...turn.results.values()].every((result) =>
        accessAllows(
          {
            folderIds: [...(result.folderId === undefined ? [] : [result.folderId]), ...(result.folderIds ?? [])],
            toolGroups: groupsOf(result),
            ...withinOf(result.within),
          },
          input.scope,
        ),
      )
    );
  };

  /** What of a visible answer may be sent, whether or not its request is still in the history. */
  const answerText = (message: MessageDTO): string => {
    const run = message.runId === null || message.runId === undefined ? undefined : byRun.get(message.runId);
    const turns = run === undefined ? [] : turnsOf(run.entries);
    // No tools: the message is the answer.
    if (run === undefined || turns.length === 0) return message.text;
    return finalAnswer(run) ?? (turns.every((turn) => allowedTurn(turn, run)) ? remainder(message.text, turns) : '');
  };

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
      // The parts of an unfinished reply are only for going on with it: once the run has answered
      // they are in the answer, and once another request came they are partial text like any other.
      const lastCalls = all.findLastIndex((turn) => turn.assistant.parts.some(isCall));
      const answered =
        finalAnswer(run) !== null && input.messages.some((message) => message.role === 'assistant' && message.runId === run.runId);
      const dropped = answered || trigger.id !== latest;
      const turns = all.filter((turn, index) => turn.lastSeq > afterSeq && !(dropped && index > lastCalls));
      for (const turn of turns) {
        const access = turn.assistant.parts.find(isAccess);
        // Unknown access is treated as not granted: what the model wrote may repeat anything it saw.
        const turnAllowed = sameScope && access !== undefined && accessAllows(access, input.scope);
        let excluded: Exclusion | undefined = turnAllowed ? undefined : access === undefined ? 'unknown' : 'access';
        const calls: ModelMessage['parts'] = [];
        const results: ModelMessage['parts'] = [];
        const reducible: ReducibleResult[] = [];
        const folderIds = new Set<string>(turnAllowed ? access.folderIds : []);
        const toolGroups = new Set<string>(turnAllowed ? access.toolGroups : []);
        let within = mergeWithin(turnAllowed ? access.within : []);
        for (const part of turn.assistant.parts) {
          const said = textOf(part);
          if (said !== null) {
            // What another scope's turns said is only visible through the answer the user got.
            if (turnAllowed && said !== '') calls.push({ type: 'text', text: said });
          } else if (isCall(part)) {
            const result = turn.results.get(part.ref);
            const from = [
              ...(result?.folderId === undefined ? [] : [result.folderId]),
              ...(result?.folderIds ?? []),
            ];
            const needs = { folderIds: from, toolGroups: result === undefined ? [] : groupsOf(result), ...withinOf(result?.within) };
            const allowed = turnAllowed && accessAllows(needs, input.scope);
            if (!allowed) excluded ??= 'access';
            if (allowed) {
              for (const folder of needs.folderIds) folderIds.add(folder);
              for (const name of needs.toolGroups) toolGroups.add(name);
              within = mergeWithin(within, needs.within);
            }
            // Provider metadata may itself quote restricted content. Only transport
            // host placeholders for withheld pairs; the persistent ref never changes.
            const id = wireId(allowed ? part.id : 'omitted_' + String(used.size + 1));
            const name = allowed ? part.name : 'omitted_tool';
            calls.push({ type: 'tool_call', id, name, arguments: allowed ? part.arguments : '{}' });
            const answer = {
              type: 'tool_result' as const,
              callId: id,
              name,
              text: !allowed ? OMITTED_RESULT_TEXT : (result?.text ?? MISSING_RESULT_TEXT),
              isError: !allowed || result === undefined || result.isError,
            };
            // Never one that is withheld: its notice would name what may no longer be seen.
            if (allowed && result?.replayable === true && answer.text.length > REDUCIBLE_CHARS) {
              reducible.push({
                key: `${run.runId}:${part.ref}`,
                index: results.length,
                name: part.name,
                arguments: part.arguments,
                chars: answer.text.length,
                text: answer.text,
                source: JSON.stringify([needs.folderIds, needs.toolGroups]),
              });
            }
            results.push(answer);
          }
          // Reasoning and provider data are kept in storage and never sent.
        }
        if (calls.length === 0) continue;
        const messages: ModelMessage[] = [{ role: 'assistant', parts: calls }];
        if (results.length > 0) messages.push({ role: 'tool', parts: results });
        const cut = results.length === 0 && turn.assistant.parts.some((part) => part.type === 'truncated');
        if (cut) messages.push(textMessage('user', CONTINUE_REPLY_TEXT));
        blocks.push({
          kind: 'turn',
          messages,
          messageId: trigger.id,
          runId: run.runId,
          seq: turn.lastSeq,
          pinned: false,
          folderIds: [...folderIds],
          toolGroups: [...toolGroups],
          projectIds: turnAllowed ? (access.projectIds ?? []) : [],
          ...withinOf(within),
          ...(excluded === undefined ? {} : { excluded }),
          ...(cut ? { fragment: turn.assistant.parts.map(textOf).join('') } : {}),
          ...(reducible.length === 0 ? {} : { reducible }),
        });
      }
      if (all.length > 0) {
        open.set(run.runId, run);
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
    const access =
      input.answers === undefined
        ? { folderIds: [], toolGroups: [] }
        : (input.answers.get(message.runId ?? '') ?? null);
    if (access === null || !accessAllows(access, input.scope)) {
      if (message.text !== '') {
        blocks.push({ ...messageBlock(message, WITHHELD_ANSWER_TEXT), excluded: access === null ? 'unknown' : 'access' });
      }
    } else {
      const rest = answerText(message);
      if (rest !== '') blocks.push(messageBlock(message, rest, false, access));
    }
    // The run answered, whether or not anything of the answer may be sent.
    if (message.runId !== null && message.runId !== undefined) open.delete(message.runId);
  }
  return blocks;
}

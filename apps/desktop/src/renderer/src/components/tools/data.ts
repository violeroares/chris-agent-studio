import { useEffect, useMemo, useRef, useState } from 'react';
import {
  APPROVALS_LIST_METHOD,
  TOOLS_STATUS_METHOD,
  TOOL_CALLS_LIST_METHOD,
  approvalsListResultSchema,
  toolCallDtoSchema,
  toolCallsListResultSchema,
  toolsStatusResultSchema,
  type ApprovalDTO,
  type ModelRef,
  type ToolCallDTO,
  type ToolsStatus,
} from '@cas/protocol';
import { useRemote, type WorkspaceClient } from '../workspace/data';

/** A client that can also subscribe to events (the StudioClient does). */
export interface ToolsClient extends WorkspaceClient {
  onEvent?(event: string, handler: (payload: unknown) => void): () => void;
}

/**
 * Tool calls of a conversation: the stored list plus live snapshots. Every
 * `tool.call` event carries the whole DTO, so a call is replaced, never patched.
 */
export function useToolCalls(client: ToolsClient | null, threadId: string | null): readonly ToolCallDTO[] {
  const params = useMemo(() => (threadId === null ? null : { threadId }), [threadId]);
  const stored = useRemote(client, TOOL_CALLS_LIST_METHOD, params, toolCallsListResultSchema);
  const [live, setLive] = useState<{ threadId: string; calls: Map<string, ToolCallDTO> } | null>(null);
  const { reload } = stored;
  const reloadRef = useRef(reload);
  useEffect(() => {
    reloadRef.current = reload;
  }, [reload]);

  useEffect(() => {
    if (client?.onEvent === undefined || threadId === null) return undefined;
    return client.onEvent('tool.call', (raw) => {
      const parsed = toolCallDtoSchema.safeParse(raw);
      if (!parsed.success || parsed.data.threadId !== threadId) return;
      const call = parsed.data;
      setLive((current) => {
        const calls = new Map(current?.threadId === threadId ? current.calls : []);
        calls.set(call.id, call);
        return { threadId, calls };
      });
    });
  }, [client, threadId]);

  return useMemo(() => {
    const merged = new Map<string, ToolCallDTO>((stored.data?.toolCalls ?? []).map((call) => [call.id, call]));
    if (live !== null && live.threadId === threadId) {
      for (const [id, call] of live.calls) merged.set(id, call);
    }
    return [...merged.values()].sort((a, b) => a.startedAt.localeCompare(b.startedAt) || a.seq - b.seq);
  }, [stored.data, live, threadId]);
}

/** Pending approvals, kept current by the approval events. */
export function useApprovals(client: ToolsClient | null, params: { status?: ApprovalDTO['status']; threadId?: string; limit?: number }) {
  const key = JSON.stringify(params);
  const memo = useMemo(() => JSON.parse(key) as object, [key]);
  const remote = useRemote(client, APPROVALS_LIST_METHOD, client === null ? null : memo, approvalsListResultSchema);
  const { reload } = remote;
  useEffect(() => {
    if (client?.onEvent === undefined) return undefined;
    const offs = ['approval.requested', 'approval.resolved'].map((topic) =>
      client.onEvent!(topic, () => reload()),
    );
    return () => {
      for (const off of offs) off();
    };
  }, [client, reload]);
  return { approvals: remote.data?.approvals, error: remote.error, reload };
}

/** Re-reads when approvals change so the sidebar dot and the chat stay in step. */
export function usePendingApprovals(client: ToolsClient | null): { count: number; threadIds: ReadonlySet<string> } {
  const { approvals } = useApprovals(client, { status: 'pending', limit: 100 });
  return useMemo(() => ({ count: approvals?.length ?? 0, threadIds: new Set((approvals ?? []).map((approval) => approval.threadId)) }), [approvals]);
}

export function usePendingApprovalCount(client: ToolsClient | null): number {
  return usePendingApprovals(client).count;
}

export function useToolsStatus(client: ToolsClient | null, threadId: string | null, modelRef: ModelRef | null, settingsOpen = false): ToolsStatus | undefined {
  const params = useMemo(
    () => (threadId === null ? null : { threadId, ...(modelRef !== null ? { modelRef } : {}) }),
    [threadId, modelRef],
  );
  const { data, reload } = useRemote(client, TOOLS_STATUS_METHOD, params, toolsStatusResultSchema);
  // Settings can change what is offered: read again when they close.
  useEffect(() => {
    if (!settingsOpen) reload();
  }, [reload, settingsOpen]);
  // Folders can be granted while the conversation is open; re-read the real status on
  // run/thread activity so a working agent is never shown as having no folders.
  useEffect(() => {
    const events = (client as (ToolsClient & { onEvent?: (event: string, handler: () => void) => () => void }) | null);
    if (events === null || events.onEvent === undefined) return undefined;
    const offRun = events.onEvent('run.created', () => reload());
    const offDone = events.onEvent('run.completed', () => reload());
    const offThread = events.onEvent('thread.updated', () => reload());
    return () => {
      offRun?.();
      offDone?.();
      offThread?.();
    };
  }, [client, reload]);
  return data;
}

export function useNow(intervalMs = 1_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

export function formatRemaining(expiresAt: string, now: number): string {
  const seconds = Math.max(0, Math.floor((Date.parse(expiresAt) - now) / 1_000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

import type {
  ApprovalDTO,
  ApprovalDecision,
  ApprovalStatus,
  CheckpointDTO,
  GrantedFolder,
  JournalEntryDTO,
  OperationView,
  ToolCallDTO,
  ToolCallStatus,
  ToolEffect,
  ToolErrorCode,
  TrustLevel,
  AgentToolPolicy,
  PermissionLayers,
  TranscriptScope,
} from '@cas/protocol';
/** An operation with effects already started in a conversation, as far as recovery needs it. */
export interface PriorOperation {
  readonly canonicalJson: string | null;
  readonly outcome: 'succeeded' | 'failed' | 'unknown' | null;
  readonly resolution: string | null;
}

/**
 * Ports of the tool host. The persistence repositories satisfy the stores
 * structurally; the Core Host adapts the checkpoint service and the grants.
 */

export interface ToolCallStorePort {
  create(input: {
    readonly runId: string;
    readonly threadId: string;
    readonly providerCallId: string;
    readonly toolName: string;
    readonly toolVersion: string;
    readonly trustLevel: TrustLevel;
    readonly effects: readonly ToolEffect[];
    readonly status: ToolCallStatus;
    readonly inputSummary: string;
    readonly errorCode?: ToolErrorCode | null;
    readonly resultText?: string | null;
    readonly endedAt?: number | null;
    readonly turn?: number;
    readonly callKey?: string;
    readonly textOffset?: number;
  }): ToolCallDTO;
  update(
    id: string,
    update: {
      readonly status?: ToolCallStatus;
      readonly view?: OperationView | null;
      readonly resultText?: string | null;
      readonly resultTruncated?: boolean;
      readonly errorCode?: ToolErrorCode | null;
      readonly approvalId?: string | null;
      /** What let it run or stopped it: the mode, a rule or the user's answer. */
      readonly authorizedBy?: string;
      /** The plan task in progress when the operation started. */
      readonly planId?: string;
      readonly planTask?: string;
      readonly operationDigest?: string | null;
      readonly checkpointId?: string | null;
      readonly endedAt?: number | null;
    },
  ): ToolCallDTO;
  get(id: string): ToolCallDTO | null;
  listByThread(threadId: string): ToolCallDTO[];
}

export interface ApprovalStorePort {
  create(input: {
    readonly runId: string;
    readonly threadId: string;
    readonly projectId: string | null;
    readonly toolCallId: string;
    readonly toolName: string;
    readonly toolVersion: string;
    readonly trustLevel: TrustLevel;
    readonly effects: readonly ToolEffect[];
    readonly view: OperationView;
    readonly operationDigest: string;
    readonly dataLeavesDevice: boolean;
    readonly rule: string | null;
    readonly expiresAt: number;
  }): ApprovalDTO;
  get(id: string): ApprovalDTO | null;
  list(params?: { status?: ApprovalStatus; threadId?: string; limit?: number }): ApprovalDTO[];
  decide(id: string, decision: ApprovalDecision): boolean;
  consume(id: string): boolean;
  expire(id: string): boolean;
  cancel(id: string): boolean;
}

export interface JournalStorePort {
  /** Operations with effects already started in the conversation with this tool. */
  priorOperations(threadId: string, runId: string, toolName: string): PriorOperation[];
  /** An operation that is not idempotent was started in this run, whatever its outcome. */
  hasSideEffects(runId: string): boolean;
  appendIntent(input: {
    readonly runId: string;
    readonly toolCallId: string;
    readonly toolName: string;
    readonly summary: string;
    readonly operationDigest: string;
    readonly idempotent: boolean;
    readonly trustLevel: TrustLevel;
    readonly checkpointId: string | null;
    readonly canonicalJson: string;
  }): string;
  appendOutcome(toolCallId: string, outcome: 'succeeded' | 'failed' | 'unknown'): void;
  list(params?: { threadId?: string; uncertainOnly?: boolean; limit?: number }): JournalEntryDTO[];
  uncertain(): { readonly entry: JournalEntryDTO; readonly canonicalJson: string | null }[];
  resolve(toolCallId: string, resolution: 'marked_done' | 'dismissed' | 'reconciled'): JournalEntryDTO | null;
}

/** Where "always allow" answers go: the allow rules of the project's permission settings. */
export interface RuleStorePort {
  addAllow(projectId: string, rule: string): void;
  removeAllow(projectId: string, rule: string): boolean;
  allowRules(): { readonly projectId: string; readonly rule: string }[];
}

export interface CheckpointCapture {
  readonly id: string;
  readonly fileCount: number;
  readonly bytes: number;
  readonly complete: boolean;
}

/** Captures state before a write; the adapter owns the snapshot directory and its metadata row. */
export interface CheckpointPort {
  capture(input: {
    readonly folder: GrantedFolder;
    readonly mode: { readonly kind: 'files'; readonly files: readonly string[] } | { readonly kind: 'folder' };
    readonly reason: string;
    readonly projectId: string | null;
    readonly threadId: string;
    readonly runId: string;
    readonly signal: AbortSignal;
  }): Promise<CheckpointCapture>;
  recordAfter(checkpointId: string, absolutePath: string, sha256: string | null): Promise<void>;
  get(checkpointId: string): CheckpointDTO | null;
}

/** What a thread may use, read fresh on every call (never cached across operations). */
export interface ToolScope {
  readonly projectId: string | null;
  readonly agentId: string | null;
  readonly folders: readonly GrantedFolder[];
  readonly policy: AgentToolPolicy;
  /** The user's permission settings for this project and agent. */
  readonly permissions?: PermissionLayers;
}

export interface ToolScopePort {
  resolve(threadId: string): ToolScope;
}

/**
 * The transcript scope a scope grants: what content the answers of a call may
 * repeat (E11.1 §4). Planning obtains no data, so content never depends on it.
 */
export function transcriptScope(scope: ToolScope): TranscriptScope {
  return {
    projectId: scope.projectId,
    agentId: scope.agentId,
    folderIds: scope.folders.map((folder) => folder.id),
    toolGroups: Object.entries(scope.policy).flatMap(([group, allowed]) => (allowed && group !== 'planning' ? [group] : [])),
  };
}

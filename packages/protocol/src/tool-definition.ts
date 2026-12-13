import { z } from 'zod';
import type { OperationView, RulePattern, ToolEffect, TrustLevel } from './tools';

/**
 * In-process tool contract (CONTRATOS-TECNICOS §6). A tool is split in two
 * phases so the host can bind approvals to the exact operation:
 *
 *  1. `prepare` validates the arguments, canonicalizes paths and builds the
 *     data the digest is computed over. It has no effects and is called twice:
 *     once to decide, and again right before executing (SEGURIDAD §6).
 *  2. `execute` performs the operation from the prepared form.
 *
 * Neither phase decides permissions: the PolicyEngine does, from the
 * classification the tool reports.
 */

export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

export interface GrantedFolder {
  readonly id: string;
  /** Canonical root path. */
  readonly path: string;
  readonly access: 'read' | 'write';
}

export interface ToolContext {
  readonly runId: string;
  readonly threadId: string;
  readonly projectId: string | null;
  readonly agentId: string | null;
  readonly folders: readonly GrantedFolder[];
  readonly signal: AbortSignal;
}

/** How the PolicyEngine and the checkpoint service see an operation. */
export interface OperationClassification {
  readonly folderId: string | null;
  readonly folderRoot: string | null;
  /** The operation needs the folder to have write access. */
  readonly needsWrite: boolean;
  /** Always asks, never covered by a rule (.env, hardlinks, overwrites of unread files...). */
  readonly sensitive: boolean;
  /** Pattern a `allow_session` / `allow_always` would create; null = allow once only. */
  readonly rule: RulePattern | null;
  /** Files a checkpoint must capture before running (absolute, canonical). */
  readonly checkpoint: { readonly mode: 'none' } | { readonly mode: 'files'; readonly files: readonly string[] } | { readonly mode: 'folder' };
  readonly dataLeavesDevice: boolean;
  /** Commands only: nothing in it reaches outside the working folder or names a sensitive file. */
  readonly confined?: boolean;
  /** Running it again after a known outcome duplicates nothing: a verification, or a write of what is already there. */
  readonly repeatable?: boolean;
  /**
   * Checked against the current state of its target when prepared (an expected content hash), so it
   * cannot apply a second time unnoticed: it is never asked about as a repetition.
   */
  readonly stateBound?: boolean;
  /** What it would add is already there; if it already succeeded once, running it again is a no-op. */
  readonly effectPresent?: boolean;
}

export interface PreparedOperation {
  /** Hashed into the operationDigest: canonical paths, exact command, content hash... */
  readonly canonical: { readonly [key: string]: JsonValue };
  readonly view: OperationView;
  readonly classification: OperationClassification;
  /** Opaque to the host; handed back to `execute`. */
  readonly handle: unknown;
}

export interface ToolOutput {
  readonly text: string;
  readonly isError?: boolean;
  readonly truncated?: boolean;
  /** It was stopped by its time limit, so how far it got is not known. */
  readonly timedOut?: boolean;
  /** Post-state the journal can use to reconcile after a crash (e.g. new sha256). */
  readonly effectHash?: string;
}

export interface ToolDefinition {
  readonly name: string;
  readonly version: string;
  readonly description: string;
  readonly group: 'files' | 'terminal';
  readonly inputSchema: z.ZodType;
  readonly effects: readonly ToolEffect[];
  readonly idempotent: boolean;
  readonly source: 'native';
  readonly trustLevel: TrustLevel;
  prepare(input: unknown, ctx: ToolContext): Promise<PreparedOperation>;
  execute(
    prepared: PreparedOperation,
    ctx: ToolContext & { readonly checkpointId: string | null },
  ): Promise<ToolOutput>;
  /**
   * N1 only: after a crash left an intent without outcome, tells whether the
   * operation took effect by inspecting the real state. `unknown` when it
   * cannot tell.
   */
  reconcile?(
    canonical: { readonly [key: string]: JsonValue },
    folders: readonly GrantedFolder[],
  ): Promise<'succeeded' | 'failed' | 'unknown'>;
}

/** JSON Schema (draft 2020-12) of a tool's arguments, as sent to the model. */
export function toolJsonSchema(schema: z.ZodType): Record<string, unknown> {
  const { $schema: _ignored, ...rest } = z.toJSONSchema(schema) as Record<string, unknown>;
  void _ignored;
  return rest;
}

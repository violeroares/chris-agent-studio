import { z } from 'zod';
import type { OperationView, ToolEffect, TrustLevel } from './tools';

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
  /** Whether the permission settings deny reading a file, by its path relative to the folder. */
  readonly hidden?: (relativePath: string) => boolean;
}

/** How the PolicyEngine and the checkpoint service see an operation. */
export interface OperationClassification {
  readonly folderId: string | null;
  readonly folderRoot: string | null;
  /** What permission rules name it: Read, Edit or Terminal. */
  readonly access: 'read' | 'edit' | 'execute';
  /** The path relative to its folder, or the command line: what rules are matched against. */
  readonly subject: string;
  /** Commands only: each command of the line, or null when the line cannot be followed. */
  readonly parts: readonly string[] | null;
  /** The operation needs the folder to have write access. */
  readonly needsWrite: boolean;
  /** A secret or repository-internal file: asks outside bypass and ignores standing allow rules. */
  readonly protected: boolean;
  /** Removes a drive, a profile or the whole working folder: asks in every mode. */
  readonly critical: boolean;
  /** Commands only: read-only and about its working folder, so it runs without asking. */
  readonly confined: boolean;
  /** Files a checkpoint must capture before running (absolute, canonical). */
  readonly checkpoint: { readonly mode: 'none' } | { readonly mode: 'files'; readonly files: readonly string[] } | { readonly mode: 'folder' };
  readonly dataLeavesDevice: boolean;
  /** What it would add is already there; if it already succeeded once, running it again is a no-op. */
  readonly effectPresent?: boolean;
}

export interface PreparedOperation {
  /** Hashed into the operationDigest: canonical paths, exact command, content hash... */
  readonly canonical: { readonly [key: string]: JsonValue };
  readonly view: OperationView;
  readonly classification: OperationClassification;
  /** The whole change, only when the view had to cut it. Shown to the person, never stored. */
  readonly fullPreview?: string | undefined;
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

import type {
  ToolDefinition as PiToolDefinition,
} from '@earendil-works/pi-coding-agent' with { 'resolution-mode': 'import' };
import type {
  ImageContent,
  TextContent,
} from '@earendil-works/pi-ai' with { 'resolution-mode': 'import' };
import { toWireToolName, type ToolEffect, type TrustLevel } from '@cas/protocol';

/**
 * CAS product tools exposed to Pi as custom tools (ADR-111 §8).
 *
 * Pi's NATIVE tools (`read`, `bash`, `edit`, `write`, `grep`, `find`, `ls`,
 * `powershell`) are built separately by the session factory with Pi's official
 * factories and CAS `Operations` (safe I/O); they are NOT built here. This
 * module adapts only the PRODUCT tools Pi does not provide — `plan.create`,
 * `plan.update`, `plan.get`, `plan.list`, `artifact.save` — under their CAS
 * wire names, so the UI, the permission rules, the operation ledger and the
 * journal keep their exact 0.0.9 semantics. Every operation still goes through
 * the CAS pipeline the Core Host injects as `executor`; nothing here executes
 * anything on its own, and the permissions gate classifies each call too.
 */

/** One CAS tool as the engine needs it to build a Pi custom tool (plain data). */
export interface CasToolDescriptor {
  /** The CAS dotted name (`fs.read_file`), exactly as the UI and rules know it. */
  readonly name: string;
  readonly version: string;
  readonly description: string;
  /** JSON Schema (draft 2020-12) of the arguments, as sent to the model. */
  readonly inputSchema: Record<string, unknown>;
  readonly effects: readonly ToolEffect[];
  readonly trustLevel: TrustLevel;
  readonly group: 'files' | 'terminal';
  readonly idempotent: boolean;
}

/** What one tool execution needs. `toolName` is the CAS dotted name. */
export interface CasToolExecutionRequest {
  readonly toolName: string;
  readonly args: Record<string, unknown>;
  /** Pi's tool-call id, so the Core Host can correlate ledger rows and events. */
  readonly toolCallId: string;
  readonly signal: AbortSignal;
}

/** What one tool execution returns. `text` is what the model sees. */
export interface CasToolExecutionResult {
  readonly text: string;
  readonly isError?: boolean;
  /** The result was capped; the Core Host frames the truncation, not this adapter. */
  readonly truncated?: boolean;
}

/**
 * Runs one CAS product tool. Implemented by the Core Host over the product
 * service (plan-service / artifact store) behind the same authorization gate
 * as every other tool, so the security behaviour of 0.0.9 is preserved. The
 * engine never decides.
 */
export type CasToolExecutor = (request: CasToolExecutionRequest) => Promise<CasToolExecutionResult>;

/** The Pi tool-call id → CAS name mapping is the reversible wire mapping. */
export function casToolWireName(name: string): string {
  return toWireToolName(name);
}

/**
 * Builds one Pi custom tool from a CAS descriptor. The tool carries the wire
 * name the provider accepts (`fs__read_file`); `execute` delegates to the
 * injected executor and frames the CAS result as Pi content. Errors are reported
 * through `isError` (never a throw), so the agent loop keeps running and the
 * model sees the failure as a tool result.
 */
export function buildCustomTool(
  descriptor: CasToolDescriptor,
  executor: CasToolExecutor,
): PiToolDefinition {
  const wireName = casToolWireName(descriptor.name);
  return {
    name: wireName,
    label: descriptor.name,
    description: descriptor.description,
    // The JSON Schema CAS already produces is structurally a Pi/TypeBox schema.
    parameters: descriptor.inputSchema as PiToolDefinition['parameters'],
    // Sequential keeps one tool at a time; CAS operations are side-effecting and
    // the ledger/ordering must stay deterministic (SEGURIDAD §6).
    executionMode: 'sequential',
    async execute(toolCallId, params, signal) {
      const result = await executor({
        toolName: descriptor.name,
        args: (params ?? {}) as Record<string, unknown>,
        toolCallId,
        signal: signal ?? new AbortController().signal,
      });
      const content: TextContent[] = [{ type: 'text', text: result.text }];
      return {
        content,
        details: undefined,
        ...(result.isError === true ? { isError: true } : {}),
      };
    },
  };
}

/** Builds every CAS tool the engine exposes, in the given order. */
export function buildCustomTools(
  descriptors: readonly CasToolDescriptor[],
  executor: CasToolExecutor,
): PiToolDefinition[] {
  return descriptors.map((descriptor) => buildCustomTool(descriptor, executor));
}

/** Re-exported for callers that frame results themselves (image tools). */
export type { ImageContent, TextContent };

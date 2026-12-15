import type {
  ExtensionAPI,
  InlineExtension,
  ToolCallEvent,
  ToolCallEventResult,
} from '@earendil-works/pi-coding-agent' with { 'resolution-mode': 'import' };
import type { ToolErrorCode } from '@cas/protocol';

/**
 * CAS permissions gate for the Pi native tools (ADR-111 §5, decision layer).
 *
 * This is a thin inline extension: it hooks Pi's `tool_call` event — which fires
 * for EVERY tool call, native or custom — and delegates the whole authorization
 * (classification, PolicyEngine, approval wait, checkpoint, journal intent) to
 * an injected `authorize` port that the Core Host implements over CAS's own
 * services. The engine never decides policy on its own; it only blocks the call
 * when the port denies it. The execution-safety layer (folder scope + process
 * supervision) is the Operations bridge, a separate concern.
 *
 * The handler is async: when CAS needs an approval, `authorize` waits for the
 * person's decision (the UI round-trip) before resolving, so the tool call
 * simply pauses until then — exactly the 0.0.9 behaviour.
 */

/** One tool call as the gate sees it, whatever tool issued it. */
export interface WritePermit {
  readonly path: string;
  readonly before: string | null;
  readonly signal: AbortSignal;
  readonly assertCurrent: () => void;
  readonly committed: (hash: string) => void;
}
export interface GateToolCall {
  readonly bindWrite?: (permit: WritePermit) => void;
  readonly toolCallId: string;
  /** The Pi tool name (`read`, `bash`, `fs__read_file`, ...). */
  readonly toolName: string;
  readonly input: Record<string, unknown>;
  /** Set when another tool (e.g. a codemode script) issued this call. */
  readonly parentToolCallId?: string;
}

/** The run context authorization needs; the Core Host supplies it per active run. */
export interface GateRunContext {
  readonly textOffset?: number;
  readonly runId: string;
  readonly threadId: string;
  readonly projectId: string | null;
  readonly signal: AbortSignal;
  /** Delegated calls use only their explicit association. Null means unlinked. */
  readonly delegatedPlanTask?: { readonly planId: string; readonly taskKey: string } | null;
}

export type GateDecision =
  | { readonly kind: 'allow' }
  | { readonly kind: 'deny'; readonly code: ToolErrorCode; readonly reason: string };

/**
 * Runs CAS authorization for one call. May await the person's approval decision.
 * Throws only on infrastructure failure; a denied operation is a `deny` result,
 * never a throw.
 */
export type GateAuthorizer = (call: GateToolCall, context: GateRunContext) => Promise<GateDecision>;

export interface PermissionsGateOptions {
  readonly authorize: GateAuthorizer;
  /** The run context in force; `null` when no run is active (then nothing may run). */
  readonly context: () => GateRunContext | null;
  /** Display name in the startup Extensions list. */
  readonly name?: string;
}

/** Builds the CAS permissions gate as a Pi inline extension. */
export function createPermissionsExtension(options: PermissionsGateOptions): InlineExtension {
  const name = options.name ?? 'cas-permissions';
  const factory = async (pi: ExtensionAPI): Promise<void> => {
    pi.on('tool_call', async (event: ToolCallEvent): Promise<ToolCallEventResult | undefined> => {
      const context = options.context();
      if (context === null) {
        // No run in force: nothing may touch the world. Fail closed.
        return { block: true, reason: 'there is no active run to authorize this tool call' };
      }
      const call: GateToolCall = {
        toolCallId: event.toolCallId,
        toolName: event.toolName,
        input: (event.input ?? {}) as Record<string, unknown>,
        ...(event.parentToolCallId === undefined ? {} : { parentToolCallId: event.parentToolCallId }),
      };
      const decision = await options.authorize(call, context);
      if (decision.kind === 'deny') {
        return { block: true, reason: decision.reason };
      }
      // Allowed: return undefined so Pi proceeds with the call (its Operations
      // still enforce folder scope and process supervision).
      return undefined;
    });
  };
  return { name, factory, hidden: true };
}

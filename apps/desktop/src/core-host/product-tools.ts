import {
  PLAN_TOOL_LIST,
  invalidArguments,
  transcriptScope,
  type PlanService,
  type StudioEventBus,
  type ToolScopePort,
} from '@cas/core';
import { ARTIFACT_TOOL, artifactToolInputSchema, toolJsonSchema, type ArtifactInput } from '@cas/protocol';
import type { CasToolDescriptor, CasToolExecutionResult } from '@cas/pi-engine';

/**
 * The CAS product tools Pi does not provide (ADR-111 §8): the work-plan tools
 * and the artifact saver, registered as Pi custom tools over the services that
 * already exist (`PlanService`, `ArtifactRepository`). Nothing is rebuilt: the
 * descriptors carry the 0.0.9 names, descriptions and schemas, and the runner
 * calls the same product services the UI handlers use.
 *
 * Authorization is NOT here: every call already passed the permissions gate
 * (`PiOperationAuthorizer` decides plan tools by the agent's `planning` policy
 * and `artifact.save` by availability). The runner only executes, records the
 * `plan.updated` events, and frames results the way the model expects.
 */

/** The artifact tool description, verbatim from 0.0.9 (the model-facing text). */
const ARTIFACT_DESCRIPTION =
  'Save a finished result the user asked to keep (a report, a script, a dataset) to their artifacts library. It does not write any file. Saving again with the same title replaces it.';

/** What the runner of one product tool call needs, from the active run. */
export interface ProductToolInput {
  readonly textOffset?: number;
  readonly threadId: string;
  readonly runId: string;
  /** The CAS dotted name (`plan.create`, `artifact.save`). */
  readonly toolName: string;
  readonly args: Record<string, unknown>;
  readonly toolCallId: string;
  readonly signal: AbortSignal;
}

export type ProductToolRunner = (input: ProductToolInput) => Promise<CasToolExecutionResult>;

/** The product tools the model may call, as Pi custom-tool descriptors. */
export function productToolDescriptors(): CasToolDescriptor[] {
  const planTools: CasToolDescriptor[] = PLAN_TOOL_LIST.map((tool) => ({
    name: tool.name,
    version: '1.0.0',
    description: tool.description,
    inputSchema: toolJsonSchema(tool.inputSchema),
    // Product tools touch no folder; the gate classifies them as side effects.
    effects: ['external_side_effect'],
    trustLevel: 'N1',
    group: 'files',
    idempotent: tool.read,
  }));
  const artifact: CasToolDescriptor = {
    name: ARTIFACT_TOOL,
    version: '1.0.0',
    description: ARTIFACT_DESCRIPTION,
    inputSchema: toolJsonSchema(artifactToolInputSchema),
    effects: ['external_side_effect'],
    trustLevel: 'N1',
    group: 'files',
    idempotent: false,
  };
  return [...planTools, artifact];
}

interface ProductToolDeps {
  readonly plans: PlanService;
  /** `null` saves nothing (the conversation is gone); the runner reports it. */
  readonly artifacts: { save(threadId: string, input: ArtifactInput): string | null };
  readonly scopes: ToolScopePort;
  readonly threadExists: (threadId: string) => boolean;
  readonly bus: StudioEventBus;
}

/**
 * Runs one product tool over the product services. Synchronous services are
 * wrapped in a resolved promise; a refusal (bad arguments, gone conversation)
 * is an `isError` result the model can act on, never a throw.
 */
export function createProductToolRunner(deps: ProductToolDeps): ProductToolRunner {
  return async (input): Promise<CasToolExecutionResult> => {
    const { threadId, runId, toolName, args, toolCallId } = input;

    if (toolName === ARTIFACT_TOOL) {
      const parsed = artifactToolInputSchema.safeParse(args);
      if (!parsed.success) {
        return { text: 'Invalid arguments: send title, kind (document, code or data) and content.', isError: true };
      }
      if (!deps.threadExists(threadId)) {
        return { text: 'Nothing was saved: this conversation no longer exists.', isError: true };
      }
      if (deps.artifacts.save(threadId, parsed.data) === null) {
        return { text: 'Nothing was saved: this conversation no longer exists.', isError: true };
      }
      return { text: `Saved "${parsed.data.title}" to the artifacts library.` };
    }

    const tool = PLAN_TOOL_LIST.find((candidate) => candidate.name === toolName);
    if (tool === undefined) {
      return { text: `Unknown product tool "${toolName}".`, isError: true };
    }
    const scope = deps.scopes.resolve(threadId);
    if (!scope.policy.planning) {
      return { text: 'This tool is disabled for the current agent.', isError: true };
    }
    const parsed = tool.inputSchema.safeParse(args);
    if (!parsed.success) {
      return { text: `Invalid arguments: ${invalidArguments(parsed.error, tool.description)}`, isError: true };
    }
    const current = transcriptScope(scope);
    const result = tool.run(deps.plans, {
      threadId,
      runId,
      toolCallId,
      textOffset: input.textOffset ?? null,
      scope: current,
      // What is granted now; the Pi world has no per-request transcript access
      // to merge in (ADR-111 adaptation), so new texts may repeat the scope.
      written: current,
    }, parsed.data);
    for (const plan of result.changed ?? []) {
      deps.bus.emit('plan.updated', { threadId, plan });
    }
    return { text: result.text, ...(result.ok ? {} : { isError: true }) };
  };
}

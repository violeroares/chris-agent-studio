import { AsyncLocalStorage } from 'node:async_hooks';
import type { WritePermit } from './permissions-gate';
import type {
  AgentSession,
  ModelRuntime,
  SessionManager,
  ToolDefinition,
} from '@earendil-works/pi-coding-agent' with { 'resolution-mode': 'import' };
import type { ThinkingLevel } from '@earendil-works/pi-agent-core' with { 'resolution-mode': 'import' };
import { DomainError } from '@cas/protocol';
import { loadPiModules } from './pi-loader';
import {
  buildBashOperations,
  buildEditOperations,
  buildFindOperations,
  buildLsOperations,
  buildReadOperations,
  buildWriteOperations,
  type CasToolIoPorts,
} from './operations-bridge';
import {
  buildSupervisedGrepDefinition,
  type CasSupervisedSpawnPort,
  type GrepFormatHelpers,
} from './grep-bridge';
import { createPermissionsExtension } from './permissions-gate';
import type { PermissionsGateOptions } from './permissions-gate';
import { createContextGateExtension, guardSession } from './context-gate';
import type { ContextGateOptions } from './context-gate';
import { buildCustomTools, type CasToolDescriptor, type CasToolExecutor } from './custom-tools';

/**
 * The CAS session factory (ADR-111 §5/§8): assembles ONE Pi `AgentSession`
 * for one CAS conversation, with every tool safe by construction.
 *
 * Two layers, one session:
 *  - Decision layer: the CAS permissions gate is an inline extension over
 *    Pi's `tool_call` event (injected `authorize` port), so EVERY call — native
 *    or product — is classified, policy-checked and approval-gated by CAS.
 *  - Execution-safety layer: the native tools are built with Pi's OFFICIAL
 *    factories but given CAS `Operations` (folder-scoped fs over PathGuard,
 *    supervised exec over ProcessSupervisor, CAS glob for `find`). `grep`'s
 *    ripgrep spawn — which Pi cannot intercept through `GrepOperations` — is
 *    replaced by a supervised search that keeps the native result format.
 *
 * Pi's unsafe built-in tools are never active: the CAS definitions carry the
 * same names and override them in the tool registry, and the explicit `tools`
 * allow-list activates only CAS-approved tools. CAS product tools Pi lacks
 * (`plan.*`, `artifact.save`) are registered as custom tools.
 */

/** A resolved Pi model, without importing the (non-root-exported) `Model` type. */
type PiModel = NonNullable<ReturnType<ModelRuntime['getModel']>>;

export interface CreateCasSessionOptions {
  /** Working directory for the session; relative tool paths resolve here. */
  readonly cwd: string;
  /** CAS data directory: Pi config (agentDir) and session storage root. */
  readonly transport?: (provider: string, baseUrl: string, assertCurrent: () => void) => typeof fetch;
  readonly agentDir: string;
  /** The CAS-backed model runtime (providers registered from SQLite). */
  readonly modelRuntime: ModelRuntime;
  readonly providerId: string;
  readonly modelId: string;
  /** Reasoning effort mapped from the CAS run setting (MOD-01). */
  readonly thinkingLevel?: ThinkingLevel;
  /** CAS I/O ports for the native tools (folder-scoped fs + supervised exec). */
  readonly io: CasToolIoPorts;
  /** Direct argv launch under ProcessSupervisor, for the supervised grep. */
  readonly spawn: CasSupervisedSpawnPort;
  /** Resolve a vetted ripgrep binary; `null` = unavailable (CAS never downloads). */
  readonly resolveRgPath: () => string | null;
  /** Pi output helpers for the supervised grep (loaded by the engine). */
  readonly grepHelpers: GrepFormatHelpers;
  /** Wall-clock cap for one grep search. */
  readonly grepTimeoutMs?: number;
  /** The permissions gate (authorizer + active run context provider). */
  readonly gate: PermissionsGateOptions;
  /**
   * The conversation-scope gate (E11.1a): withholds history gathered under a
   * scope the current one does not grant. Absent = inert (no withholding).
   */
  readonly contextGate: ContextGateOptions;
  /** CAS product tools Pi lacks (`plan.*`, `artifact.save`). */
  readonly productTools: readonly CasToolDescriptor[];
  /** Runs one CAS product tool through the Core Host pipeline. */
  readonly productToolExecutor: CasToolExecutor;
  /** The per-thread Pi session manager (existing file or a fresh one). */
  readonly sessionManager: SessionManager;
  /** CAS system prompt (instructions/memories); undefined = Pi's default. */
  readonly systemPrompt?: string;
  readonly compactionPercent?: number;
  readonly onCommandExit?: (toolCallId: string, exitCode: number) => void;
  /** Extra system-prompt sections appended to the base. */
  readonly appendSystemPrompt?: readonly string[];
  /**
   * Test seam: Pi's NATIVE auto-retry with fast delays (the old engine's
   * injected `retry.sleep`). Omitted in production, where Pi's defaults apply
   * (retry on, 3 attempts, 2s base, 60s cap — CONTEXTO-Y-MEMORIA §6).
   */
  readonly retry?: { readonly maxRetries?: number; readonly baseDelayMs?: number };
}

/** The CAS tool names in registry order; also the explicit active allow-list. */
function toolNamesOf(definitions: readonly Pick<ToolDefinition, 'name'>[]): string[] {
  return definitions.map((definition) => definition.name);
}

/**
 * Builds and creates one CAS-safe Pi session. Throws a typed `DomainError`
 * when the model is not registered on the runtime (honest failure, never a
 * silent fallback to another model).
 */
export async function createCasSession(options: CreateCasSessionOptions): Promise<AgentSession> {
  const modules = await loadPiModules();
  const { cwd, agentDir, io } = options;

  const model = options.modelRuntime.getModel(options.providerId, options.modelId);
  if (model === undefined) {
    throw new DomainError(
      'VALIDATION',
      `model "${options.providerId}/${options.modelId}" is not registered on the engine`,
      { retryable: false },
    );
  }

  // --- native tools: Pi's official factories, CAS Operations (safe I/O).
  // Pi's shell environment contains the parent process environment. Only CAS builds the child environment.
  const commandCall = new AsyncLocalStorage<string>();
  const bashOperations = buildBashOperations({
    exec: async (command, dir, opts) => {
      options.contextGate.assertCurrent();
      if (dir !== cwd) throw new DomainError('INVALID_REQUEST', 'Command directory changed');
      const { env: ignored, ...safe } = opts;
      void ignored;
      const result = await io.terminal.exec(command, dir, safe);
      const id = commandCall.getStore();
      if (id !== undefined && typeof result.exitCode === 'number') options.onCommandExit?.(id, result.exitCode);
      return result;
    },
  });
  const permits = new Map<string, WritePermit>();
  const executing = new AsyncLocalStorage<WritePermit>();
  const fileOps = {
    ...io.fs,
    writeFile: async (path: string, content: string) => {
      const permit = executing.getStore();
      if (!permit || permit.path !== path)
        throw new DomainError('INVALID_REQUEST', 'Missing write authorization');
      permit.assertCurrent();
      await io.fs.writeFile(path, content, permit);
    },
  };
  const isDirectory = async (absolutePath: string): Promise<boolean> =>
    (await io.fs.stat(absolutePath)).isDirectory();
  const nativeTools = [
    modules.createReadToolDefinition(cwd, { operations: buildReadOperations(io.fs) }),
    modules.createBashToolDefinition(cwd, { operations: bashOperations }),
    modules.createPowerShellToolDefinition(cwd, { operations: bashOperations }),
    modules.createEditToolDefinition(cwd, { operations: buildEditOperations(fileOps) }),
    modules.createWriteToolDefinition(cwd, { operations: buildWriteOperations(fileOps) }),
    modules.createLsToolDefinition(cwd, { operations: buildLsOperations(io.fs) }),
    modules.createFindToolDefinition(cwd, { operations: buildFindOperations(io.fs) }),
    buildSupervisedGrepDefinition(cwd, modules.createGrepToolDefinition, {
      helpers: options.grepHelpers,
      resolveRgPath: options.resolveRgPath,
      supervisor: options.spawn,
      isDirectory,
      ...(options.grepTimeoutMs === undefined ? {} : { timeoutMs: options.grepTimeoutMs }),
    }),
  ];

  // --- CAS product tools Pi lacks, under their wire names.
  const productTools = buildCustomTools(options.productTools, options.productToolExecutor);

  // Pi's native definitions carry narrowly-typed render hooks (for the
  // interactive CLI, which CAS does not use); those hooks are invariant under
  // the base `ToolDefinition` slot, so the assembled list is widened once. The
  // tools are structurally valid Pi tools (name, schema, execute).
  const customTools = [...nativeTools, ...productTools] as unknown as ToolDefinition[];
  const tools = toolNamesOf(customTools);

  // --- the decision layer: CAS permissions gate as an inline extension.
  for (const tool of customTools) {
    const execute = tool.execute;
    if (tool.name === 'bash' || tool.name === 'powershell') {
      tool.execute = (id, params, signal, update, ctx) =>
        commandCall.run(id, () => execute(id, params, signal, update, ctx));
      continue;
    }
    if (!['write', 'edit'].includes(tool.name)) continue;
    tool.execute = (id, params, signal, update, ctx) => {
      const permit = permits.get(id);
      permits.delete(id);
      if (!permit || permit.signal !== options.gate.context()?.signal)
        throw new DomainError('INVALID_REQUEST', 'Unbound write');
      options.contextGate.assertCurrent();
      permit.assertCurrent();
      return executing.run(permit, () => execute(id, params, signal, update, ctx));
    };
  }
  const gate = createPermissionsExtension({
    ...options.gate,
    authorize: (call, context) => {
      options.contextGate.assertCurrent();
      return options.gate.authorize(
        { ...call, bindWrite: (permit) => permits.set(call.toolCallId, permit) },
        context,
      );
    },
  });
  // --- the conversation-scope gate (E11.1a): withholds foreign-scope history.
  const extensions = [
    gate,
    createContextGateExtension(options.sessionManager, options.contextGate, async (messages, signal) => {
      const current = session.model;
      if (!current) throw new DomainError('INVALID_REQUEST', 'No summarization model');
      return modules.generateSummaryWithUsage(
        messages,
        current,
        undefined,
        undefined,
        undefined,
        signal,
        'Preserve goals, decisions, constraints, files and pending tasks. End with one line CAS_STATE followed by a JSON object with string arrays goals, decisions, constraints, facts (durable project facts worth remembering), files, pendingTasks, openQuestions. Use empty arrays for missing information.',
        undefined,
        session.thinkingLevel,
        (target, context, request) => {
          options.contextGate.assertCurrent();
          const send = options.transport?.(target.provider, target.baseUrl, () =>
            options.contextGate.assertCurrent(),
          );
          return options.modelRuntime.streamSimple(target, context, {
            ...request,
            ...(send
              ? {
                  fetch: (input, init) => {
                    options.contextGate.assertCurrent();
                    return send(input, init);
                  },
                }
              : {}),
          });
        },
      );
    }),
  ];
  const resourceLoader = new modules.DefaultResourceLoader({
    cwd,
    agentDir,
    extensionFactories: extensions,
    // CAS owns the resource surface: no external extensions, skills, prompt
    // templates, themes or context files are ever discovered.
    noExtensions: true,
    noSkills: true,
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true,
    systemPrompt: '',
    appendSystemPrompt: [],
    systemPromptOverride: () => options.systemPrompt,
    appendSystemPromptOverride: () => [...(options.appendSystemPrompt ?? [])],
  });
  await resourceLoader.reload();

  // CAS owns the settings surface too (the same ownership the resource
  // loader's no-* flags enforce): an in-memory manager with Pi's defaults, so
  // neither a project folder's `.pi/settings.json` nor stray files in the data
  // dir can ever influence a session. The retry seam only overrides the delay
  // (and budget) the native auto-retry uses; everything else stays default.
  // Keep native thresholds usable even on smaller local context windows.
  const settingsManager = modules.SettingsManager.inMemory({
    compaction: {
      reserveTokens: compactionReserve(model.contextWindow, options.compactionPercent ?? 80),
      keepRecentTokens: Math.min(20000, Math.floor(model.contextWindow / 3)),
    },
    ...(options.retry
      ? {
          retry: {
            enabled: true,
            maxRetries: options.retry.maxRetries ?? 3,
            baseDelayMs: options.retry.baseDelayMs ?? 2000,
            maxAgentDelayMs: options.retry.baseDelayMs ?? 2000,
          },
        }
      : {}),
  });

  settingsManager.setCacheWarmingMode('off');
  const { session } = await modules.createAgentSession({
    cwd,
    agentDir,
    modelRuntime: options.modelRuntime,
    model: model as PiModel,
    ...(options.thinkingLevel === undefined ? {} : { thinkingLevel: options.thinkingLevel }),
    // Explicit allow-list: only CAS-approved tools are active; the CAS
    // definitions (same names) override Pi's unsafe built-ins in the registry.
    tools,
    customTools,
    resourceLoader,
    sessionManager: options.sessionManager,
    settingsManager,
  });
  guardSession(session, options.sessionManager, options.contextGate, options.transport);
  return session;
}

/** Pi triggers at contextWindow - reserveTokens. Keep the UI threshold on that same axis. */
export function compactionReserve(contextWindow: number, percentage: number): number {
  return contextWindow - Math.floor(contextWindow * percentage / 100);
}

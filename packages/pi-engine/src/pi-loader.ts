import type {
  estimateTokens,
  shouldCompact,
  generateSummaryWithUsage,
  createAgentSession,
  ModelRuntime,
  SessionManager,
  SettingsManager,
  DefaultResourceLoader,
  defineTool,
  createReadToolDefinition,
  createEditToolDefinition,
  createWriteToolDefinition,
  createLsToolDefinition,
  createBashToolDefinition,
  createPowerShellToolDefinition,
  createFindToolDefinition,
  createGrepToolDefinition,
  truncateHead,
  truncateLine,
  formatSize,
} from '@earendil-works/pi-coding-agent' with { 'resolution-mode': 'import' };
import type {
  AssistantMessageEventStream,
  createAssistantMessageEventStream,
} from '@earendil-works/pi-ai' with { 'resolution-mode': 'import' };

/**
 * The slice of `@earendil-works/pi-coding-agent` that CAS drives. The package is
 * ESM-only while CAS packages are CommonJS (module Node16), so the runtime module
 * is loaded with a dynamic `import()` (preserved verbatim in the CJS output) and
 * every type is pulled in with a type-only `resolution-mode: import` attribute
 * (erased at compile time). Verified against Node 24 / Electron 45 (Node 24.23).
 */
export interface PiModules {
  readonly estimateTokens: typeof estimateTokens;
  readonly shouldCompact: typeof shouldCompact;
  readonly generateSummaryWithUsage: typeof generateSummaryWithUsage;
  readonly createAgentSession: typeof createAgentSession;
  readonly ModelRuntime: typeof ModelRuntime;
  readonly SessionManager: typeof SessionManager;
  readonly SettingsManager: typeof SettingsManager;
  readonly DefaultResourceLoader: typeof DefaultResourceLoader;
  readonly defineTool: typeof defineTool;
  readonly createReadToolDefinition: typeof createReadToolDefinition;
  readonly createEditToolDefinition: typeof createEditToolDefinition;
  readonly createWriteToolDefinition: typeof createWriteToolDefinition;
  readonly createLsToolDefinition: typeof createLsToolDefinition;
  readonly createBashToolDefinition: typeof createBashToolDefinition;
  readonly createPowerShellToolDefinition: typeof createPowerShellToolDefinition;
  readonly createFindToolDefinition: typeof createFindToolDefinition;
  readonly createGrepToolDefinition: typeof createGrepToolDefinition;
  /** Output-truncation helpers the supervised grep reproduces natively. */
  readonly truncateHead: typeof truncateHead;
  readonly truncateLine: typeof truncateLine;
  readonly formatSize: typeof formatSize;
  readonly DEFAULT_MAX_BYTES: number;
}

let cached: PiModules | undefined;

const REQUIRED = [
  'createAgentSession',
  'ModelRuntime',
  'SessionManager',
  'SettingsManager',
  'DefaultResourceLoader',
  'defineTool',
  'createReadToolDefinition',
  'createEditToolDefinition',
  'createWriteToolDefinition',
  'createLsToolDefinition',
  'createBashToolDefinition',
  'createPowerShellToolDefinition',
  'createFindToolDefinition',
  'createGrepToolDefinition',
  'truncateHead',
  'truncateLine',
  'formatSize',
  'DEFAULT_MAX_BYTES',
] as const;

/**
 * Loads the Pi coding-agent module once. Throws a typed error when the module is
 * missing members, so a broken install fails loudly at startup instead of at the
 * first run.
 */
export async function loadPiModules(): Promise<PiModules> {
  if (cached !== undefined) {
    return cached;
  }
  const mod = (await import('@earendil-works/pi-coding-agent')) as Partial<PiModules>;
  const missing = REQUIRED.filter((name) => mod[name] === undefined);
  if (missing.length > 0) {
    throw new Error(`@earendil-works/pi-coding-agent is incomplete (missing: ${missing.join(', ')})`);
  }
  cached = mod as PiModules;
  return cached;
}

/** Test seam: drop the memoised module so a fake can be injected. */
export function resetPiModules(): void {
  cached = undefined;
  cachedAi = undefined;
}

/** Inject a module object (tests) in place of the real dynamic import. */
export function setPiModules(modules: PiModules): void {
  cached = modules;
}

/**
 * The slice of `@earendil-works/pi-ai` that the Core Host's test seams need:
 * the scripted-model harness builds real event streams so the Pi agent loop
 * consumes them exactly like a provider's. Same CJS->ESM dynamic import as
 * `loadPiModules` (the package is ESM-only).
 */
export interface PiAiModules {
  readonly createAssistantMessageEventStream: typeof createAssistantMessageEventStream;
  readonly AssistantMessageEventStream: typeof AssistantMessageEventStream;
}

let cachedAi: PiAiModules | undefined;

const REQUIRED_AI = ['createAssistantMessageEventStream', 'AssistantMessageEventStream'] as const;

export async function loadPiAi(): Promise<PiAiModules> {
  if (cachedAi !== undefined) {
    return cachedAi;
  }
  const mod = (await import('@earendil-works/pi-ai')) as Partial<PiAiModules>;
  const missing = REQUIRED_AI.filter((name) => mod[name] === undefined);
  if (missing.length > 0) {
    throw new Error(`@earendil-works/pi-ai is incomplete (missing: ${missing.join(', ')})`);
  }
  cachedAi = mod as PiAiModules;
  return cachedAi;
}

/** Test seam: inject a fake pi-ai module object in place of the real import. */
export function setPiAi(modules: PiAiModules): void {
  cachedAi = modules;
}

/** Test seam: drop the memoised pi-ai module. */
export function resetPiAi(): void {
  cachedAi = undefined;
}

/**
 * @cas/pi-engine — the Pi-based agent engine of Chris Agent Studio.
 *
 * Wraps the official Pi libraries (@earendil-works/pi-coding-agent,
 * @earendil-works/pi-agent-core, @earendil-works/pi-ai) as the single agent
 * engine of CAS. Everything CAS-specific arrives through ports injected by
 * the Core Host (event sink, policy, scope resolution, provider resolution);
 * nothing here decides product policy on its own.
 */

export const PI_ENGINE_PACKAGE = '@cas/pi-engine';

// The Pi SDK types the Core Host needs to drive sessions. They are re-exported
// here so the application never depends on the ESM-only Pi packages directly
// (`@cas/pi-engine` is the single Pi boundary). Type-only, so nothing is
// imported at runtime; the resolution-mode attribute lets a CJS module resolve
// the ESM package's declarations.
import type {
  AgentSession,
  ModelRuntime,
  SessionManager,
  ToolDefinition,
} from '@earendil-works/pi-coding-agent' with { 'resolution-mode': 'import' };
import type { ThinkingLevel, AgentMessage } from '@earendil-works/pi-agent-core' with { 'resolution-mode': 'import' };
import type {
  AssistantMessage,
  UserMessage,
  ToolResultMessage,
  TextContent,
  ToolCall,
  ThinkingContent,
} from '@earendil-works/pi-ai' with { 'resolution-mode': 'import' };
export type {
  AgentSession,
  ModelRuntime,
  SessionManager,
  ToolDefinition,
  ThinkingLevel,
  AgentMessage,
  AssistantMessage,
  UserMessage,
  ToolResultMessage,
  TextContent,
  ToolCall,
  ThinkingContent,
};

// Dynamic ESM loader seam for the Pi libraries (CJS -> ESM).
export { loadPiModules, resetPiModules, setPiModules, type PiModules } from './pi-loader';
export { loadPiAi, resetPiAi, setPiAi, type PiAiModules } from './pi-loader';

// Bridge types and provider-kind -> Pi API mapping.
export {
  mapKindToApi,
  type PiApiKind,
  type PiModelCost,
  type PiModelConfigData,
  type PiProviderConfigData,
  type ModelRuntimeLike,
  type PiCredential,
  type PiCredentialInfo,
  type CredentialStoreLike,
  type SecretResolver,
  type CredentialLookup,
  type CredentialStoreOptions,
} from './types';

// SQLite -> Pi ModelRuntime configuration.
export {
  buildModelConfig,
  buildProviderConfig,
  registerCasProviders,
  refreshCasProvider,
  type ProviderWithModels,
  type PiModelInput,
} from './provider-bridge';

// CAS SecretStore -> Pi CredentialStore (Pi never persists secrets).
export { createCredentialStore } from './credential-bridge';

// Pi failures -> CAS DomainError taxonomy.
export { codeFromStatus, codeFromMessage, mapPiError, mapPiStopReason, type PiFailedMessage, type PiErrorHints } from './errors';

// CAS product tools Pi lacks (plan.*, artifact.save) as Pi custom tools.
export {
  casToolWireName,
  buildCustomTool,
  buildCustomTools,
  type CasToolDescriptor,
  type CasToolExecutionRequest,
  type CasToolExecutionResult,
  type CasToolExecutor,
} from './custom-tools';

// CAS Operations (PathGuard-scoped fs, ProcessSupervisor exec, CAS glob) over
// the Pi native tool factories.
export {
  buildBashOperations,
  buildReadOperations,
  buildEditOperations,
  buildWriteOperations,
  buildLsOperations,
  buildFindOperations,
  buildNativeToolOperations,
  type CasTerminalExecPort,
  type CasScopedFsPort,
  type CasToolIoPorts,
} from './operations-bridge';

// Supervised grep: the native tool's execute() under ProcessSupervisor, keeping
// the native result format (ripgrep resolved by CAS, never downloaded).
export {
  buildSupervisedGrepDefinition,
  buildSupervisedGrepExecute,
  type CasSupervisedSpawnPort,
  type GrepFormatHelpers,
  type SupervisedGrepDeps,
} from './grep-bridge';

// The decision layer of the permissions gate (inline extension over `tool_call`).
export {
  createPermissionsExtension,
  type GateAuthorizer,
  type GateDecision,
  type GateRunContext,
  type GateToolCall,
  type PermissionsGateOptions,
} from './permissions-gate';

// The conversation-scope gate (inline extension over `context`): withholds
// history gathered under a scope the current one does not grant (E11.1a/R3.1).
export {
  CAS_SCOPE_MARKER,
  authorizedProjection,
  type CasScopeMarkerData,
  type ContextGateOptions,
  type ContextGatePort,
  type ContextGateRequest,
} from './context-gate';

// AgentSessionEvent -> Studio Protocol event translation.
export { RunEventTranslator, type RunTranslatorContext } from './event-mapper';

// The CAS session factory: one Pi AgentSession per conversation, with every
// tool safe by construction (CAS Operations + permissions gate + supervised grep).
export { compactionReserve, createCasSession, type CreateCasSessionOptions } from './session-factory';

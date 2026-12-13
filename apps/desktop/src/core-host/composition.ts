import { version as desktopVersion } from '../../package.json';
import type { ClockPort, LoggerPort, MetricsSink, UnitOfWorkPort } from '@cas/core';
import { ConversationRuntime, StudioEventBus, type ConversationRuntimeOptions } from '@cas/core';
import {
  type AttachmentRecord,
  APP_INFO_METHOD,
  CHAT_SEND_METHOD,
  CREDENTIAL_TRANSPORT_MESSAGE,
  DomainError,
  ENVELOPE_VERSION,
  MESSAGES_LIST_METHOD,
  MODELS_LIST_METHOD,
  MODELS_REFRESH_METHOD,
  MODELS_SET_TOOL_CALLING_METHOD,
  newEntityId,
  PROVIDERS_DELETE_METHOD,
  PROVIDERS_LIST_METHOD,
  PROVIDERS_REMOVE_CREDENTIAL_METHOD,
  PROVIDERS_SET_CREDENTIAL_METHOD,
  PROVIDERS_TEST_METHOD,
  PROVIDERS_UPSERT_METHOD,
  RUN_CANCEL_METHOD,
  RUN_DISCARD_METHOD,
  RUN_RESUME_METHOD,
  RUN_YIELD_METHOD,
  RUNS_LIST_METHOD,
  THREADS_FORK_METHOD,
  THREADS_ORGANIZE_METHOD,
  threadsForkParamsSchema,
  threadsOrganizeParamsSchema,
  userProfileSchema,
  SETTINGS_GET_METHOD,
  SETTINGS_SET_METHOD,
  THREADS_CREATE_METHOD,
  THREADS_DELETE_METHOD,
  THREADS_GET_METHOD,
  THREADS_LIST_METHOD,
  THREADS_RENAME_METHOD,
  THREADS_SEARCH_METHOD,
  chatSendParamsSchema,
  isSecureEndpoint,
  messagesListParamsSchema,
  modelsListParamsSchema,
  modelsRefreshParamsSchema,
  modelsSetToolCallingParamsSchema,
  parseHttpUrl,
  providersDeleteParamsSchema,
  providersRemoveCredentialParamsSchema,
  providersSetCredentialParamsSchema,
  providersTestParamsSchema,
  providersUpsertParamsSchema,
  runCancelParamsSchema,
  runYieldParamsSchema,
  runDiscardParamsSchema,
  runResumeParamsSchema,
  runsListParamsSchema,
  settingsGetParamsSchema,
  settingsSetParamsSchema,
  threadsCreateParamsSchema,
  threadsDeleteParamsSchema,
  threadsGetParamsSchema,
  threadsListParamsSchema,
  threadsRenameParamsSchema,
  threadsSearchParamsSchema,
  type EventEnvelope,
} from '@cas/protocol';
import {
  CredentialRepository,
  MessageRepository,
  ModelRepository,
  ProviderRepository,
  RunRepository,
  RunStepRepository,
  SecretRepository,
  TranscriptRepository,
  SettingsRepository,
  ThreadRepository,
  withTransaction,
  type SqlDriver,
} from '@cas/persistence';
import type { SecretChannel } from '../shared/secrets';
import type { ProviderFetch } from '@cas/providers';
import { createLocalModels } from './local-models';
import { createProviderRegistry, keepReasoningSettings, toolCallingSupport, type ProviderFactory } from './provider-registry';
import { createGitHandlers } from './git-handlers';
import { createProfileHandlers, type AvatarPicker } from './profile';
import { createToolsService, type PermissionConfirmer, type WriteAccessConfirmer } from './tools-service';
import { createPrivacyService } from './privacy-service';
import { createSecretResolver } from './secrets';
import type { AttachmentFileInput, AttachmentService, AttachmentServiceWithPicker } from './attachments-service';
import { extractAttachment } from './attachment-extraction';
import { Buffer } from 'node:buffer';
import {
  ATTACHMENTS_CONFIRM_METHOD,
  ATTACHMENTS_LIST_BY_MESSAGE_METHOD,
  type AttachmentDTO,
} from '@cas/protocol';
import type { AttachmentPart } from '@cas/core';
import type { FolderPicker } from './folders';
import { createWorkspace , type TrustConfirmer } from './workspace-handlers';

/**
 * Native file picker for attachments (0.0.8, ADR-107): main opens the dialog
 * and answers with content, never with paths. Null = no picker available.
 */
export type FilePicker = () => Promise<readonly AttachmentFileInput[] | null>;

/** Ready attachments of one message ([] when the service is absent or there are none). */
function attachmentDtos(attachments: AttachmentService | null, messageId: string): AttachmentDTO[] {
  if (attachments === null) return [];
  const result = attachments.handlers[ATTACHMENTS_LIST_BY_MESSAGE_METHOD]?.({ messageId }) as
    | { attachments?: AttachmentDTO[] }
    | undefined;
  return result?.attachments ?? [];
}

/**
 * Core Host composition (pure: no electron, no process globals). Builds the
 * repositories over the SQLite driver, the event bus, the conversation
 * runtime and the R1 request handlers; the thin `index.ts` script wires the
 * ports (bridge, secret channel) and the process lifecycle around it.
 *
 * Every handler validates its params with the protocol Zod schema before
 * touching the runtime; failures surface as typed errors (CasError/DomainError)
 * mapped by the script's `toCasErrorPayload`.
 */

export type RequestHandler = (params: unknown) => unknown | Promise<unknown>;

/**
 * Resolves a request method against the handler registry with an own-property
 * check (independent review H04): the registry is a plain object literal, so
 * inherited Object.prototype properties (`constructor`, `toString`,
 * `__proto__`, ...) must never be reachable as handlers. Unknown and inherited
 * methods resolve to `undefined`; the caller rejects them with
 * E_METHOD_NOT_FOUND.
 */
export function resolveHandler(
  handlers: Record<string, RequestHandler>,
  method: string,
): RequestHandler | undefined {
  return Object.hasOwn(handlers, method) ? handlers[method] : undefined;
}

/**
 * True when two provider base URLs share the same transport origin (scheme +
 * host + port). Backs the providers.upsert credential-relink guard
 * (R1-UX.1 audit P1): a destination change must never reuse the stored
 * credential. Unparseable URLs are never considered equal.
 */
export function sameOrigin(a: string, b: string): boolean {
  const urlA = parseHttpUrl(a);
  const urlB = parseHttpUrl(b);
  if (urlA === null || urlB === null) {
    return false;
  }
  return urlA.origin === urlB.origin;
}

/** Upper bound for provider calls driven by IPC handlers (discovery/test). */
export const PROVIDER_CALL_TIMEOUT_MS = 15_000;

export interface CoreHostServicesOptions {
  readonly driver: SqlDriver;
  /** How long cancellation waits for a running tool; tests shorten it. */
  readonly cancelGraceMs?: number;
  /** Transcript characters one run may keep; tests lower it. */
  readonly maxTranscriptChars?: number;
  /** How retries of failed inferences wait; tests replace it. */
  readonly retry?: ConversationRuntimeOptions['retry'];
  /** Private main↔Core Host secret channel (R1-D7). */
  readonly secretChannel: SecretChannel;
  readonly appName?: string;
  readonly appVersion?: string;
  /** A run outside the installed application (DEV-01). */
  readonly development?: boolean;
  readonly logger?: LoggerPort;
  /** Engine measurements, for performance work; numbers only. */
  readonly metrics?: MetricsSink;
  readonly clock?: ClockPort;
  /** Aborting it cancels every in-flight run (app shutdown). */
  readonly shutdownSignal?: AbortSignal;
  readonly cancelRetryMs?: number;
  /** Test seam (R1-D14); production builds OpenAI-compatible adapters. */
  /** Test seam: the HTTP client of the local engine's own API. */
  readonly ollamaFetch?: ProviderFetch | undefined;
  readonly providerFactory?: ProviderFactory;
  /** Native folder dialog (main). Without it no folder can be granted. */
  readonly pickFolder?: FolderPicker;
  /** `main` asking the user to trust a folder; without it nothing is ever trusted. */
  readonly confirmFolderTrust?: TrustConfirmer;
  /** The profile database file; without it there are no copies to manage nor cleanup. */
  readonly dbPath?: string;
  /** Where the avatar lives and how it is chosen; without it the profile has no picture. */
  readonly profile?: { readonly dir: string; readonly pickAvatar: AvatarPicker };
  /**
   * Native file picker for attachments (0.0.8, ADR-107). Without it the
   * stage handler only accepts content that arrives through the bridge.
   */
  readonly pickFiles?: FilePicker;
  /**
   * Attachment staging, content and extraction (0.0.8, ADR-107). Built by
   * the entry point when there is a database; the composition only wires it.
   */
  readonly attachments?: AttachmentServiceWithPicker;
  /**
   * R3 tools. Without it no tool is ever offered to a model (tests that do not
   * need them, and builds where the app data directory is unknown).
   */
  readonly tools?: {
    readonly checkpointsDir: string;
    readonly protectedRoots: readonly string[];
    /** Native confirmation in main before a folder is raised to write access. */
    readonly confirmWriteAccess?: WriteAccessConfirmer;
    readonly confirmPermissions?: PermissionConfirmer;
  };
}

/** Attachment parts kept built; past it the oldest is built again. */
const MAX_BUILT_PARTS = 64;

/** The order they were staged in, the same whoever asks. */
const byStaging = (a: AttachmentRecord, b: AttachmentRecord): number => a.createdAt - b.createdAt || a.id.localeCompare(b.id);

export interface CoreHostServices {
  readonly bus: StudioEventBus;
  readonly runtime: ConversationRuntime;
  readonly handlers: Record<string, RequestHandler>;
  /** Attachment service (0.0.8); null when the app data directory is unknown. */
  readonly attachments: AttachmentService | null;
  /** E8: the runtime-facing attachment parts resolver; null when there is no attachment service. */
  readonly attachmentParts:
    | ((
        threadId: string,
        attachmentIds: readonly string[],
        modelRef: { readonly providerId: string; readonly modelId: string },
      ) => Promise<readonly AttachmentPart[]>)
    | null;
  readonly dispose: () => void;
  /** Orderly close: `closeStorage` is called once what is known has been stored. */
  readonly shutdown: (closeStorage: () => void) => Promise<void>;
  /** Startup recovery of tool calls, approvals and the operation journal. */
  readonly recoverTools: () => Promise<void>;
  /** Startup recovery of attachments: pending copies of a crash are dropped. */
  readonly recoverAttachments: () => Promise<void>;
}

/**
 * Forwards bus events to the bridge as Studio Protocol event envelopes with
 * their per-topic `seq` (R1-D2). Returns the unsubscribe function.
 */
export function forwardBusEvents(
  bus: StudioEventBus,
  post: (envelope: EventEnvelope) => void,
): () => void {
  return bus.onAny((event) => {
    const envelope: EventEnvelope = {
      v: ENVELOPE_VERSION,
      kind: 'event',
      event: event.topic,
      seq: event.seq,
      payload: event.payload,
    };
    post(envelope);
  });
}

export function createCoreHostServices(options: CoreHostServicesOptions): CoreHostServices {
  const { driver } = options;
  const appName = options.appName ?? 'Chris Agent Studio';
  const appVersion = options.appVersion ?? desktopVersion;

  const settingsRepo = new SettingsRepository(driver);
  const threadsRepo = new ThreadRepository(driver);
  const messagesRepo = new MessageRepository(driver);
  const runsRepo = new RunRepository(driver);
  const runStepsRepo = new RunStepRepository(driver);
  const transcripts = new TranscriptRepository(driver);
  const providersRepo = new ProviderRepository(driver);
  const modelsRepo = new ModelRepository(driver);
  const credentialsRepo = new CredentialRepository(driver);
  const secretsRepo = new SecretRepository(driver);

  const bus = new StudioEventBus(
    options.logger !== undefined ? { logger: options.logger } : {},
  );
  const registry = createProviderRegistry({
    providers: providersRepo,
    models: modelsRepo,
    resolveSecret: createSecretResolver(options.secretChannel, credentialsRepo, secretsRepo),
    ...(options.logger !== undefined ? { logger: options.logger } : {}),
    ...(options.providerFactory !== undefined ? { providerFactory: options.providerFactory } : {}),
  });
  const uow: UnitOfWorkPort = {
    transaction: <T>(work: () => T): T => withTransaction(driver, work),
  };
  const workspace = createWorkspace(driver);
  // 0.0.8 attachments: the service (blob store, metadata, extraction) is built
  // by the entry point; the composition only wires what it receives. The file
  // picker arrives here as an option and is injected through the service seam,
  // so the + button never depends on how the entry point constructed it.
  const attachments = options.attachments ?? null;
  if (attachments !== null && options.pickFiles !== undefined) {
    attachments.setFilePicker(options.pickFiles);
  }
  const toolsService =
    options.tools === undefined
      ? null
      : createToolsService({
          driver,
          bus,
          checkpointsDir: options.tools.checkpointsDir,
          protectedRoots: options.tools.protectedRoots,
          ...(options.tools.confirmWriteAccess !== undefined ? { confirmWriteAccess: options.tools.confirmWriteAccess } : {}),
          ...(options.tools.confirmPermissions !== undefined ? { confirmPermissions: options.tools.confirmPermissions } : {}),
          ...(options.logger !== undefined ? { logger: options.logger } : {}),
          ...(options.clock !== undefined ? { clock: options.clock } : {}),
          toolSupport: async (modelRef) => {
            const provider = providersRepo.get(modelRef.providerId);
            if (provider === null) {
              throw new DomainError('VALIDATION', `provider "${modelRef.providerId}" not found`);
            }
            return toolCallingSupport(provider.kind, modelsRepo.get(provider.id, modelRef.modelId));
          },
        });
  // One record, one part. Kept while the app runs: a request is built from them every time, and
  // the same message has to give the same bytes (and a PDF is not worth reading twice).
  const builtParts = new Map<string, AttachmentPart>();
  const partOf = (
    service: AttachmentService,
    record: AttachmentRecord,
    modelRef: { readonly providerId: string; readonly modelId: string },
  ): AttachmentPart => {
    // E5: capabilities confirmed by the catalog or by an explicit override; unknown (nothing
    // declared) is treated as unsupported for sending, with an honest note instead of the image.
    const vision = modelsRepo.get(modelRef.providerId, modelRef.modelId)?.capabilities.includes('vision') === true ? 'supported' : 'unknown';
    const key = `${record.id}|${vision}`;
    const known = builtParts.get(key);
    if (known !== undefined) return known;
    const build = (): AttachmentPart => {
      const bytes = service.contentSync(record.id);
      if (record.kind === 'image') {
        if (vision === 'supported') {
          return {
            kind: 'image',
            mimeType: record.mimeType,
            data: Buffer.from(bytes).toString('base64'),
            attachmentId: record.id,
          };
        } else {
          // Never dropped silently (E5): the model cannot receive the image.
          return {
            kind: 'text',
            attachmentId: record.id,
            name: record.name,
            mimeType: record.mimeType,
            text:
              `[the image "${record.name}" was not sent: the selected model does not declare ` +
              `image support (vision: ${vision}). Choose a vision-capable model to send it.]`,
            reason: 'model_without_vision',
          };
        }
      }
      const extracted = extractAttachment(record, bytes);
      if (extracted.text !== null) {
        return {
          kind: 'text',
          attachmentId: record.id,
          name: record.name,
          mimeType: record.mimeType,
          text: extracted.text,
          ...(extracted.transformed ? { transformed: true } : {}),
        };
      } else {
        return {
          kind: 'text',
          attachmentId: record.id,
          name: record.name,
          mimeType: record.mimeType,
          text: `[no content could be extracted from "${record.name}" (${record.mimeType}): ${extracted.reason ?? 'unsupported_format'}]`,
          ...(extracted.reason === undefined ? {} : { reason: extracted.reason }),
        };
      }
    };
    const part = build();
    builtParts.set(key, part);
    if (builtParts.size > MAX_BUILT_PARTS) builtParts.delete(builtParts.keys().next().value!);
    return part;
  };
  // E8: the seam the runtime uses to resolve staged attachment ids into model
  // parts, exposed for verification tests; the production path is the runtime.
  const attachmentPartsFor =
    attachments === null
      ? undefined
      : async (
          threadId: string,
          attachmentIds: readonly string[],
          modelRef: { readonly providerId: string; readonly modelId: string },
        ): Promise<AttachmentPart[]> =>
          attachmentIds
            .map((id) => {
              const record = attachments.record(id);
              if (record === null || record.threadId !== threadId) {
                throw new DomainError('VALIDATION', `attachment "${id}" does not belong to this conversation`);
              }
              // Staged until the message exists: that is what a send carries.
              if (record.status !== 'pending' && record.status !== 'ready') {
                throw new DomainError('VALIDATION', `attachment "${id}" is not available`);
              }
              return record;
            })
            .sort(byStaging)
            .map((record) => partOf(attachments, record, modelRef));
  const attachmentPartsOfMessage = (messageId: string, modelRef: { readonly providerId: string; readonly modelId: string }): readonly AttachmentPart[] => {
    if (attachments === null) return [];
    return [...attachments.ofMessage(messageId)].sort(byStaging).map((record) => {
      try {
        return partOf(attachments, record, modelRef);
      } catch {
        // Content gone from storage: the request still goes, saying so.
        return {
          kind: 'text',
          attachmentId: record.id,
          name: record.name,
          mimeType: record.mimeType,
          text: `[the content of "${record.name}" is no longer available]`,
        };
      }
    });
  };

  const runtime = new ConversationRuntime({
    compactions: workspace.compactions,
    contextSources: workspace.contextSources,
    thresholdPercent: () => {
      const value = settingsRepo.get('compactionThreshold');
      return typeof value === 'number' ? value : undefined;
    },
    ...(toolsService !== null ? { tools: toolsService.host } : {}),
    ...(options.cancelGraceMs === undefined ? {} : { cancelGraceMs: options.cancelGraceMs }),
    ...(options.maxTranscriptChars === undefined ? {} : { maxTranscriptChars: options.maxTranscriptChars }),
    ...(options.retry === undefined ? {} : { retry: options.retry }),
    ...(options.metrics === undefined ? {} : { metrics: options.metrics }),
    ...(options.cancelRetryMs === undefined ? {} : { cancelRetryMs: options.cancelRetryMs }),
    threads: threadsRepo,
    messages: messagesRepo,
    runs: runsRepo,
    runSteps: runStepsRepo,
    providers: registry,
    uow,
    bus,
    transcripts,
    // 0.0.8: the host resolves staged attachment ids into model parts; images
    // travel only when the model declares vision, documents as extracted text.
    ...(attachmentPartsFor === undefined ? {} : { attachments: { partsFor: attachmentPartsFor, partsOfMessage: attachmentPartsOfMessage } }),
    ...(options.logger !== undefined ? { logger: options.logger } : {}),
    ...(options.clock !== undefined ? { clock: options.clock } : {}),
    ...(options.shutdownSignal !== undefined ? { shutdownSignal: options.shutdownSignal } : {}),
  });

  const localRuntime = createLocalModels({
    bus,
    providers: providersRepo,
    models: modelsRepo,
    inUse: () => runtime.modelsInUse(),
    ...(options.ollamaFetch !== undefined ? { fetchImpl: options.ollamaFetch } : {}),
  });

  async function discoverModels(providerId: string) {
    const provider = providersRepo.get(providerId);
    if (provider === null) {
      throw new DomainError('VALIDATION', `provider "${providerId}" not found`);
    }
    const adapter = await registry.adapter(providerId);
    const assertCurrent = (): void => {
      if (providersRepo.get(providerId)?.updatedAt !== provider.updatedAt) {
        throw new DomainError('INVALID_REQUEST', 'Provider configuration changed during discovery');
      }
    };
    assertCurrent();
    const listed = await adapter.listModels(AbortSignal.timeout(PROVIDER_CALL_TIMEOUT_MS));
    const discovered = await localRuntime.enrich(provider, listed, AbortSignal.timeout(PROVIDER_CALL_TIMEOUT_MS));
    withTransaction(driver, () => {
      assertCurrent();
      for (const info of discovered) {
        modelsRepo.upsert({ providerId, model: info });
      }
      modelsRepo.deleteStale(
        providerId,
        discovered.map((model) => model.id),
      );
    });
    return modelsRepo.list(providerId);
  }

  const handlers: Record<string, RequestHandler> = {
    [APP_INFO_METHOD]: () => ({
      name: appName,
      version: appVersion,
      protocol: ENVELOPE_VERSION,
      ...(options.development === true ? { development: true as const } : {}),
    }),
    [THREADS_ORGANIZE_METHOD]: (params) => {
      const input = threadsOrganizeParamsSchema.parse(params ?? {});
      return { thread: runtime.organizeThread(input.threadId, input) };
    },
    [THREADS_FORK_METHOD]: (params) => {
      const input = threadsForkParamsSchema.parse(params ?? {});
      return { thread: runtime.forkThread(input.threadId, input) };
    },
    [SETTINGS_GET_METHOD]: (params) => {
      const parsed = settingsGetParamsSchema.parse(params ?? {});
      return { key: parsed.key, value: settingsRepo.get(parsed.key) };
    },
    [SETTINGS_SET_METHOD]: (params) => {
      const parsed = settingsSetParamsSchema.parse(params ?? {});
      settingsRepo.set(parsed.key, parsed.value);
      return { ok: true };
    },

    [THREADS_CREATE_METHOD]: (params) => {
      const parsed = threadsCreateParamsSchema.parse(params ?? {});
      const project =
        parsed.projectId === undefined ? null : workspace.requireProject(parsed.projectId);
      workspace.requireAgent(parsed.agentId);
      const agentId = parsed.agentId ?? project?.defaultAgentId ?? undefined;
      const thread = runtime.createThread({
        ...(parsed.autoTitle === undefined ? {} : { autoTitle: parsed.autoTitle }),
        ...(project !== null ? { projectId: project.id } : {}),
        ...(agentId !== undefined ? { agentId } : {}),
        ...(parsed.title !== undefined ? { title: parsed.title } : {}),
        ...(parsed.mode !== undefined ? { mode: parsed.mode } : {}),
      });
      return { thread };
    },
    [THREADS_LIST_METHOD]: (params) => {
      const parsed = threadsListParamsSchema.parse(params ?? {});
      return {
        threads: runtime.listThreads(
          parsed.limit !== undefined ? { limit: parsed.limit } : {},
        ),
      };
    },
    [THREADS_SEARCH_METHOD]: (params) => {
      const parsed = threadsSearchParamsSchema.parse(params ?? {});
      return {
        threads: runtime.searchThreads(
          parsed.limit !== undefined ? { query: parsed.query, limit: parsed.limit } : { query: parsed.query },
        ),
      };
    },
    [THREADS_GET_METHOD]: (params) => {
      const parsed = threadsGetParamsSchema.parse(params ?? {});
      const thread = runtime.getThread(parsed.threadId);
      if (thread === null) {
        throw new DomainError('VALIDATION', `thread "${parsed.threadId}" not found`);
      }
      return { thread };
    },
    [THREADS_RENAME_METHOD]: (params) => {
      const parsed = threadsRenameParamsSchema.parse(params ?? {});
      runtime.renameThread(parsed.threadId, parsed.title);
      return { ok: true };
    },
    [THREADS_DELETE_METHOD]: async (params) => {
      const parsed = threadsDeleteParamsSchema.parse(params ?? {});
      runtime.deleteThread(parsed.threadId, { approvedMemories: parsed.approvedMemories });
      toolsService?.host.rules.forgetThread(parsed.threadId);
      if (parsed.restorePoints === 'delete') await toolsService?.removeThreadCheckpoints(parsed.threadId);
      // 0.0.8: the cascade removed the thread's attachment rows; the cleanup
      // pass removes their blobs when nothing references them anymore.
      await attachments?.cleanup();
      return { ok: true };
    },
    // 0.0.8 attachments: staging, confirmation, removal and reads (ADR-107).
    ...(attachments !== null ? attachments.handlers : {}),
    [MESSAGES_LIST_METHOD]: (params) => {
      const parsed = messagesListParamsSchema.parse(params ?? {});
      const conversation = runtime.readConversation(
        parsed.threadId,
        parsed.limit !== undefined ? { limit: parsed.limit } : {},
      );
      // 0.0.8: attach each message's stored attachments (older conversations have none).
      if (attachments === null) {
        return conversation;
      }
      const byMessage = new Map<string, ReturnType<typeof attachmentDtos>>();
      const attach = (id: string): void => {
        if (!byMessage.has(id)) byMessage.set(id, attachmentDtos(attachments, id));
      };
      for (const message of conversation.messages) attach(message.id);
      for (const cancellation of conversation.cancellations) attach(cancellation.triggerMessageId);
      return {
        ...conversation,
        messages: conversation.messages.map((message) =>
          message.role === 'user'
            ? { ...message, attachments: byMessage.get(message.id) ?? [] }
            : message,
        ),
      };
    },

    [CHAT_SEND_METHOD]: async (params) => {
      const parsed = chatSendParamsSchema.parse(params ?? {});
      // MOD-01: the choice travels with the run, but only within what this
      // provider's model really admits; nothing incompatible is stored.
      const reasoningProvider = providersRepo.get(parsed.modelRef.providerId);
      const reasoning = keepReasoningSettings(
        reasoningProvider?.kind,
        modelsRepo.get(parsed.modelRef.providerId, parsed.modelRef.modelId),
        parsed.reasoningSettings ?? null,
      );
      const result = await runtime.sendChat({
        threadId: parsed.threadId,
        text: parsed.text,
        modelRef: parsed.modelRef,
        ...(parsed.attachmentIds === undefined ? {} : { attachmentIds: parsed.attachmentIds }),
        ...(reasoning === null ? {} : { reasoningSettings: reasoning }),
      });
      // 0.0.8: attachments staged for this thread belong to the new message.
      if (attachments !== null && parsed.attachmentIds !== undefined && parsed.attachmentIds.length > 0) {
        await attachments.handlers[ATTACHMENTS_CONFIRM_METHOD]?.({
          threadId: parsed.threadId,
          messageId: result.userMessageId,
          ids: parsed.attachmentIds,
        });
      }
      return result;
    },
    [RUN_CANCEL_METHOD]: (params) => {
      const parsed = runCancelParamsSchema.parse(params ?? {});
      const run = runtime.cancelRun(parsed.runId);
      return { runId: run.id, status: run.status, ...(runtime.isCancelling(run.id) ? { cancelling: true } : {}) };
    },
    [RUN_YIELD_METHOD]: (params) => {
      const { runId, withdraw } = runYieldParamsSchema.parse(params ?? {});
      return { runId, accepted: runtime.yieldRun(runId, withdraw) };
    },
    [RUN_RESUME_METHOD]: async (params) => {
      const parsed = runResumeParamsSchema.parse(params ?? {});
      // MOD-01: a resumed run keeps its stored reasoning setting; a new choice
      // is kept only within what the provider admits.
      const resumed = runsRepo.get(parsed.runId);
      const reasoningProvider = resumed === null ? null : providersRepo.get(resumed.modelRef.providerId);
      const reasoning = keepReasoningSettings(
        reasoningProvider?.kind,
        resumed === null ? null : modelsRepo.get(resumed.modelRef.providerId, resumed.modelRef.modelId),
        parsed.reasoningSettings ?? null,
      );
      const run = await runtime.resumeRun(parsed.runId, parsed.modelRef, reasoning);
      return { runId: run.id, status: run.status };
    },
    [RUN_DISCARD_METHOD]: (params) => {
      const parsed = runDiscardParamsSchema.parse(params ?? {});
      runtime.discardRun(parsed.runId);
      return { ok: true };
    },
    // Read-only discovery (R1 block 6): the recovery UI finds interrupted
    // runs per thread; the repository enforces the filter bounds.
    [RUNS_LIST_METHOD]: (params) => {
      const parsed = runsListParamsSchema.parse(params ?? {});
      return {
        runs: runtime.annotateRuns(
          runsRepo.list({
            ...(parsed.threadId !== undefined ? { threadId: parsed.threadId } : {}),
            ...(parsed.status !== undefined ? { status: parsed.status } : {}),
            ...(parsed.limit !== undefined ? { limit: parsed.limit } : {}),
          }),
        ),
      };
    },

    [PROVIDERS_LIST_METHOD]: () => ({ providers: providersRepo.list() }),
    [PROVIDERS_UPSERT_METHOD]: (params) => {
      const parsed = providersUpsertParamsSchema.parse(params ?? {});
      const fields = {
        kind: parsed.kind,
        name: parsed.name,
        location: parsed.location,
        baseUrl: parsed.baseUrl,
        ...(parsed.settings !== undefined ? { settings: parsed.settings } : {}),
        ...(parsed.enabled !== undefined ? { enabled: parsed.enabled } : {}),
      };
      if (parsed.id !== undefined) {
        const providerId = parsed.id;
        const provider = withTransaction(driver, () => {
          const existing = providersRepo.get(providerId);
          if (existing === null) {
            throw new DomainError('VALIDATION', 'Provider no longer exists');
          }
          const destinationChanged = parsed.kind !== existing.kind || !sameOrigin(parsed.baseUrl, existing.baseUrl);
          if (destinationChanged && existing.credentialId !== null) {
            const updated = providersRepo.update(providerId, { ...fields, credentialId: null });
            credentialsRepo.delete(existing.credentialId);
            return updated;
          }
          return providersRepo.update(providerId, fields);
        });
        registry.invalidate(providerId);
        return { provider };
      }
      return { provider: providersRepo.create(fields) };
    },
    [PROVIDERS_DELETE_METHOD]: (params) => {
      const parsed = providersDeleteParamsSchema.parse(params ?? {});
      withTransaction(driver, () => {
        const provider = providersRepo.get(parsed.providerId);
        if (provider === null) {
          throw new DomainError('VALIDATION', 'Provider no longer exists');
        }
        const credentialId = provider.credentialId;
        providersRepo.delete(parsed.providerId);
        // The API links one credential per provider (setCredential replaces),
        // so removing the provider also removes its stored key + blob.
        if (credentialId !== null) {
          credentialsRepo.delete(credentialId);
        }
      });
      registry.invalidate(parsed.providerId);
      return { ok: true };
    },
    [PROVIDERS_SET_CREDENTIAL_METHOD]: async (params) => {
      const parsed = providersSetCredentialParamsSchema.parse(params ?? {});
      const provider = providersRepo.get(parsed.providerId);
      if (provider === null) {
        throw new DomainError('VALIDATION', `provider "${parsed.providerId}" not found`);
      }
      // R1-UX.1 audit P1: a credential may only be stored for an endpoint
      // that is allowed to carry it — HTTPS anywhere, plaintext HTTP on
      // loopback only (local engines such as Basalt). The guard runs before
      // encryption: no key is ever persisted for a disallowed destination.
      if (!isSecureEndpoint(provider.baseUrl)) {
        throw new DomainError('PERMISSION_DENIED', CREDENTIAL_TRANSPORT_MESSAGE, {
          retryable: false,
        });
      }
      // Encrypt in main first; the plaintext never enters SQLite or logs.
      const ciphertext = await options.secretChannel.encrypt(parsed.apiKey);
      const hint = parsed.apiKey.length > 4 ? parsed.apiKey.slice(-4) : '••••';
      const record = withTransaction(driver, () => {
        const current = providersRepo.get(provider.id);
        if (current === null || current.updatedAt !== provider.updatedAt) {
          throw new DomainError('INVALID_REQUEST', 'Provider changed while linking the credential');
        }
        if (current.credentialId !== null) {
          credentialsRepo.delete(current.credentialId);
        }
        const secretRef = newEntityId('sec');
        const created = credentialsRepo.create({
          kind: 'api_key',
          providerKind: provider.kind,
          ...(parsed.label !== undefined ? { label: parsed.label } : {}),
          hint,
          secretRef,
        });
        secretsRepo.put(secretRef, ciphertext);
        providersRepo.update(provider.id, { credentialId: created.id });
        return created;
      });
      registry.invalidate(provider.id);
      return { credentialId: record.id, hint: record.hint };
    },
    [PROVIDERS_REMOVE_CREDENTIAL_METHOD]: (params) => {
      const parsed = providersRemoveCredentialParamsSchema.parse(params ?? {});
      withTransaction(driver, () => {
        const provider = providersRepo.get(parsed.providerId);
        if (provider === null) {
          throw new DomainError('VALIDATION', 'Provider no longer exists');
        }
        if (provider.credentialId === null) {
          throw new DomainError('INVALID_REQUEST', 'Provider has no credential');
        }
        credentialsRepo.delete(provider.credentialId);
        providersRepo.update(provider.id, { credentialId: null });
      });
      registry.invalidate(parsed.providerId);
      return { ok: true };
    },
    [PROVIDERS_TEST_METHOD]: async (params) => {
      const parsed = providersTestParamsSchema.parse(params ?? {});
      const signal = AbortSignal.timeout(PROVIDER_CALL_TIMEOUT_MS);
      try {
        return await registry.healthCheck(parsed.providerId, signal);
      } catch (error) {
        if (error instanceof DomainError && error.code === 'CANCELLED' && signal.aborted) {
          return { ok: false, detail: 'connection test timed out' };
        }
        throw error;
      }
    },

    [MODELS_LIST_METHOD]: async (params) => {
      const parsed = modelsListParamsSchema.parse(params ?? {});
      if (parsed.refresh === true) {
        if (parsed.providerId === undefined) {
          throw new DomainError('INVALID_REQUEST', 'models.list with refresh requires providerId');
        }
        return { models: await discoverModels(parsed.providerId) };
      }
      return { models: modelsRepo.list(parsed.providerId) };
    },
    [MODELS_REFRESH_METHOD]: async (params) => {
      const parsed = modelsRefreshParamsSchema.parse(params ?? {});
      return { models: await discoverModels(parsed.providerId) };
    },

    ...localRuntime.handlers,
    [MODELS_SET_TOOL_CALLING_METHOD]: (params) => {
      const parsed = modelsSetToolCallingParamsSchema.parse(params ?? {});
      modelsRepo.setToolCalling(parsed.providerId, parsed.modelId, parsed.enabled);
      return { models: modelsRepo.list(parsed.providerId) };
    },

    ...(toolsService !== null ? toolsService.handlers() : {}),
    ...(toolsService === null || options.dbPath === undefined || options.tools === undefined
      ? {}
      : createPrivacyService({
          driver,
          dbPath: options.dbPath,
          checkpointsDir: options.tools.checkpointsDir,
          removeCheckpoint: toolsService.removeCheckpoint,
          signal: options.shutdownSignal,
        }).handlers),
    ...workspace.handlers({
      runtime,
      bus,
      pickFolder: options.pickFolder ?? (async () => null),
      confirmTrust: options.confirmFolderTrust ?? (async () => false),
    }),
  };
  const git = createGitHandlers({
    requireProject: (projectId) => workspace.requireProject(projectId),
    busy: (projectId) =>
      threadsRepo.list().some((thread) => thread.projectId === projectId && runsRepo.findActiveByThread(thread.id) !== null),
    pickFolder: options.pickFolder ?? (async () => null),
  });
  Object.assign(handlers, git.handlers);
  Object.assign(
    handlers,
    createProfileHandlers({
      dir: options.profile?.dir ?? '',
      read: () => settingsRepo.get('userProfile'),
      write: (value) => settingsRepo.set('userProfile', userProfileSchema.parse(value)),
      pickAvatar: options.profile?.pickAvatar ?? (async () => null),
    }),
  );

  return {
    bus,
    runtime,
    handlers,
    attachments,
    // E8: verification seam — the runtime-facing attachment parts resolver.
    attachmentParts: attachmentPartsFor ?? null,
    dispose: () => {
      localRuntime.dispose();
      runtime.dispose();
      void git.dispose().catch(() => undefined);
      if (toolsService !== null) {
        void toolsService.dispose().catch(() => undefined);
      }
      bus.clear();
    },
    shutdown: async (closeStorage) => {
      bus.clear();
      runtime.shutdown(closeStorage);
      await git.dispose().catch(() => undefined);
      await toolsService?.dispose().catch(() => undefined);
    },
    recoverTools: async () => {
      if (toolsService !== null) {
        const outcome = await toolsService.recover();
        options.logger?.log('debug', 'tool recovery finished', { ...outcome });
      }
    },
    /**
     * 0.0.8: pending attachments of a thread mean the person staged them but
     * never sent them (crash or cancelled send). The rows go; the cleanup pass
     * removes their blobs when nothing references them anymore.
     */
    recoverAttachments: async () => {
      if (attachments === null) return;
      for (const thread of threadsRepo.list()) {
        await attachments.discardPending(thread.id);
      }
      await attachments.cleanup();
    },
  };
}
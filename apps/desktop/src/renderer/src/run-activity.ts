import type { RunActivity, ToolCallDTO } from '@cas/protocol';

/** The one line that says what a live run is doing. */
export interface RunStatusLine {
  readonly key: string;
  readonly values?: Readonly<Record<string, string | number>>;
  /** Translation key of the cause of a retry. */
  readonly causeKey?: string;
  /** Epoch ms of the next attempt, counted down while it is waited for. */
  readonly until?: number;
}

const RETRY_CAUSES: Readonly<Record<string, string>> = {
  CONNECTIVITY: 'retryCause_connectivity',
  TIMEOUT: 'retryCause_timeout',
  RATE_LIMITED: 'retryCause_rate_limited',
  PROVIDER_UNAVAILABLE: 'retryCause_unavailable',
};

const RUNNING_TOOL: Readonly<Record<string, string>> = {
  'terminal.run': 'runStatusCommand',
  'fs.read_file': 'runStatusReading',
  'fs.list': 'runStatusReading',
  'fs.search': 'runStatusSearching',
  'fs.write_file': 'runStatusWriting',
  'fs.edit': 'runStatusWriting',
};

/**
 * Only what the host reported: the events of the run and of its tools. The order is what the user
 * can act on first.
 */
export function runStatusLine(input: {
  readonly cancelling: boolean;
  readonly calls: readonly (Pick<ToolCallDTO, 'status'> & { readonly toolName?: string })[];
  readonly compacting: boolean;
  /** A local engine is being asked and has not loaded the model yet. */
  readonly loadingModel?: boolean;
  readonly activity: RunActivity | null;
  /** The last thing streamed was reasoning. */
  readonly reasoning: boolean;
}): RunStatusLine {
  if (input.cancelling) return { key: 'runStatusCancelling' };
  if (input.calls.some((call) => call.status === 'pending_approval')) return { key: 'runStatusApproval' };
  const running = input.calls.find((call) => call.status === 'running');
  if (running !== undefined) return { key: RUNNING_TOOL[running.toolName ?? ''] ?? 'runStatusTools' };
  if (input.compacting) return { key: 'runStatusCompacting' };
  const activity = input.activity;
  if (activity?.kind === 'retry_wait') {
    return {
      key: activity.providerAsked ? 'runStatusProviderAsked' : 'runStatusRetry',
      values: { attempt: activity.attempt, max: activity.maxRetries },
      causeKey: RETRY_CAUSES[activity.code] ?? 'retryCause_other',
      until: Date.parse(activity.retryAt),
    };
  }
  if (input.loadingModel === true) return { key: 'runStatusLoadingModel' };
  if (input.reasoning) return { key: 'runStatusReasoning' };
  if (activity?.kind === 'continuing') return { key: 'runStatusContinuing' };
  if (activity?.kind === 'generating') return { key: 'runStatusGenerating' };
  return { key: 'runStatusRunning' };
}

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

/**
 * Only what the host reported: the events of the run and of its tools. The order is what the user
 * can act on first.
 */
export function runStatusLine(input: {
  readonly cancelling: boolean;
  readonly calls: readonly Pick<ToolCallDTO, 'status'>[];
  readonly compacting: boolean;
  readonly activity: RunActivity | null;
  /** The last thing streamed was reasoning. */
  readonly reasoning: boolean;
}): RunStatusLine {
  if (input.cancelling) return { key: 'runStatusCancelling' };
  if (input.calls.some((call) => call.status === 'pending_approval')) return { key: 'runStatusApproval' };
  if (input.calls.some((call) => call.status === 'running')) return { key: 'runStatusTools' };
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
  if (input.reasoning) return { key: 'runStatusReasoning' };
  if (activity?.kind === 'continuing') return { key: 'runStatusContinuing' };
  if (activity?.kind === 'generating') return { key: 'runStatusGenerating' };
  return { key: 'runStatusRunning' };
}

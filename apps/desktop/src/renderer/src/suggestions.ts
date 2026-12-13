import type { PlanDTO, ToolCallDTO } from '@cas/protocol';
import { openTasks } from './components/plan/status';
import { fileChanges } from './components/tools/changes';

/** One thing that would sensibly come next. The text and the message it sends come from i18n. */
export interface Suggestion {
  readonly id: 'retry' | 'continue' | 'review' | 'test';
  readonly key: string;
  readonly values?: Readonly<Record<string, string>>;
}

const CODE = /\.(?:[cm]?[jt]sx?|py|cs|go|rs|java|kt|rb|php|c|cc|cpp|h|swift|vue|svelte)$/i;
const MAX = 3;

/**
 * Follow-ups read off what the last answer really did: no extra request to any model, and nothing
 * when there is nothing to say. An answer that ends asking something gets none: that is a decision
 * for the user to write, not a shortcut.
 */
export function suggestionsFor(input: {
  readonly answer: string;
  readonly calls: readonly ToolCallDTO[];
  readonly plan: PlanDTO | undefined;
}): Suggestion[] {
  if (/[?？]["'»”)*_\s]*$/.test(input.answer)) return [];
  const found: Suggestion[] = [];
  // The last thing tried is what counts: a failure that was then put right needs no retry.
  if (input.calls.at(-1)?.status === 'failed') found.push({ id: 'retry', key: 'nextRetry' });
  const plan = input.plan;
  if (plan !== undefined && plan.state === 'active' && openTasks(plan) > 0) {
    const next = plan.tasks.find((task) => task.status === 'in_progress') ?? plan.tasks.find((task) => task.status === 'pending');
    if (next !== undefined) found.push({ id: 'continue', key: 'nextContinue', values: { task: next.title } });
  }
  const changes = fileChanges(input.calls);
  if (changes.length > 0) {
    found.push({ id: 'review', key: 'nextReview' });
    const ran = input.calls.some((call) => call.toolName === 'terminal.run' && call.status === 'succeeded');
    if (!ran && changes.some((change) => CODE.test(change.path))) found.push({ id: 'test', key: 'nextTest' });
  }
  return found.slice(0, MAX);
}

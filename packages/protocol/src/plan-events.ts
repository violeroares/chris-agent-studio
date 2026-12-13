import type { PlanState, TaskStatus } from './plan';
import type { TranscriptScope } from './transcript';

/**
 * How plans are stored (E11.1): a header and the events that made it. Never crosses to the window
 * or to a model as it is.
 */
export type PlanChange =
  | { readonly kind: 'created'; readonly title: string }
  | { readonly kind: 'task_added'; readonly task: string; readonly parent: string | null; readonly title: string; readonly before: string | null }
  | { readonly kind: 'status'; readonly task: string; readonly from: TaskStatus; readonly to: TaskStatus; readonly reason?: string }
  | { readonly kind: 'renamed'; readonly task: string; readonly title: string }
  | { readonly kind: 'reason'; readonly task: string; readonly reason: string }
  | { readonly kind: 'moved'; readonly task: string; readonly before: string }
  | { readonly kind: 'deps'; readonly task: string; readonly after: readonly string[]; readonly reason?: string }
  | { readonly kind: 'evidence'; readonly task: string; readonly text: string }
  | { readonly kind: 'removed'; readonly task: string }
  | { readonly kind: 'state'; readonly state: PlanState };

export interface PlanEvent {
  readonly seq: number;
  readonly change: PlanChange;
  /** Scope of the texts in the change. */
  readonly origin: TranscriptScope | null;
  readonly runId: string | null;
  readonly toolCallId: string | null;
  readonly at: number;
}


export interface PlanHeader {
  readonly id: string;
  readonly threadId: string;
  readonly number: number;
  readonly anchorRunId: string | null;
  readonly anchorOffset: number | null;
  readonly lastRunId: string | null;
  /** The plan this one was copied from when the conversation was forked. */
  readonly originPlanId: string | null;
  /** One more for each operation that changed something. */
  readonly version: number;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly state: PlanState;
}

export interface StoredPlan extends PlanHeader {
  readonly events: readonly PlanEvent[];
}

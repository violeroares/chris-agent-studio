/**
 * What the database holds, column by column, and what deleting a conversation does to it
 * (E11.1a). Every text column of the schema is listed; a test fails when a new one is not.
 */
export type ContentFate =
  /** The rows of a deleted conversation are removed. */
  | 'delete-rows'
  /** The rows stay for statistics and isolation; the `purged` columns are emptied. */
  | 'empty-columns'
  /** Handled by the user's choice or kept as an independent item; see the entry. */
  | 'by-choice'
  /** Holds nothing of a conversation. */
  | 'unrelated';

export interface InventoryEntry {
  readonly fate: ContentFate;
  /** Columns that can hold conversation content. */
  readonly purged: readonly string[];
  /** Columns left as they are: identifiers, states, dates, access records and configuration. */
  readonly kept: readonly string[];
}

const words = (text: string): string[] => text.split(' ').filter((word) => word !== '');
const entry = (fate: ContentFate, purged: string, kept: string): InventoryEntry => ({
  fate,
  purged: words(purged),
  kept: words(kept),
});

export const CONVERSATION_INVENTORY: Readonly<Record<string, InventoryEntry>> = {
  threads: entry('empty-columns', 'title objective', 'id project_id parent_thread_id role mode agent_id status created_by active_leaf_message_id'),
  messages: entry('empty-columns', 'content_json', 'id thread_id parent_message_id role model_ref_json run_id token_count_kind status'),
  runs: entry('empty-columns', 'error_json attempts_json', 'id thread_id trigger_message_id agent_id model_ref_json placement_json status usage_json context_plan_json project_id stop_reason access_json reasoning_settings_json'),
  run_steps: entry('empty-columns', 'payload_json', 'id run_id kind status'),
  tool_calls: entry(
    'empty-columns',
    'input_summary view_json result_text provider_call_id',
    'id run_id thread_id tool_name tool_version trust_level effects_json status error_code approval_id operation_digest checkpoint_id call_key access_json plan_id plan_task authorized_by'),
  approvals: entry(
    'empty-columns',
    'view_json rule_pattern_json',
    'id run_id thread_id project_id tool_call_id tool_name tool_version trust_level effects_json operation_digest status decision',
  ),
  operation_journal: entry('empty-columns', 'summary canonical_json', 'id run_id tool_call_id tool_name operation_digest phase trust_level checkpoint_id outcome resolution'),
  run_entries: entry('delete-rows', 'content_json', 'id run_id thread_id kind tool_call_id'),
  compactions: entry('delete-rows', 'summary_json', 'id thread_id covers_from_message_id covers_to_message_id model_ref_json superseded_by covers_run_id scope_json'),
  thread_plans: entry('delete-rows', 'tasks', 'thread_id updated_at origins_json'),
  plans: entry('delete-rows', '', 'id thread_id state anchor_run_id last_run_id origin_plan_id'),
  plan_events: entry('delete-rows', 'change_json', 'plan_id thread_id run_id tool_call_id origin_json'),
  delegations: entry('delete-rows', 'activity_json', 'id parent_thread_id parent_run_id parent_call_id status usage_json'),
  // Cascade with the thread; the Core Host removes their blobs afterwards (ADR-107).
  attachments: entry('delete-rows', 'name sha256', 'id thread_id message_id mime_type kind status'),
  // Saved on purpose: kept as an independent item, without its link to the conversation.
  artifacts: entry('by-choice', '', 'id thread_id project_id title kind content created_at updated_at'),
  // The user chooses; the files are copies of theirs.
  checkpoints: entry('by-choice', '', 'id project_id thread_id run_id folder_path reason'),
  // Suggestions from the conversation go; approved ones are the user's choice.
  memories: entry('by-choice', 'title content', 'id scope scope_id source status source_thread_id access_json'),
  // Normalized text of rejected suggestions: removed with the conversation they came from. Older rows
  // have no record of it (H-11).
  profile_keys: entry('unrelated', '', 'name value'),
  pending_file_deletions: entry('unrelated', '', 'checkpoint_id'),
  memory_rejections: entry('by-choice', '', 'scope scope_id content_key source_thread_id'),
  summarizer_usage: entry('unrelated', '', 'thread_id'),
  agents: entry('unrelated', '', 'id kind name role instructions model_preference_json tool_policy_json'),
  credentials: entry('unrelated', '', 'id kind provider_kind label hint secret_ref'),
  models: entry('unrelated', '', 'provider_id model_id info_json source user_overrides_json'),
  permission_settings: entry('unrelated', '', 'scope target_id layer_json'),
  project_docs: entry('unrelated', '', 'id project_id title content'),
  project_files: entry('unrelated', '', 'id project_id name mime_type kind sha256'),
  project_pins: entry('unrelated', '', 'id project_id resource_key kind folder_id rel_path doc_id file_id'),
  project_folders: entry('unrelated', '', 'id project_id path path_key kind access'),
  projects: entry('unrelated', '', 'id name description instructions default_agent_id default_model_json'),
  providers: entry('unrelated', '', 'id kind name location base_url credential_id settings_json'),
  schema_migrations: entry('unrelated', '', 'id applied_at'),
  secrets: entry('unrelated', '', 'ref ciphertext'),
  settings: entry('unrelated', '', 'key value updated_at'),
};

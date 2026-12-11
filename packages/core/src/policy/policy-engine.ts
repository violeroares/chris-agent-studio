import type { GrantedFolder, OperationClassification, RulePattern, ToolErrorCode } from '@cas/protocol';

/**
 * PolicyEngine (SEGURIDAD §3, §6): the only place where "may this operation
 * run?" is decided. It is a pure function of three inputs the host controls:
 * the operation's classification (built by the tool, never by the model), the
 * folders the project currently grants (read fresh, never cached) and the
 * permission rules the user created. Nothing the model, a memory, a summary or
 * a file says is an input here, so none of it can grant a permission.
 *
 * Default: ask. Allow only when a rule the user created covers the exact
 * pattern. Deny when the grant itself does not allow the operation.
 */

export type PolicyDecision =
  | { readonly kind: 'allow'; readonly via: 'session_rule' | 'persistent_rule' }
  | { readonly kind: 'ask' }
  | { readonly kind: 'deny'; readonly code: ToolErrorCode; readonly reason: string };

export interface RuleLookup {
  /** Which kind of rule covers this exact pattern, if any. */
  covers(pattern: RulePattern): 'session' | 'always' | null;
}

export interface PolicyInput {
  readonly classification: OperationClassification;
  readonly folders: readonly GrantedFolder[];
  readonly rules: RuleLookup;
}

export function evaluatePolicy(input: PolicyInput): PolicyDecision {
  const { classification } = input;
  if (classification.folderId === null || classification.folderRoot === null) {
    return { kind: 'deny', code: 'ACCESS_NOT_GRANTED', reason: 'the operation is not inside a folder granted to this project' };
  }
  const folder = input.folders.find((candidate) => candidate.id === classification.folderId);
  // The grant is re-read on every evaluation: a folder detached or re-pointed
  // after the operation was prepared must not keep authorizing it.
  if (folder === undefined || folder.path !== classification.folderRoot) {
    return { kind: 'deny', code: 'ACCESS_NOT_GRANTED', reason: 'the folder is not granted to this project' };
  }
  if (classification.needsWrite && folder.access !== 'write') {
    return { kind: 'deny', code: 'ACCESS_NOT_GRANTED', reason: 'the folder is granted read-only' };
  }
  if (classification.sensitive || classification.rule === null) {
    return { kind: 'ask' };
  }
  // A command that writes never runs from a reusable rule, whatever the store holds (ADR-055),
  // and a command rule must name the exact interpreter and timeout it was created for.
  if (classification.rule.kind === 'command' && (classification.needsWrite || classification.rule.shell === null || classification.rule.timeoutSeconds === null)) {
    return { kind: 'ask' };
  }
  const covered = input.rules.covers(classification.rule);
  if (covered === null) {
    return { kind: 'ask' };
  }
  return { kind: 'allow', via: covered === 'session' ? 'session_rule' : 'persistent_rule' };
}

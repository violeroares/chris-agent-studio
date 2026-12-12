import type {
  PermissionCapability,
  GrantedFolder,
  OperationClassification,
  PermissionLayers,
  RulePattern,
  ToolErrorCode,
} from '@cas/protocol';
import { effectivePermissions } from './permissions';

/**
 * PolicyEngine (SEGURIDAD §3, §6): the only place where "may this operation
 * run?" is decided. It is a pure function of three inputs the host controls:
 * the operation's classification (built by the tool, never by the model), the
 * folders the project currently grants (read fresh, never cached) and the
 * permission rules and settings the user created. Nothing the model, a memory, a summary or
 * a file says is an input here, so none of it can grant a permission.
 *
 * Default: ask. Allow when a rule the user created covers the exact pattern,
 * or the permission mode and matrix allow that kind of operation. Deny when
 * the grant or the matrix does not allow it. What is sensitive or destructive
 * always asks.
 */

export type PolicyDecision =
  | { readonly kind: 'allow'; readonly via: 'session_rule' | 'persistent_rule' | 'mode' }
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
  /** Which tool group the operation belongs to; needed to tell its capability. */
  readonly group?: 'files' | 'terminal';
  /** The user's permission settings; none = every operation asks. */
  readonly layers?: PermissionLayers;
}

function capabilityOf(group: 'files' | 'terminal', needsWrite: boolean): PermissionCapability {
  if (group === 'terminal') return needsWrite ? 'command' : 'command_read';
  return needsWrite ? 'write' : 'read';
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
  const group = input.group ?? 'files';
  const capability = capabilityOf(group, classification.needsWrite);
  const effective = effectivePermissions(input.layers ?? {});
  const value = effective[capability];
  if (value === 'deny') {
    return { kind: 'deny', code: 'POLICY_DENIED', reason: 'the permission settings do not allow this kind of operation' };
  }
  if (classification.sensitive) {
    return { kind: 'ask' };
  }
  // A command is not confined to its folder: outside full access, only one that provably stays
  // inside it runs on its own.
  if (value === 'allow' && (capability !== 'command_read' || effective.mode === 'full' || classification.confined === true)) {
    return { kind: 'allow', via: 'mode' };
  }
  if (classification.rule === null) {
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

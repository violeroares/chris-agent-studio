import type { GrantedFolder, OperationClassification, PermissionLayers, ToolErrorCode } from '@cas/protocol';
import { effectivePermissions } from './permissions';
import { allowing, restricting, ruleFor } from './rules';

/**
 * PolicyEngine (SEGURIDAD §3, §6, ADR-108): the only place where "may this operation run?" is
 * decided. A pure function of the operation's classification (built by the tool, never by the
 * model), the folders the project grants now, and the permission settings of the user. Nothing
 * else — no history, no repetition, no list of dangerous words — takes part.
 *
 * Order: grant → deny rule → critical removal → ask rule → bypass → allow rule → mode.
 */

export type PolicyDecision =
  | { readonly kind: 'allow'; readonly via: string }
  /** `rule` is what "do not ask again" would create; null when only this once can be allowed. */
  | { readonly kind: 'ask'; readonly via: string; readonly rule: string | null }
  | { readonly kind: 'deny'; readonly code: ToolErrorCode; readonly reason: string };

export interface PolicyInput {
  readonly classification: OperationClassification;
  readonly folders: readonly GrantedFolder[];
  readonly layers?: PermissionLayers;
  /** Allow rules the user created for this conversation only. */
  readonly sessionAllow?: readonly string[];
}

export function evaluatePolicy(input: PolicyInput): PolicyDecision {
  const operation = input.classification;
  if (operation.folderId === null || operation.folderRoot === null) {
    return { kind: 'deny', code: 'ACCESS_NOT_GRANTED', reason: 'the operation is not inside a folder granted to this project' };
  }
  const folder = input.folders.find((candidate) => candidate.id === operation.folderId);
  // The grant is re-read on every evaluation: a folder detached or re-pointed after the operation
  // was prepared must not keep authorizing it.
  if (folder === undefined || folder.path !== operation.folderRoot) {
    return { kind: 'deny', code: 'ACCESS_NOT_GRANTED', reason: 'the folder is not granted to this project' };
  }
  if (operation.needsWrite && folder.access !== 'write') {
    return { kind: 'deny', code: 'ACCESS_NOT_GRANTED', reason: 'the folder is granted read-only' };
  }
  const { mode, rules } = effectivePermissions(input.layers ?? {});
  const denied = restricting(rules.deny, operation);
  if (denied !== null) {
    return { kind: 'deny', code: 'POLICY_DENIED', reason: `the rule "${denied}" of the permission settings does not allow it` };
  }
  if (operation.critical) return { kind: 'ask', via: 'critical_removal', rule: null };
  const asked = restricting(rules.ask, operation);
  if (asked !== null) return { kind: 'ask', via: `ask_rule:${asked}`, rule: null };
  if (mode === 'bypass') return { kind: 'allow', via: 'mode:bypass' };
  if (allowing(input.sessionAllow ?? [], operation)) return { kind: 'allow', via: 'session_rule' };
  if (allowing(rules.allow, operation)) return { kind: 'allow', via: 'allow_rule' };
  const byMode =
    (operation.access === 'read' && !operation.protected) ||
    (operation.access === 'edit' && !operation.protected && mode === 'acceptEdits') ||
    (operation.access === 'execute' && !operation.needsWrite && operation.confined);
  return byMode ? { kind: 'allow', via: `mode:${mode}` } : { kind: 'ask', via: `mode:${mode}`, rule: ruleFor(operation) };
}

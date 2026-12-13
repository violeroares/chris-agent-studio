import type { PermissionRuleDTO } from '@cas/protocol';

/**
 * Allow rules the user made for one conversation ("for this session"). They live in memory; the
 * ones made "always" are written to the project's permission settings. Rules are only created by
 * `ToolHost.decideApproval`, from an operation the host derived them from.
 */
export class SessionRules {
  private readonly byThread = new Map<string, Map<string, string>>();

  add(threadId: string, projectId: string, rule: string): void {
    const rules = this.byThread.get(threadId) ?? new Map<string, string>();
    rules.set(rule, projectId);
    this.byThread.set(threadId, rules);
  }

  /** The rules of a conversation for the project it is in now. */
  of(threadId: string, projectId: string | null): string[] {
    return [...(this.byThread.get(threadId) ?? [])].filter(([, project]) => project === projectId).map(([rule]) => rule);
  }

  list(): PermissionRuleDTO[] {
    return [...this.byThread.values()].flatMap((rules) =>
      [...rules].map(([rule, projectId]): PermissionRuleDTO => ({ scope: 'session', projectId, rule })),
    );
  }

  revoke(projectId: string, rule: string): boolean {
    let found = false;
    for (const rules of this.byThread.values()) {
      if (rules.get(rule) === projectId) found = rules.delete(rule) || found;
    }
    return found;
  }

  forget(threadId: string): void {
    this.byThread.delete(threadId);
  }
}

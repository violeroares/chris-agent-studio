import { newEntityId, type PermissionRuleDTO, type RulePattern } from '@cas/protocol';
import type { RuleLookup } from '../policy/policy-engine';
import type { ClockPort, } from '../ports';
import type { RuleStorePort } from './ports';

function sameParts(a: RulePattern, b: RulePattern): boolean {
  return (
    a.kind === b.kind &&
    a.folder === b.folder &&
    a.command === b.command &&
    a.cwd === b.cwd &&
    a.shell === b.shell &&
    a.timeoutSeconds === b.timeoutSeconds
  );
}

/**
 * Rules the user created. `session` rules live in memory and are scoped to one
 * conversation; `always` rules are persisted per project. Rules are created
 * only by `ToolHost.decideApproval`, from a decision of the user on a concrete
 * approval, with a pattern derived by the host from that operation — never
 * from anything the model or the renderer sends.
 */
export class PermissionRules {
  private readonly session = new Map<string, PermissionRuleDTO[]>();

  constructor(
    private readonly store: RuleStorePort,
    private readonly clock: ClockPort,
  ) {}

  lookupFor(threadId: string, projectId: string | null): RuleLookup {
    return {
      covers: (pattern) => {
        const inSession = this.session.get(threadId)?.some((rule) => sameParts(rule.pattern, pattern)) === true;
        if (inSession) {
          return 'session';
        }
        if (projectId !== null && this.store.find(projectId, pattern) !== null) {
          return 'always';
        }
        return null;
      },
    };
  }

  addSession(threadId: string, projectId: string, pattern: RulePattern): PermissionRuleDTO {
    const existing = this.session.get(threadId)?.find((rule) => sameParts(rule.pattern, pattern));
    if (existing !== undefined) {
      return existing;
    }
    const rule: PermissionRuleDTO = {
      id: newEntityId('rul', this.clock.now()),
      scope: 'session',
      projectId,
      pattern,
      createdAt: new Date(this.clock.now()).toISOString(),
    };
    this.session.set(threadId, [...(this.session.get(threadId) ?? []), rule]);
    return rule;
  }

  addAlways(projectId: string, pattern: RulePattern): PermissionRuleDTO {
    return this.store.find(projectId, pattern) ?? this.store.create(projectId, pattern);
  }

  list(projectId?: string): PermissionRuleDTO[] {
    const sessionRules = [...this.session.values()]
      .flat()
      .filter((rule) => projectId === undefined || rule.projectId === projectId);
    return [...sessionRules, ...this.store.list(projectId)];
  }

  revoke(ruleId: string): boolean {
    for (const [threadId, rules] of this.session) {
      const kept = rules.filter((rule) => rule.id !== ruleId);
      if (kept.length !== rules.length) {
        this.session.set(threadId, kept);
        return true;
      }
    }
    if (this.store.get(ruleId) !== null) {
      this.store.delete(ruleId);
      return true;
    }
    return false;
  }

  /** Dropping a conversation drops what the user allowed for its session. */
  forgetThread(threadId: string): void {
    this.session.delete(threadId);
  }
}

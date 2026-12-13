import type { OperationClassification } from '@cas/protocol';

/**
 * Matching of permission rules. A file rule is a glob over the path relative to its folder; one
 * without a slash matches the name at any depth. A command rule is the command text, where `*`
 * stands for anything and `\*` for an asterisk.
 */

const TOOL_OF: Record<OperationClassification['access'], string> = { read: 'Read', edit: 'Edit', execute: 'Terminal' };
const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function commandPattern(spec: string, flags: string): RegExp {
  const source = spec
    .split(/(\\\*|\*)/)
    .map((part) => (part === '*' ? '[\\s\\S]*' : part === '\\*' ? '\\*' : escape(part)))
    .join('');
  // `git push *` also covers a bare `git push`.
  return new RegExp(`^${source.replace(/ \[\\s\\S\]\*$/, '(?: [\\s\\S]*)?')}$`, flags);
}

function filePattern(spec: string): RegExp {
  const glob = spec.replace(/\\/g, '/').replace(/^\.\//, '');
  const source = glob
    .split(/(\*\*\/|\*\*|\*|\?)/)
    .map((part) =>
      part === '**/' ? '(?:.*/)?' : part === '**' ? '.*' : part === '*' ? '[^/]*' : part === '?' ? '[^/]' : escape(part),
    )
    .join('');
  return new RegExp(`${glob.includes('/') ? '^' : '(?:^|/)'}${source}$`, 'i');
}

const parse = (rule: string): { tool: string; spec: string | null } => {
  const open = rule.indexOf('(');
  return open < 0 ? { tool: rule, spec: null } : { tool: rule.slice(0, open), spec: rule.slice(open + 1, -1) };
};

/** Every piece a line could be running, read generously: used to refuse, never to allow. */
const pieces = (command: string): string[] =>
  command
    .split(/&&|\|\||[;&|\r\n(){}]/)
    .map((piece) => piece.trim().replace(/^["']|["']$/g, ''))
    .filter((piece) => piece !== '');

/** The first deny or ask rule that touches any part of the operation. */
export function restricting(rules: readonly string[], operation: OperationClassification): string | null {
  const tool = TOOL_OF[operation.access];
  return (
    rules.find((rule) => {
      const { tool: named, spec } = parse(rule);
      if (named !== tool) return false;
      if (spec === null) return true;
      if (operation.access !== 'execute') return filePattern(spec).test(operation.subject);
      const pattern = commandPattern(spec, 'i');
      return [operation.subject, ...pieces(operation.subject), ...(operation.parts ?? [])].some((text) => pattern.test(text));
    }) ?? null
  );
}

/**
 * Whether allow rules cover the whole operation: every command of a line, or nothing. A protected
 * file needs a rule that says what it covers: a bare `Read` or `Edit` does not reach it.
 */
export function allowing(rules: readonly string[], operation: OperationClassification): boolean {
  const tool = TOOL_OF[operation.access];
  const specs = rules.map(parse).filter((rule) => rule.tool === tool).map((rule) => rule.spec);
  if (specs.includes(null) && !operation.protected) return true;
  const known = specs.filter((spec): spec is string => spec !== null);
  if (operation.access !== 'execute') return known.some((spec) => filePattern(spec).test(operation.subject));
  const covers = (text: string) => known.some((spec) => commandPattern(spec, '').test(text));
  const exact = known.some((spec) => !/(?<!\\)\*/.test(spec) && commandPattern(spec, '').test(operation.subject));
  return exact || (operation.parts !== null && operation.parts.length > 0 && operation.parts.every(covers));
}

/**
 * The rule a "do not ask again" answer creates: exactly this command, or reading or editing files
 * in general. A protected file or command can only be allowed one time at a time.
 */
export function ruleFor(operation: OperationClassification): string | null {
  if (operation.protected) return null;
  if (operation.access !== 'execute') return TOOL_OF[operation.access];
  return `Terminal(${operation.subject.replace(/\*/g, '\\*')})`;
}

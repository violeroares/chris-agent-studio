/**
 * Command classification (SEGURIDAD §3 T3: "clasificador de comandos como
 * ayuda"). It reads the command as `shell-parse` can follow it; what it cannot
 * follow is unknown, and unknown is treated as writing:
 *
 * - `readOnly`: every segment is a known query. Decides whether a checkpoint is
 *   taken, whether a read-only grant is enough and whether repeating it is free.
 * - `destructive` / `sensitiveFile`: the command is always asked for.
 * - `confined`: read-only and provably about its working folder.
 * - `repeatable`: a known verification (tests, lint, type check, build). It
 *   still needs the permission for commands that write; only asking "again?"
 *   is skipped.
 *
 * Nothing here approves anything, and the terminal is not a sandbox (N2).
 */
import { isSensitiveFileName } from './path-guard';
import { parseCommand, type Segment, type Shell, type Word } from './shell-parse';

export interface CommandClassification {
  readonly readOnly: boolean;
  readonly destructive: boolean;
  readonly sensitiveFile: boolean;
  readonly confined: boolean;
  readonly repeatable: boolean;
}

/** PowerShell 5.1 aliases of the queries below. `sort` and `where` are cmdlets here, programs in cmd. */
const ALIASES: Readonly<Record<string, string>> = {
  ls: 'get-childitem',
  dir: 'get-childitem',
  gci: 'get-childitem',
  cat: 'get-content',
  type: 'get-content',
  gc: 'get-content',
  pwd: 'get-location',
  gl: 'get-location',
  cd: 'set-location',
  chdir: 'set-location',
  sl: 'set-location',
  sls: 'select-string',
  select: 'select-object',
  sort: 'sort-object',
  measure: 'measure-object',
  where: 'where-object',
  '?': 'where-object',
  ft: 'format-table',
  fl: 'format-list',
  fw: 'format-wide',
  group: 'group-object',
  gi: 'get-item',
  gcm: 'get-command',
  gu: 'get-unique',
  echo: 'write-output',
  write: 'write-output',
  compare: 'compare-object',
  diff: 'compare-object',
  rvpa: 'resolve-path',
};

const POWERSHELL_QUERIES = new Set([
  'get-childitem',
  'get-content',
  'get-location',
  'set-location',
  'get-item',
  'get-command',
  'get-date',
  'get-filehash',
  'get-unique',
  'test-path',
  'resolve-path',
  'split-path',
  'join-path',
  'select-string',
  'select-object',
  'sort-object',
  'measure-object',
  'where-object',
  'group-object',
  'compare-object',
  'format-table',
  'format-list',
  'format-wide',
  'out-string',
  'out-host',
  'out-null',
  'convertfrom-json',
  'convertto-json',
  'write-output',
  'write-host',
  'findstr',
  'whoami',
  'hostname',
]);

const CMD_QUERIES = new Set(['dir', 'type', 'echo', 'cd', 'chdir', 'where', 'findstr', 'find', 'more', 'whoami', 'hostname', 'vol', 'ver']);

/** Programs whose `/x` arguments are switches, not paths. */
const SLASH_SWITCHES = new Set(['dir', 'findstr', 'find', 'more', 'where', 'whoami', 'cd', 'chdir', 'get-childitem']);

const GIT_QUERIES = new Set([
  'status',
  'log',
  'diff',
  'show',
  'rev-parse',
  'rev-list',
  'ls-files',
  'ls-tree',
  'cat-file',
  'merge-base',
  'describe',
  'shortlog',
  'blame',
  'name-rev',
  'for-each-ref',
  'show-ref',
  'count-objects',
  'check-ignore',
  'grep',
]);
/** Options that run a program or write a file. */
const GIT_UNSAFE = /^(?:--output|--ext-diff|--textconv|--filters|--open-files-in-pager|-O)/;
/** `branch` changes refs unless it is only listing. */
const BRANCH_LIST = /^(?:--show-current|--list|-l|-a|--all|-r|--remotes|-v|-vv|--verbose|--merged|--no-merged|--contains|--no-contains|--points-at|--sort=.*|--format=.*|--color=.*|--no-color)$/;

const VERSION_PROGRAMS = new Set(['node', 'npm', 'pnpm', 'yarn', 'git', 'python', 'py', 'dotnet', 'tsc', 'cargo', 'go', 'java']);

function gitQuery(args: readonly string[]): boolean {
  let at = 0;
  // Only global options that cannot configure anything: `-c` can name a program to run.
  while (at < args.length) {
    if (args[at] === '--no-pager' || args[at] === '-P') at += 1;
    else if (args[at] === '-C') at += 2;
    else break;
  }
  const sub = args[at]?.toLowerCase();
  const rest = args.slice(at + 1);
  if (sub === undefined || rest.some((arg) => GIT_UNSAFE.test(arg))) return false;
  if (GIT_QUERIES.has(sub)) return true;
  if (sub === 'branch') {
    const listing = rest.some((arg) => /^(?:--list|-l|--contains|--no-contains|--merged|--no-merged|--points-at)$/.test(arg));
    return rest.every((arg) => (arg.startsWith('-') ? BRANCH_LIST.test(arg) : listing));
  }
  if (sub === 'tag') {
    return rest.length === 0 || (rest.some((arg) => arg === '-l' || arg === '--list') && rest.every((arg) => !arg.startsWith('-') || /^(?:-l|--list|-n\d*|--sort=.*)$/.test(arg)));
  }
  if (sub === 'remote') return rest.length === 0 || (rest.length === 1 && /^(?:-v|--verbose)$/.test(rest[0]!)) || rest[0] === 'get-url';
  if (sub === 'stash') return rest[0] === 'list' || rest[0] === 'show';
  if (sub === 'worktree') return rest[0] === 'list';
  if (sub === 'config') return rest[0] === '--get';
  if (sub === 'reflog') return rest.length === 0 || rest[0] === 'show' || /^(?:-n|-\d+|--date=.*)$/.test(rest[0]!);
  return false;
}

/** The name of the command in its canonical form, or `''` for something that is not a bare name. */
function commandName(segment: Segment, shell: Shell): string {
  const head = segment[0]!;
  if (head.quoted) return '';
  const name = head.value.toLowerCase();
  return shell === 'powershell' ? (ALIASES[name] ?? name) : name;
}

function isQuery(segment: Segment, shell: Shell): boolean {
  const name = commandName(segment, shell);
  const args = segment.slice(1).map((word) => word.value);
  if (args.length === 1 && VERSION_PROGRAMS.has(name) && /^(?:--version|-v|-V)$/.test(args[0]!)) return true;
  if (name === 'git') return gitQuery(args);
  return (shell === 'powershell' ? POWERSHELL_QUERIES : CMD_QUERIES).has(name);
}

/**
 * The arguments that are text to look for, never a file to open: a search for `.env` or `del` is
 * neither a sensitive access nor a deletion.
 */
function textualWords(segment: Segment, shell: Shell): Word[] {
  const name = commandName(segment, shell);
  const args = segment.slice(1);
  if (name === 'select-string') {
    const named = args.findIndex((word) => !word.quoted && /^-patt(?:e(?:r(?:n)?)?)?$/i.test(word.value));
    if (named >= 0) return args[named + 1] === undefined ? [] : [args[named + 1]!];
    const first = args[0];
    return first !== undefined && (first.quoted || !first.value.startsWith('-')) ? [first] : [];
  }
  if (name === 'findstr') {
    const literal = args.filter((word) => /^\/c:/i.test(word.value));
    if (literal.length > 0) return literal;
    const pattern = args.find((word) => !word.value.startsWith('/'));
    return pattern === undefined ? [] : [pattern];
  }
  if (name === 'git') {
    const values = args.map((word) => word.value);
    if (values.includes('grep')) {
      const pattern = args.slice(values.indexOf('grep') + 1).find((word) => word.quoted || !word.value.startsWith('-'));
      return pattern === undefined ? [] : [pattern];
    }
    return args.filter((word, index) => /^(?:--grep=|--author=|-S.|-G.)/.test(word.value) || /^(?:--grep|-S|-G)$/.test(args[index - 1]?.value ?? ''));
  }
  return [];
}

/** Tests, linters, type checks and builds: running them again is the point of them. */
const VERIFICATIONS: readonly RegExp[] = [
  /^(?:corepack )?(?:npm|pnpm|yarn)(?: run)? (?:test|lint|typecheck|check|build)(?::[\w-]+)?(?: |$)/i,
  /^(?:(?:corepack )?pnpm |npx |npm exec )?(?:exec )?(?:vitest run|tsc(?: -b\b| --noemit| -p )|eslint |playwright test)/i,
  /^(?:node --test|pytest|python -m pytest|dotnet (?:test|build)|cargo (?:test|check|build|clippy)|go (?:test|vet|build))(?: |$)/i,
];

function isVerification(segment: Segment): boolean {
  const line = segment.map((word) => word.value).join(' ');
  return !line.includes('--fix') && !line.includes('--update') && VERIFICATIONS.some((pattern) => pattern.test(line));
}

const DESTRUCTIVE =
  /(?:^|[\s;&|(])(?:del|erase|rd|rmdir|rm|remove-item|ri|format|diskpart|mkfs|move|mv|ren|rename|move-item|robocopy|xcopy|reg|sc|net|taskkill|stop-process|kill|shutdown|restart-computer|stop-computer|set-executionpolicy|invoke-expression|iex|invoke-webrequest|iwr|invoke-restmethod|irm|curl|wget|certutil|bitsadmin|schtasks|cipher|takeown|icacls|attrib)(?:\s|$)|git\s+(?:reset|clean|push|checkout|restore|rebase|stash\s+drop|branch\s+-d)|-enc(?:odedcommand)?\b/i;

/** Names of files whose content must not be read without the user being asked. */
const SENSITIVE_NAME = /\.env\b|\.pem\b|\.pfx\b|\.key\b|id_rsa|id_ed25519|credential|secret|\.npmrc|\.netrc/i;

/** What separates a name from the rest of a command line, in either shell. */
const WORD_BREAK = /[\s"'`=:,;|<>(){}&@]+/;

function namesSensitiveFile(text: string): boolean {
  return text.split(WORD_BREAK).some((word) => {
    const name = word.replace(/[\\/]+$/, '').split(/[\\/]/).at(-1) ?? '';
    // A wildcard stands for something: `*.pem` and `.env*` name what `.pem` and `.env` do.
    return name !== '' && [name.replace(/[*?]/g, ''), name.replace(/[*?]/g, 'x')].some((candidate) => isSensitiveFileName(candidate));
  });
}

/** Anything that leaves the working folder: absolute and UNC paths, drives, providers, `..`, the home folder. */
function reachesOutside(word: string, command: string): boolean {
  if (SLASH_SWITCHES.has(command) && /^\/[a-z?](?::.*)?$/i.test(word)) return false;
  return (
    /(?:^|[=,]|^-\w+:)(?:[\\/]|~|[a-z]:)/i.test(word) ||
    // `HKLM:`, `Env:` and the like. Git writes `revision:path`, which stays in the repository.
    (command !== 'git' && /^[a-z]{2,}:/i.test(word)) ||
    word.split(/[\\/=:,]/).includes('..')
  );
}

function without(command: string, words: readonly Word[]): string {
  let text = command;
  for (const word of [...words].sort((a, b) => b.start - a.start)) text = `${text.slice(0, word.start)} ${text.slice(word.end)}`;
  return text;
}

export function classifyCommand(command: string, shell: Shell = 'powershell'): CommandClassification {
  const segments = parseCommand(command, shell);
  if (segments === null) {
    // Nothing is known about it: judged on the whole text.
    return { readOnly: false, destructive: DESTRUCTIVE.test(command), sensitiveFile: namesSensitiveFile(command), confined: false, repeatable: false };
  }
  const readOnly = segments.every((segment) => isQuery(segment, shell));
  const textual = segments.flatMap((segment) => textualWords(segment, shell));
  const rest = without(command, textual);
  const sensitiveFile = namesSensitiveFile(rest);
  return {
    readOnly,
    // A command made only of queries deletes nothing, whatever words its arguments hold.
    destructive: !readOnly && DESTRUCTIVE.test(rest),
    sensitiveFile,
    confined:
      readOnly &&
      !sensitiveFile &&
      !SENSITIVE_NAME.test(rest) &&
      segments.every((segment) => {
        const name = commandName(segment, shell);
        return segment.slice(1).every((word) => textual.includes(word) || !reachesOutside(word.value, name));
      }),
    repeatable: !readOnly && segments.some(isVerification) && segments.every((segment) => isVerification(segment) || isQuery(segment, shell)),
  };
}

export const isReadOnlyCommand = (command: string, shell?: Shell): boolean => classifyCommand(command, shell).readOnly;
export const looksDestructive = (command: string, shell?: Shell): boolean => classifyCommand(command, shell).destructive;
export const referencesSensitiveFile = (command: string, shell?: Shell): boolean => classifyCommand(command, shell).sensitiveFile;
export const isConfinedCommand = (command: string, shell?: Shell): boolean => classifyCommand(command, shell).confined;

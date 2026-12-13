/**
 * What can be known about a command line (ADR-108). It decides very little:
 *
 * - `readOnly` + `confined`: a query about its working folder runs without asking outside bypass.
 * - `sensitiveFile`: it names a secret, so no standing rule covers it outside bypass.
 * - `parts`: the commands of the line, for allow rules; null when the line cannot be followed.
 * - `critical`: it removes a drive, a profile or the whole working folder; asks in every mode.
 *
 * It is not a list of allowed or dangerous commands: what it cannot follow is simply unknown, and
 * the permission mode decides. Nothing here is a sandbox (N2).
 */
import { isSensitiveFileName } from './path-guard';
import { parseCommand, type Segment, type Shell, type Word } from './shell-parse';

export interface CommandClassification {
  readonly readOnly: boolean;
  readonly sensitiveFile: boolean;
  readonly confined: boolean;
  readonly parts: readonly string[] | null;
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
    return { readOnly: false, sensitiveFile: namesSensitiveFile(command), confined: false, parts: null };
  }
  const readOnly = segments.every((segment) => isQuery(segment, shell));
  const textual = segments.flatMap((segment) => textualWords(segment, shell));
  const rest = without(command, textual);
  const sensitiveFile = namesSensitiveFile(rest);
  return {
    readOnly,
    sensitiveFile,
    confined:
      readOnly &&
      !sensitiveFile &&
      !SENSITIVE_NAME.test(rest) &&
      segments.every((segment) => {
        const name = commandName(segment, shell);
        return segment.slice(1).every((word) => textual.includes(word) || !reachesOutside(word.value, name));
      }),
    parts: segments.map((segment) => command.slice(segment[0]!.start, segment.at(-1)!.end)),
  };
}

export const isReadOnlyCommand = (command: string, shell?: Shell): boolean => classifyCommand(command, shell).readOnly;

const REMOVERS = new Set(['rm', 'rmdir', 'rd', 'del', 'erase', 'remove-item', 'ri', 'rimraf', 'format', 'format.com']);
const WRAPPERS = new Set(['cmd', 'powershell', 'pwsh', 'bash', 'sh']);

const normalize = (path: string): string =>
  path.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/\/\*?$/, '').toLowerCase();

/** A drive, a user profile, the system, or the working folder itself and whatever contains it. */
function isCriticalTarget(target: string, folderRoot: string, cwd: string): boolean {
  if (/^(?:~|\$home|\$env:(?:userprofile|systemdrive|systemroot|windir|programfiles)|%(?:userprofile|systemdrive|systemroot|windir|programfiles)%|\/\*?)(?:[\\/]\*?)?$/i.test(target)) return true;
  const path = normalize(target);
  // `C:`, `C:/`, `C:/*`, `C:/Users`, `C:/Users/name`, `C:/Windows`, `C:/Program Files`.
  if (/^[a-z]:(?:\/(?:users(?:\/[^/]+)?|windows(?:\/system32)?|program files(?: \(x86\))?|programdata))?$/.test(path)) return true;
  const root = normalize(folderRoot);
  if (path === root || root.startsWith(`${path}/`)) return true;
  // `.`, `..` and `*` are critical when they stand for the working folder or above.
  const here = normalize(cwd);
  if (/^(?:\.(?:[\\/]\*?)?|\*|\*\.\*)$/.test(target)) return here === root;
  if (/^\.\.(?:[\\/](?:\.\.|\*))*[\\/]?$/.test(target)) return here === root || here.split('/').length - 1 <= root.split('/').length;
  return false;
}

/**
 * Whether a line removes something critical. Only the removal of those places: cleaning inside the
 * working folder is ordinary work. Read on the words of each statement, so it is a safety catch
 * against mistakes and not a boundary.
 */
export function removesCriticalPath(command: string, folderRoot: string, cwd: string): boolean {
  return command.split(/&&|\|\||[;&|\r\n]/).some((statement) => {
    let words: string[] = statement.match(/"[^"]*"|'[^']*'|[^\s"']+/g) ?? [];
    const program = (word: string) => word.replace(/["'()]/g, '').split(/[\\/]/).at(-1)!.toLowerCase().replace(/\.exe$/, '');
    // `cmd /c "..."` runs what it quotes.
    if (words[0] !== undefined && WRAPPERS.has(program(words[0]))) {
      words = words.slice(1).flatMap((word) => word.replace(/^["']|["']$/g, '').match(/"[^"]*"|'[^']*'|[^\s"']+/g) ?? []);
    }
    const at = words.findIndex((word) => REMOVERS.has(program(word)));
    if (at < 0 || words.slice(0, at).some((word) => !/^(?:\/[ck]|-c(?:ommand)?|-noprofile)$/i.test(word))) return false;
    const format = program(words[at]!).startsWith('format');
    return words
      .slice(at + 1)
      .filter((word) => !/^(?:-[a-z]+|\/[a-z](?::\w*)?)$/i.test(word))
      .map((word) => word.replace(/^["']|["']$/g, ''))
      .some((target) => (format ? /^[a-z]:\\?$/i.test(target) : isCriticalTarget(target, folderRoot, cwd)));
  });
}

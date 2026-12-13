/**
 * Command classification (SEGURIDAD §3 T3: "clasificador de comandos como
 * ayuda"). It reads the command as `shell-parse` can follow it; what it cannot
 * follow is unknown, and unknown is treated as writing:
 *
 * - `readOnly`: every segment is a known query. Decides whether a checkpoint is
 *   taken, whether a read-only grant is enough and whether repeating it is free.
 * - `destructive` / `sensitiveFile`: the command is always asked for.
 * - `confined`: read-only and provably about its working folder.
 * - `repeatable`: running it again leaves what the first run left: a known
 *   verification (tests, lint, type check, build), installing, formatting,
 *   staging or changing branch. It still needs the permission for commands that
 *   write; only asking "again?" is skipped.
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
  /^(?:corepack )?(?:npm|pnpm|yarn)(?: (?:--filter|--prefix|-C) \S+)?(?: run)? (?:t|test|lint|typecheck|check|build)(?::[\w-]+)?(?: |$)/i,
  /^(?:(?:corepack )?pnpm |npx |npm exec )?(?:exec )?(?:vitest\b|jest\b|tsc(?: -b\b| --noemit| -p )|eslint |playwright test)/i,
  /^(?:node --test|pytest|python -m pytest|dotnet (?:test|build)|cargo (?:test|check|build|clippy)|go (?:test|vet|build))(?: |$)/i,
];

/** Not checks, but a second run leaves what the first one left. */
const IDEMPOTENT: readonly RegExp[] = [
  /^(?:corepack )?(?:npm|pnpm|yarn) (?:install|ci|i)(?: |$)/i,
  /^(?:corepack )?(?:npm|pnpm|yarn)(?: run)? format(?::[\w-]+)?(?: |$)/i,
  /^(?:(?:corepack )?pnpm |npx |npm exec )?(?:exec )?prettier /i,
  /^(?:dotnet (?:restore|format)|cargo fmt|go fmt|pip install|git add)(?: |$)/i,
];

/** Global options of git that take their value as the next word. */
const GIT_VALUED = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--super-prefix', '--config-env']);
// `$x=git` and cmd's `@git` run git too.
const GIT_PROGRAM = /^(?:\S*[\\/=@])?git(?:\.exe|\.cmd)?$/i;

/** Where git's subcommand is, past the global options. */
function gitSubcommand(args: readonly string[]): number {
  let at = 0;
  while (at < args.length && args[at]!.startsWith('-')) at += GIT_VALUED.has(args[at]!) ? 2 : 1;
  return at;
}

const BRANCH_NAME = /^(?:-|(?!-)(?!.*\.\.)\w[\w./-]*)$/;
const SWITCH_FLAGS = new Set(['-c', '--create', '-q', '--quiet', '-t', '--track', '--no-track', '--guess', '--no-guess', '-d', '--detach', '--progress', '--no-progress']);
const CHECKOUT_FLAGS = new Set(['-b', '-q', '--quiet', '-t', '--track', '--no-track', '--detach']);

/**
 * `switch` or `checkout` that only moves to a branch or creates one, where git itself refuses to
 * overwrite local work. Anything forced, or a `checkout` argument that may be a file, is not.
 */
function isBranchChange(segment: Segment, shell: Shell, lineMoves: boolean, onDisk: OnDisk): boolean {
  if (commandName(segment, shell) !== 'git') return false;
  const args = segment.slice(1).map((word) => word.value);
  const at = gitSubcommand(args);
  const sub = args[at];
  if (sub !== 'switch' && sub !== 'checkout') return false;
  const globals = args.slice(0, at);
  // Another repository, another work tree or a setting: the folder no longer says what happens.
  const elsewhere = globals.includes('-C');
  if (!globals.every((arg, index) => arg === '--no-pager' || arg === '-P' || arg === '-C' || globals[index - 1] === '-C')) return false;
  const rest = args.slice(at + 1);
  const names = rest.filter((arg) => arg === '-' || !arg.startsWith('-'));
  const flags = rest.filter((arg) => !names.includes(arg));
  const allowed = sub === 'switch' ? SWITCH_FLAGS : CHECKOUT_FLAGS;
  if (names.length > 2 || !names.every((name) => BRANCH_NAME.test(name)) || !flags.every((flag) => allowed.has(flag))) return false;
  if (sub === 'switch' || flags.includes('-b')) return true;
  // A bare `checkout x` restores the file x when there is one: it must be seen not to exist.
  if (lineMoves || elsewhere || names.length > 1) return false;
  return names.every((name) => name === '-' || !onDisk(name));
}

/** One of these short letters, or one of these long options, also abbreviated. */
const hasFlag = (args: readonly string[], letters: string, ...long: readonly string[]): boolean =>
  args.some(
    (arg) =>
      (/^-[a-zA-Z]+$/.test(arg) && [...letters].some((letter) => arg.includes(letter))) ||
      (arg.startsWith('--') && arg.length > 3 && long.some((option) => option.startsWith(arg))),
  );

/** Whether these git arguments throw work away, force something or publish. */
function gitDiscards(args: readonly string[]): boolean {
  const at = gitSubcommand(args);
  const rest = args.slice(at + 1);
  switch (args[at]?.toLowerCase()) {
    case 'reset':
    case 'clean':
    case 'push':
    case 'restore':
    case 'rebase':
    case 'checkout':
    case 'update-ref':
    case 'filter-branch':
      return true;
    case 'switch':
      return rest.some((arg) => arg !== '-' && arg.startsWith('-') && !SWITCH_FLAGS.has(arg));
    case 'stash':
      return rest[0] === 'drop' || rest[0] === 'clear';
    case 'branch':
      return hasFlag(rest, 'dDMCf', '--delete', '--force');
    case 'tag':
      return hasFlag(rest, 'df', '--delete', '--force');
    case 'worktree':
      return rest[0] === 'remove' || hasFlag(rest, 'f', '--force');
    case 'pull':
    case 'fetch':
      return hasFlag(rest, 'f', '--force');
    case 'read-tree':
      return hasFlag(rest, '', '--reset');
    case 'reflog':
      return rest[0] === 'delete' || rest[0] === 'expire';
    default:
      return false;
  }
}

/** Two readings of a chunk: quotes as separators, and a quoted value as part of one word. */
const readings = (chunk: string): string[][] => [
  chunk.split(/[\s(){}<>"'`,]+/).filter((word) => word !== ''),
  (chunk.match(/(?:"[^"]*"|'[^']*'|[^\s(){}<>,"'`])+/g) ?? []).map((word) => word.replace(/["']/g, '')),
];

/** Every git call anywhere in a piece of text, however it is quoted, piped or redirected. */
function namesDiscardingGit(text: string): boolean {
  return text
    .split(/[;&|\n\r]+/)
    .flatMap(readings)
    .some((words) => words.some((word, index) => GIT_PROGRAM.test(word) && gitDiscards(words.slice(index + 1))));
}

/** The segment as text, its program without the Windows extension: `npm.cmd` is `npm`. */
const programLine = (segment: Segment): string =>
  segment
    .map((word) => word.value)
    .join(' ')
    .replace(/^(\S+?)\.(?:cmd|exe)(?= |$)/i, '$1');

function isVerification(segment: Segment): boolean {
  const line = programLine(segment);
  return VERIFICATIONS.some((pattern) => pattern.test(line));
}

const isRepeatSafe = (segment: Segment, shell: Shell, branchChange: boolean): boolean =>
  branchChange || isVerification(segment) || IDEMPOTENT.some((pattern) => pattern.test(programLine(segment)));

/** Publishes outside this machine or removes what is published: asked for like what deletes. */
const PUBLISHES = new RegExp(
  '(?:^|[\\s;&|(\\\\/])(?:' +
    [
      '(?:npm|pnpm|yarn)(?:\\.cmd|\\.exe|\\.ps1)?(?:\\s+(?:(?:--filter|--prefix|--workspace|-C|-F|-w)\\s+\\S+|-[\\w-]+(?:=\\S+)?))*(?:\\s+npm)?\\s+publish',
      'gh(?:\\.exe)?\\s+(?:pr\\s+(?:create|merge)|release\\s+(?:create|delete|upload|edit)|repo\\s+delete|api\\b[^;|&\\n]*?(?:-X|--method)[\\s=]*(?:DELETE|POST|PUT|PATCH))',
      'docker(?:\\.exe)?\\s+(?:(?:image|compose)\\s+)?push',
      'docker(?:\\.exe)?\\s+(?:buildx\\s+)?build\\b[^;|&\\n]*?--push',
      'vsce(?:\\.cmd)?\\s+publish',
      'cargo\\s+publish',
      'dotnet\\s+nuget\\s+push',
      'twine\\s+upload',
    ].join('|') +
    ')(?=[\\s;&|)]|$)',
  'i',
);

const DESTRUCTIVE =
  /(?:^|[\s;&|(])(?:del|erase|rd|rmdir|rm|remove-item|ri|format(?:\.com|\.exe)?(?=(?:\s+\/\S+)*\s+[a-z]:)|diskpart|mkfs|move|mv|ren|rename|move-item|robocopy|xcopy|reg|sc|net|taskkill|stop-process|kill|shutdown|restart-computer|stop-computer|set-executionpolicy|invoke-expression|iex|invoke-webrequest|iwr|invoke-restmethod|irm|curl|wget|certutil|bitsadmin|schtasks|cipher|takeown|icacls|attrib)(?:\s|$)|-enc(?:odedcommand)?\b/i;

const unquoted = (text: string): string => text.replace(/["'`]/g, ' ');

/** Whether a piece of a command line deletes, forces or publishes, read as plain words. */
const harms = (text: string, commands: string = text): boolean =>
  DESTRUCTIVE.test(text) || namesDiscardingGit(text) || PUBLISHES.test(unquoted(commands));

/** Names of files whose content must not be read without the user being asked. */
const SENSITIVE_NAME = /\.env\b|\.pem\b|\.pfx\b|\.key\b|id_rsa|id_ed25519|credential|secret|\.npmrc|\.netrc/i;

/** Whether a `checkout` argument names something in the working folder. Unknown means it does. */
export type OnDisk = (name: string) => boolean;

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

/** One word is the whole line; among several, one with spaces was quoted and stays one. */
const rejoin = (parts: readonly string[]): string =>
  parts.length === 1 ? parts[0]! : parts.map((part) => (/\s/.test(part) ? `"${part}"` : part)).join(' ');

/** The command line a shell started from this one runs, or null when the segment starts none. */
function wrappedCommand(segment: Segment): { readonly line: string; readonly shell: Shell } | null {
  const [head, ...args] = segment.map((word) => word.value);
  const program = head!.split(/[\\/]/).at(-1)!.toLowerCase().replace(/\.exe$/, '');
  if (program === 'cmd') {
    const at = args.findIndex((arg) => /^\/[ck]/i.test(arg));
    if (at < 0 || !args.slice(0, at).every((arg) => arg.startsWith('/'))) return null;
    const line = rejoin([args[at]!.slice(2), ...args.slice(at + 1)].filter((part) => part !== ''));
    return line === '' ? null : { line, shell: 'cmd' };
  }
  if (program !== 'powershell' && program !== 'pwsh' && program !== 'bash' && program !== 'sh') return null;
  const flag = program === 'bash' || program === 'sh' ? /^-[a-z]*c$/ : /^-c(?:o(?:m(?:m(?:a(?:n(?:d)?)?)?)?)?)?$/i;
  const at = args.findIndex((arg) => flag.test(arg));
  const line = at < 0 ? '' : rejoin(args.slice(at + 1));
  return line === '' ? null : { line, shell: 'powershell' };
}

/** `set NAME=value` in cmd only prepares the process its own line runs in. */
const setsVariable = (segment: Segment, shell: Shell): boolean =>
  shell === 'cmd' && segment.length >= 2 && segment[0]!.value.toLowerCase() === 'set' && /^[A-Za-z_][\w]*=/.test(segment[1]!.value);

const MOVES = new Set(['set-location', 'cd', 'chdir', 'push-location', 'pushd']);

/**
 * A line that starts another shell is what it runs, plus everything else on it: wrapping neither
 * hides a deletion nor turns a test run into an unknown command.
 */
export function classifyCommand(command: string, shell: Shell = 'powershell', onDisk: OnDisk = () => true, moved = false): CommandClassification {
  const segments = parseCommand(command, shell);
  if (segments === null) {
    // Nothing is known about it: judged on the whole text.
    return { readOnly: false, destructive: harms(command) || harms(unquoted(command)), sensitiveFile: namesSensitiveFile(command), confined: false, repeatable: false };
  }
  const lineMoves = moved || segments.some((segment) => MOVES.has(commandName(segment, shell)));
  const inner: CommandClassification[] = [];
  const own: Segment[] = [];
  const wrappers: Segment[] = [];
  for (const segment of segments) {
    const wrapped = wrappedCommand(segment);
    if (wrapped === null) own.push(segment);
    else {
      wrappers.push(segment);
      inner.push(classifyCommand(wrapped.line, wrapped.shell, onDisk, lineMoves));
    }
  }
  // Only `cmd` is read well enough for what it runs to count as a query.
  const opaque = wrappers.some((segment) => wrappedCommand(segment)!.shell !== 'cmd');
  const readOnly = !opaque && own.every((segment) => isQuery(segment, shell)) && inner.every((part) => part.readOnly);
  const textual = own.flatMap((segment) => textualWords(segment, shell));
  const changes = own.map((segment) => isBranchChange(segment, shell, lineMoves, onDisk));
  // What the wrappers run was judged on its own; an ordinary branch change discards nothing.
  const rest = without(command, [...textual, ...wrappers.flat()]);
  const removed = [...textual, ...wrappers.flat(), ...own.filter((_, index) => changes[index]!).flat()];
  const judged = without(command, [...new Set(removed)]);
  const sensitiveFile = namesSensitiveFile(wrappers.length > 0 ? command : rest) || inner.some((part) => part.sensitiveFile);
  const safe = own.map((segment, index) => isRepeatSafe(segment, shell, changes[index]!));
  return {
    readOnly,
    // A command made only of queries deletes nothing, whatever words its arguments hold.
    destructive:
      inner.some((part) => part.destructive) ||
      // A quoted sentence, as in a commit message or a search, publishes nothing.
      (!readOnly && harms(judged, without(command, [...new Set([...removed, ...own.flatMap((segment) => segment.slice(1)).filter((word) => word.quoted && /\s/.test(word.value))])]))),
    sensitiveFile,
    confined:
      readOnly &&
      wrappers.length === 0 &&
      !sensitiveFile &&
      !SENSITIVE_NAME.test(rest) &&
      own.every((segment) => {
        const name = commandName(segment, shell);
        return segment.slice(1).every((word) => textual.includes(word) || !reachesOutside(word.value, name));
      }),
    repeatable:
      !readOnly &&
      !opaque &&
      (safe.includes(true) || inner.some((part) => part.repeatable)) &&
      own.every((segment, index) => safe[index]! || isQuery(segment, shell) || setsVariable(segment, shell)) &&
      inner.every((part) => part.repeatable || part.readOnly),
  };
}

export const isReadOnlyCommand = (command: string, shell?: Shell): boolean => classifyCommand(command, shell).readOnly;
export const looksDestructive = (command: string, shell?: Shell): boolean => classifyCommand(command, shell).destructive;
export const referencesSensitiveFile = (command: string, shell?: Shell): boolean => classifyCommand(command, shell).sensitiveFile;
export const isConfinedCommand = (command: string, shell?: Shell): boolean => classifyCommand(command, shell).confined;

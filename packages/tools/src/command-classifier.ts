/**
 * Command classification (SEGURIDAD §3 T3: "clasificador de comandos como
 * ayuda"). It only ever makes things STRICTER or skips an optional safeguard:
 *
 * - `isReadOnlyCommand` decides whether a checkpoint is worth taking and
 *   whether a read-only grant of the folder is enough. A wrong "false" costs a
 *   checkpoint; a wrong "true" would skip one, so the allowlist is narrow and
 *   any shell metacharacter disqualifies the command.
 * - `looksDestructive` removes the "always allow this command" option.
 *
 * Neither ever approves anything: terminal.run always asks unless the user
 * created an exact-match rule.
 */
import { isSensitiveFileName } from './path-guard';

const SHELL_META = /[&|;<>`$(){}\n\r%^"'*?]/;
const READ_ONLY_COMMANDS = new Set([
  'dir',
  'ls',
  'pwd',
  'cd',
  'echo',
  'type',
  'cat',
  'where',
  'whoami',
  'hostname',
  'date',
  'get-childitem',
  'get-location',
  'get-content',
]);
const READ_ONLY_GIT = new Set(['status', 'log', 'diff', 'show', 'rev-parse', 'ls-files', 'blame']);

export function isReadOnlyCommand(command: string): boolean {
  const trimmed = command.trim();
  if (trimmed === '' || SHELL_META.test(trimmed)) {
    return false;
  }
  const words = trimmed.split(/\s+/);
  const first = (words[0] ?? '').toLowerCase();
  if (first === 'git') {
    const sub = (words[1] ?? '').toLowerCase();
    return READ_ONLY_GIT.has(sub) && !words.some((word) => /^--(?:output|ext-diff|textconv)/i.test(word));
  }
  return READ_ONLY_COMMANDS.has(first);
}

const DESTRUCTIVE =
  /(?:^|[\s;&|(])(?:del|erase|rd|rmdir|rm|remove-item|ri|format|diskpart|mkfs|move|mv|ren|rename|move-item|robocopy|xcopy|reg|sc|net|taskkill|stop-process|kill|shutdown|restart-computer|stop-computer|set-executionpolicy|invoke-expression|iex|invoke-webrequest|iwr|invoke-restmethod|irm|curl|wget|certutil|bitsadmin|schtasks|cipher|takeown|icacls|attrib)(?:\s|$)|git\s+(?:reset|clean|push|checkout|restore|rebase|stash\s+drop|branch\s+-d)|-enc(?:odedcommand)?\b/i;

export function looksDestructive(command: string): boolean {
  return DESTRUCTIVE.test(command);
}

/** Anything that leaves the working folder: absolute and UNC paths, drives, `..`, the home folder. */
const REACHES_OUTSIDE = /(^|[\s=:])([\\/]|~|[a-z]:)|\.\./i;
/** Names of files whose content must not be read without the user being asked. */
const SENSITIVE_NAME = /\.env\b|\.pem\b|\.pfx\b|\.key\b|id_rsa|id_ed25519|credential|secret|\.npmrc|\.netrc/i;

/** What separates a name from the rest of a command line, in either shell. */
const WORD_BREAK = /[\s"'`=:,;|<>(){}&@]+/;

/**
 * Whether a command names a file the file tools would treat as sensitive. It only reads names as
 * they are written: a command can still reach one without naming it (N2 is not a sandbox).
 */
export function referencesSensitiveFile(command: string): boolean {
  return command.split(WORD_BREAK).some((word) => {
    const name = word.replace(/[\\/]+$/, '').split(/[\\/]/).at(-1) ?? '';
    // A wildcard stands for something: `*.pem` and `.env*` name what `.pem` and `.env` do.
    return name !== '' && [name.replace(/[*?]/g, ''), name.replace(/[*?]/g, 'x')].some((candidate) => isSensitiveFileName(candidate));
  });
}

/**
 * A read-only command that provably stays in its working folder. Only such a command may run on a
 * permission mode, without the user seeing it: `type C:\secrets.txt` writes nothing and still must ask.
 */
export function isConfinedCommand(command: string): boolean {
  if (!isReadOnlyCommand(command)) return false;
  const args = command.trim().split(/\s+/).slice(1).join(' ');
  return !REACHES_OUTSIDE.test(args) && !SENSITIVE_NAME.test(args);
}

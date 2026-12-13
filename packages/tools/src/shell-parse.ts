/**
 * A deliberately small reader of one command line, for classification only. It understands what
 * can be followed with certainty — words, quotes, `;`, `|`, newlines, a parenthesised pipeline
 * with a property read, and discarding redirections — and returns `null` for everything else
 * (variables, sub-expressions, script blocks, call operators, output redirections). `null` means
 * "unknown", and an unknown command is never treated as read-only.
 */

export type Shell = 'powershell' | 'cmd';

export interface Word {
  /** Without its quotes. */
  readonly value: string;
  readonly quoted: boolean;
  /** Position in the command line, quotes included. */
  readonly start: number;
  readonly end: number;
}

/** One command and its arguments; a parenthesised group is flattened into its own segments. */
export type Segment = readonly Word[];

const DISCARD: Record<Shell, RegExp> = {
  powershell: /^(?:[2*]?>\s*\$null|2>&1)(?![\w.\\/])/i,
  cmd: /^(?:[12]?>\s*nul|2>&1)(?![\w.\\/])/i,
};
/** Read only as `(…).Name`: a method call would need parentheses, which are refused. */
const PROPERTY = /^\.(?:count|length|name|fullname|line|linenumber|path|lines|sum|hash)(?![\w(.[])/i;

export function parseCommand(command: string, shell: Shell): Segment[] | null {
  // Typographic quotes are quotes to PowerShell; `--%` stops its parsing.
  if (/[‘-‟]/.test(command) || command.includes('\u0000') || command.includes('--%')) return null;
  const segments: Segment[] = [];
  let words: Word[] = [];
  let depth = 0;
  /** A pipe or a group waits for what completes it. */
  let afterPipe = false;
  let afterGroup = false;
  const close = (): void => {
    if (words.length > 0) segments.push(words);
    words = [];
  };
  let i = 0;
  while (i < command.length) {
    const char = command[i]!;
    if (char === ' ' || char === '\t') {
      i += 1;
      continue;
    }
    if (char === '\n' || char === '\r') {
      if (shell === 'cmd') return null;
      if (!afterPipe) {
        close();
        afterGroup = false;
      }
      i += 1;
      continue;
    }
    const discard = DISCARD[shell].exec(command.slice(i));
    if (discard !== null) {
      i += discard[0].length;
      continue;
    }
    const separates = char === '|' || (shell === 'powershell' ? char === ';' : char === '&');
    if (separates) {
      // `||` and `&&` chain in cmd and do not parse in Windows PowerShell 5.1.
      const doubled = command[i + 1] === char;
      if (doubled && shell === 'powershell') return null;
      if (words.length === 0 && !afterGroup) return null;
      close();
      afterPipe = char === '|' && !doubled;
      afterGroup = false;
      i += doubled ? 2 : 1;
      continue;
    }
    if (char === '(') {
      if (shell !== 'powershell' || words.length > 0 || afterGroup) return null;
      depth += 1;
      afterPipe = false;
      i += 1;
      continue;
    }
    if (char === ')') {
      if (depth === 0 || afterPipe || (words.length === 0 && !afterGroup)) return null;
      close();
      depth -= 1;
      afterGroup = true;
      i += 1;
      i += PROPERTY.exec(command.slice(i))?.[0].length ?? 0;
      continue;
    }
    if (afterGroup) return null;
    const word = readWord(command, i, shell);
    if (word === null) return null;
    words.push(word);
    afterPipe = false;
    i = word.end;
  }
  if (depth !== 0 || afterPipe) return null;
  close();
  return segments.length === 0 ? null : segments;
}

function readWord(command: string, start: number, shell: Shell): Word | null {
  let value = '';
  let quoted = false;
  let i = start;
  while (i < command.length) {
    const char = command[i]!;
    if (/[\s|;)]/.test(char) && !(shell === 'cmd' && char === ';')) break;
    if (char === '&' && shell === 'cmd') break;
    if (char === '"' || (char === "'" && shell === 'powershell')) {
      quoted = true;
      let j = i + 1;
      for (;;) {
        if (j >= command.length) return null;
        const inner = command[j]!;
        // Inside double quotes PowerShell expands `$` and escapes with a backtick; cmd expands `%`.
        if (char === '"' && shell === 'powershell' && (inner === '`' || (inner === '$' && /[\w({?]/.test(command[j + 1] ?? '')))) return null;
        if (shell === 'cmd' && (inner === '%' || inner === '\r' || inner === '\n')) return null;
        if (inner === char) {
          if (shell === 'powershell' && command[j + 1] === char) {
            value += char;
            j += 2;
            continue;
          }
          break;
        }
        value += inner;
        j += 1;
      }
      i = j + 1;
      continue;
    }
    if (/[<>`$(){}&^%]/.test(char) || (char === '#' && i === start) || (char === '@' && i === start)) return null;
    value += char;
    i += 1;
  }
  return { value, quoted, start, end: i };
}

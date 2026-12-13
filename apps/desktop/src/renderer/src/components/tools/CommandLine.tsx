import type { ReactElement } from 'react';

const TOKEN = /("(?:[^"\\]|\\.)*"|'[^']*'|\s+|[;|&]+|[^\s;|&"']+|["'])/g;

const SECRETS: readonly (readonly [RegExp, string])[] = [
  [/\b(bearer\s+)[^\s"']+/gi, '$1•••'],
  [/((?:--?|\/)(?:password|passwd|pwd|token|secret|api[-_]?key|client[-_]?secret)(?:\s+|[=:]))("[^"]*"|'[^']*'|[^\s;|&]+)/gi, '$1•••'],
  [/(\b[A-Za-z_]*(?:password|passwd|token|secret|api_?key)[A-Za-z_]*\s*=\s*)("[^"]*"|'[^']*'|[^\s;|&]+)/gi, '$1•••'],
  [/(\b[a-z][a-z0-9+.-]*:\/\/)[^/\s:@]+:[^/\s@]+@/gi, '$1•••@'],
  [/\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16})\b/g, '•••'],
];

/** For reading a past command: what looks like a credential is not repeated on screen. */
export function hideSecrets(command: string): string {
  return SECRETS.reduce((text, [pattern, replacement]) => text.replace(pattern, replacement), command);
}

/** What each piece of a command is: what runs, its flags, its texts, what joins them. */
function pieces(command: string): { readonly text: string; readonly kind: string | undefined }[] {
  let start = true;
  return (command.match(TOKEN) ?? []).map((text) => {
    if (/^\s+$/.test(text)) return { text, kind: undefined };
    if (/^[;|&]+$/.test(text)) {
      start = true;
      return { text, kind: 'op' };
    }
    const kind = start ? 'run' : /^["']/.test(text) ? 'str' : text.startsWith('-') ? 'flag' : undefined;
    start = false;
    return { text, kind };
  });
}

/** A command as typed, lightly coloured. */
export function CommandLine({ command }: { readonly command: string }): ReactElement {
  return (
    <pre className="cmdline mono" data-testid="tool-command">
      {pieces(command).map((piece, index) => (
        <span key={index} className={piece.kind}>
          {piece.text}
        </span>
      ))}
    </pre>
  );
}

export function Diff({ text }: { readonly text: string }): ReactElement {
  return (
    <pre className="tool-result mono" data-testid="tool-diff">
      {text.split('\n').map((line, index) => (
        <span key={index} className={line.startsWith('+ ') ? 'add' : line.startsWith('- ') ? 'del' : undefined}>
          {line}
          {'\n'}
        </span>
      ))}
    </pre>
  );
}

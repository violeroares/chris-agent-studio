/**
 * A title from the first message (UX-12). Derived locally on purpose: no inference is
 * spent, no other provider sees the text and a serial local server is not kept waiting.
 */
const MAX_TITLE_CHARS = 60;

export function deriveTitle(text: string): string | null {
  const line = text
    .replace(/```[\s\S]*?(```|$)/g, '')
    .split('\n')
    .map((part) => part.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/^\s*(#+|>|[-*+]|\d+\.)\s+/, '').replace(/[*_`~]/g, '').replace(/\s+/g, ' ').trim())
    .find((part) => part !== '');
  if (line === undefined) return null;
  if (line.length <= MAX_TITLE_CHARS) return line;
  const cut = line.slice(0, MAX_TITLE_CHARS);
  const space = cut.lastIndexOf(' ');
  return `${(space > MAX_TITLE_CHARS / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

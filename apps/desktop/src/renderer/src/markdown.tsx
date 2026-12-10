import { useMemo, useState, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from './components/icons';

/**
 * Minimal, safe Markdown renderer for chat messages (R1 block 5).
 *
 * Security model: this module never produces HTML strings — it returns React
 * elements whose text children React escapes. No `dangerouslySetInnerHTML`
 * and no HTML parsing, so model-authored `<script>`, event handlers or raw
 * tags can only ever appear as literal text (roadmap R1: "renderizado seguro
 * de Markdown y bloques de código"; SEGURIDAD.md: no HTML/JS del modelo).
 *
 * Links are intentionally NOT clickable in R1: the main process denies
 * popups and every navigation (main/index.ts setWindowOpenHandler/will-navigate)
 * and the validated https openExternal IPC arrives later, so an anchor would
 * be a broken affordance. `[label](url)` renders the label as plain text.
 *
 * Supported subset (honest degradation, registered in R1-PROGRESO.md):
 * fenced code blocks (language + copy), ATX headings (#..######), flat
 * unordered/ordered lists, flat blockquotes, horizontal rules, paragraphs,
 * and inline code / bold / bold-italic / italic / strikethrough. Tables,
 * nested lists, link targets and autolinks are deferred.
 */

type Block =
  | { kind: 'code'; lang: string | null; code: string }
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'list'; ordered: boolean; items: string[] }
  | { kind: 'quote'; text: string }
  | { kind: 'hr' }
  | { kind: 'paragraph'; text: string };

const FENCE_RE = /^\s*(`{3,}|~{3,})\s*([^\s`]*)\s*$/;
const HEADING_RE = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const HR_RE = /^\s*(?:\*\s*\*\s*\*|-\s*-\s*-|_\s*_\s*_)[\s-*_]*$/;
const UL_RE = /^\s*[-*+]\s+(.*)$/;
const OL_RE = /^\s*\d+[.)]\s+(.*)$/;
const QUOTE_RE = /^\s*>\s?(.*)$/;

function startsBlock(line: string): boolean {
  return (
    FENCE_RE.test(line) ||
    HEADING_RE.test(line) ||
    HR_RE.test(line) ||
    UL_RE.test(line) ||
    OL_RE.test(line) ||
    QUOTE_RE.test(line)
  );
}

function fenceCloseRe(fence: string): RegExp {
  const char = fence[0];
  const escaped = char === '`' ? '`' : '~';
  return new RegExp(`^\\s*${escaped}{${fence.length},}\\s*$`);
}

export function parseBlocks(source: string): Block[] {
  const lines = source.split('\n');
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? '';
    if (line.trim() === '') {
      i += 1;
      continue;
    }
    const fence = FENCE_RE.exec(line);
    if (fence !== null) {
      const marker = fence[1] ?? '```';
      const lang = fence[2] === '' || fence[2] === undefined ? null : fence[2];
      const close = fenceCloseRe(marker);
      const code: string[] = [];
      i += 1;
      while (i < lines.length && !close.test(lines[i] ?? '')) {
        code.push(lines[i] ?? '');
        i += 1;
      }
      i += 1; // closing fence (or EOF)
      blocks.push({ kind: 'code', lang, code: code.join('\n') });
      continue;
    }
    const heading = HEADING_RE.exec(line);
    if (heading !== null) {
      blocks.push({ kind: 'heading', level: (heading[1] ?? '#').length, text: heading[2] ?? '' });
      i += 1;
      continue;
    }
    if (HR_RE.test(line)) {
      blocks.push({ kind: 'hr' });
      i += 1;
      continue;
    }
    const ul = UL_RE.exec(line);
    if (ul !== null) {
      const items: string[] = [];
      while (i < lines.length) {
        const item = UL_RE.exec(lines[i] ?? '');
        if (item === null) {
          break;
        }
        items.push(item[1] ?? '');
        i += 1;
      }
      blocks.push({ kind: 'list', ordered: false, items });
      continue;
    }
    const ol = OL_RE.exec(line);
    if (ol !== null) {
      const items: string[] = [];
      while (i < lines.length) {
        const item = OL_RE.exec(lines[i] ?? '');
        if (item === null) {
          break;
        }
        items.push(item[1] ?? '');
        i += 1;
      }
      blocks.push({ kind: 'list', ordered: true, items });
      continue;
    }
    const quote = QUOTE_RE.exec(line);
    if (quote !== null) {
      const parts: string[] = [];
      while (i < lines.length) {
        const quoted = QUOTE_RE.exec(lines[i] ?? '');
        if (quoted === null) {
          break;
        }
        parts.push(quoted[1] ?? '');
        i += 1;
      }
      blocks.push({ kind: 'quote', text: parts.join(' ') });
      continue;
    }
    // Paragraph: consecutive lines until a blank line or a block starter.
    const paragraph: string[] = [line];
    i += 1;
    while (i < lines.length) {
      const next = lines[i] ?? '';
      if (next.trim() === '' || startsBlock(next)) {
        break;
      }
      paragraph.push(next);
      i += 1;
    }
    blocks.push({ kind: 'paragraph', text: paragraph.join(' ') });
  }
  return blocks;
}

interface InlineRule {
  readonly re: RegExp;
  readonly build: (match: RegExpExecArray) => ReactNode;
}

function buildRules(): InlineRule[] {
  return [
    {
      re: /`([^`\n]+)`/,
      build: (m) => (
        <code key="code" className="md-code">
          {m[1] ?? ''}
        </code>
      ),
    },
    {
      re: /\*\*\*([^*\n]+)\*\*\*/,
      build: (m) => <strong key="bi"><em>{renderInline(m[1] ?? '')}</em></strong>,
    },
    {
      re: /(?<![\w])___([^_\n]+)___(?![\w])/,
      build: (m) => <strong key="biu"><em>{renderInline(m[1] ?? '')}</em></strong>,
    },
    {
      re: /\*\*([^*\n]+)\*\*/,
      build: (m) => <strong key="b">{renderInline(m[1] ?? '')}</strong>,
    },
    {
      re: /(?<![\w])__([^_\n]+)__(?![\w])/,
      build: (m) => <strong key="bu">{renderInline(m[1] ?? '')}</strong>,
    },
    {
      re: /~~([^~\n]+)~~/,
      build: (m) => <del key="del">{renderInline(m[1] ?? '')}</del>,
    },
    {
      re: /\*([^*\n]+)\*/,
      build: (m) => <em key="i">{renderInline(m[1] ?? '')}</em>,
    },
    {
      re: /(?<![\w])_([^_\n]+)_(?![\w])/,
      build: (m) => <em key="iu">{renderInline(m[1] ?? '')}</em>,
    },
    {
      // Links render as their label only (R1: no clickable anchors — see header).
      re: /\[([^\]\n]*)\]\([^)\s]+\)/,
      build: (m) => <>{renderInline(m[1] ?? '')}</>,
    },
  ];
}

export function renderInline(text: string): ReactNode[] {
  const rules = buildRules();
  const nodes: ReactNode[] = [];
  let rest = text;
  let key = 0;
  while (rest.length > 0) {
    let best: { index: number; length: number; node: ReactNode } | null = null;
    for (const rule of rules) {
      const match = rule.re.exec(rest);
      if (match === null) {
        continue;
      }
      const index = match.index;
      if (best === null || index < best.index) {
        best = { index, length: match[0].length, node: rule.build(match) };
      }
    }
    if (best === null) {
      nodes.push(rest);
      break;
    }
    if (best.index > 0) {
      nodes.push(rest.slice(0, best.index));
    }
    nodes.push(<span key={`i${key}`}>{best.node}</span>);
    rest = rest.slice(best.index + best.length);
    key += 1;
  }
  return nodes;
}

function CodeBlock({ lang, code }: { lang: string | null; code: string }): ReactElement {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const copy = (): void => {
    void navigator.clipboard
      ?.writeText(code)
      .then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1500);
      })
      .catch(() => undefined);
  };
  return (
    <div className="code" data-testid="md-code-block">
      <div className="code-head">
        <span className="code-lang">{lang ?? t('codeBlock')}</span>
        <button
          type="button"
          className="ib sm"
          data-testid="md-copy-code"
          aria-label={t('copyCode')}
          title={t('copyCode')}
          onClick={copy}
        >
          <Icon name={copied ? 'check' : 'copy'} size="sm" />
        </button>
      </div>
      <pre className="code-pre">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function renderBlock(block: Block, key: string): ReactNode {
  switch (block.kind) {
    case 'code':
      return <CodeBlock key={key} lang={block.lang} code={block.code} />;
    case 'heading': {
      const level = Math.min(Math.max(block.level, 1), 6);
      const className = `md-h md-h${level}`;
      const children = renderInline(block.text);
      switch (level) {
        case 1:
          return (
            <h1 key={key} className={className}>
              {children}
            </h1>
          );
        case 2:
          return (
            <h2 key={key} className={className}>
              {children}
            </h2>
          );
        case 3:
          return (
            <h3 key={key} className={className}>
              {children}
            </h3>
          );
        case 4:
          return (
            <h4 key={key} className={className}>
              {children}
            </h4>
          );
        case 5:
          return (
            <h5 key={key} className={className}>
              {children}
            </h5>
          );
        default:
          return (
            <h6 key={key} className={className}>
              {children}
            </h6>
          );
      }
    }
    case 'list': {
      const items = block.items.map((item, index) => <li key={`li${index}`}>{renderInline(item)}</li>);
      return block.ordered ? (
        <ol key={key} className="md-list">
          {items}
        </ol>
      ) : (
        <ul key={key} className="md-list">
          {items}
        </ul>
      );
    }
    case 'quote':
      return (
        <blockquote key={key} className="md-quote">
          {renderInline(block.text)}
        </blockquote>
      );
    case 'hr':
      return <hr key={key} className="md-hr" />;
    case 'paragraph':
      return <p key={key}>{renderInline(block.text)}</p>;
  }
}

/** Renders assistant message text as safe React elements (never HTML). */
export function MarkdownBody({ text }: { text: string }): ReactElement {
  const blocks = useMemo(() => parseBlocks(text), [text]);
  return <div className="chat-md">{blocks.map((block, index) => renderBlock(block, `b${index}`))}</div>;
}
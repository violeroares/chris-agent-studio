import { cleanup, render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { i18n, initI18n } from '@cas/ui';
import { MarkdownBody, parseBlocks } from './markdown';

function renderMarkdown(text: string) {
  return render(
    <I18nextProvider i18n={i18n}>
      <MarkdownBody text={text} />
    </I18nextProvider>,
  );
}

beforeAll(async () => {
  await initI18n('es');
});

afterEach(() => {
  cleanup();
});

describe('parseBlocks (subset parser)', () => {
  it('recognizes fenced code blocks with and without language', () => {
    const blocks = parseBlocks('```ts\nconst a = 1;\n```\n\nplain text');
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toEqual({ kind: 'code', lang: 'ts', code: 'const a = 1;' });
    expect(blocks[1]).toEqual({ kind: 'paragraph', text: 'plain text' });
  });

  it('captures an unclosed fence until end of input', () => {
    const blocks = parseBlocks('```\nline1\nline2');
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toEqual({ kind: 'code', lang: null, code: 'line1\nline2' });
  });

  it('recognizes headings, lists, quotes, rules and paragraphs', () => {
    const blocks = parseBlocks('# Title\n\n- one\n- two\n\n1. first\n\n> quoted\n\n---\n\ntail');
    expect(blocks.map((block) => block.kind)).toEqual([
      'heading',
      'list',
      'list',
      'quote',
      'hr',
      'paragraph',
    ]);
    expect(blocks[0]).toMatchObject({ level: 1, text: 'Title' });
    expect(blocks[1]).toMatchObject({ ordered: false, items: ['one', 'two'] });
    expect(blocks[2]).toMatchObject({ ordered: true, items: ['first'] });
    expect(blocks[3]).toMatchObject({ text: 'quoted' });
  });

  it('merges consecutive paragraph lines into one block', () => {
    const blocks = parseBlocks('line one\nline two\n\nnext');
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toEqual({ kind: 'paragraph', text: 'line one line two' });
  });
});

describe('MarkdownBody (safe rendering)', () => {
  it('renders inline code, bold, italic, bold-italic and strikethrough', () => {
    const { container } = renderMarkdown('a `code` b **bold** c *em* d ***bi*** e ~~del~~');
    expect(container.querySelector('code.md-code')?.textContent).toBe('code');
    const strongs = container.querySelectorAll('strong');
    expect(strongs[0]?.textContent).toBe('bold');
    expect(container.querySelector('em')?.textContent).toBe('em');
    const bi = container.querySelector('strong em');
    expect(bi?.textContent).toBe('bi');
    expect(container.querySelector('del')?.textContent).toBe('del');
  });

  it('renders headings with level classes', () => {
    const { container } = renderMarkdown('# H1\n\n### H3');
    expect(container.querySelector('h1.md-h1')?.textContent).toBe('H1');
    expect(container.querySelector('h3.md-h3')?.textContent).toBe('H3');
  });

  it('renders flat lists, quotes and rules', () => {
    const { container } = renderMarkdown('- a\n- b\n\n> q\n\n---');
    expect(container.querySelectorAll('ul.md-list li')).toHaveLength(2);
    expect(container.querySelector('blockquote.md-quote')?.textContent).toBe('q');
    expect(container.querySelector('hr.md-hr')).toBeTruthy();
  });

  it('renders fenced code with language label and copy control', () => {
    renderMarkdown('```python\nprint(1)\n```');
    expect(screen.getByTestId('md-code-block')).toBeTruthy();
    expect(screen.getByText('Python')).toBeTruthy();
    expect(screen.getByTestId('md-copy-code')).toBeTruthy();
    expect(screen.getByTestId('md-code-block').querySelector('pre code')?.textContent).toBe(
      'print(1)',
    );
  });

  it('highlights tokens with tk-* classes and keeps the text intact', () => {
    const { container } = renderMarkdown('```ts\n// nota\nconst v = foo("s", 2);\n```');
    const code = container.querySelector('pre code');
    expect(code?.textContent).toBe('// nota\nconst v = foo("s", 2);');
    expect(code?.querySelector('.tk-c')?.textContent).toBe('// nota');
    expect(code?.querySelector('.tk-k')?.textContent).toBe('const');
    expect(code?.querySelector('.tk-s')?.textContent).toBe('"s"');
    expect(code?.querySelector('.tk-n')?.textContent).toBe('2');
    expect(code?.querySelector('.tk-f')?.textContent).toBe('foo');
  });

  it('labels regex fences and skips highlighting', () => {
    const { container } = renderMarkdown('```regex\n\\d+const\n```');
    expect(screen.getByText('Expresión regular')).toBeTruthy();
    expect(container.querySelector('pre code .tk-k')).toBeNull();
    expect(container.querySelector('pre code')?.textContent).toBe('\\d+const');
  });

  it('renders the V2.4 code structure: group label, mono lang, visible copy, scrollable pre', () => {
    renderMarkdown('```python\nprint(1)\n```');
    const block = screen.getByTestId('md-code-block');
    expect(block.getAttribute('role')).toBe('group');
    expect(block.getAttribute('aria-label')).toBe('Bloque de código Python');
    expect(block.querySelector('.code-h .lang')?.textContent).toBe('Python');
    const copy = screen.getByTestId('md-copy-code');
    expect(copy.textContent).toContain('Copiar');
    expect(copy.getAttribute('aria-label')).toBe('Copiar código');
    const pre = block.querySelector('pre');
    expect(pre?.getAttribute('tabindex')).toBe('0');
    expect(pre?.getAttribute('aria-label')).toBe('Código');
  });

  it('falls back to the generic code label without language', () => {
    renderMarkdown('```\nx = 1\n```');
    expect(screen.getByText('código')).toBeTruthy();
  });

  it('never produces HTML: script and event-handler tags stay literal text', () => {
    const { container } = renderMarkdown(
      '<script>alert(1)</script>\n\n<img src=x onerror=alert(2)>',
    );
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('img')).toBeNull();
    expect(container.textContent).toContain('<script>alert(1)</script>');
    expect(container.textContent).toContain('<img src=x onerror=alert(2)>');
  });

  it('renders link labels as plain text (no anchors in R1)', () => {
    const { container } = renderMarkdown('see [the docs](https://example.com) ok');
    expect(container.querySelector('a')).toBeNull();
    expect(container.textContent).toContain('the docs');
    expect(container.textContent).not.toContain('https://example.com');
  });

  it('keeps code fence content inert even when it holds markup', () => {
    const { container } = renderMarkdown('```\n<script>alert(1)</script>\n```');
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('pre code')?.textContent).toBe('<script>alert(1)</script>');
  });
});
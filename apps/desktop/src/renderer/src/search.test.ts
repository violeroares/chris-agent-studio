import { newEntityId } from '@cas/protocol';
import type { MessageDTO, ThreadSummary } from '@cas/protocol';
import { describe, expect, it } from 'vitest';
import {
  highlightParts,
  joinMessageText,
  lastAssistantModelRef,
  recentsOrder,
  relativeTime,
  snippetFor,
  threadSortKey,
  titleMatches,
} from './search';

function thread(id: string, title: string, overrides: Partial<ThreadSummary> = {}): ThreadSummary {
  return {
    id,
    title,
    mode: 'chat',
    status: 'active',
    createdAt: '2026-12-10T10:00:00.000Z',
    updatedAt: '2026-12-10T10:00:00.000Z',
    lastMessageAt: null,
    ...overrides,
  };
}

function message(
  role: MessageDTO['role'],
  text: string,
  overrides: Partial<MessageDTO> = {},
): MessageDTO {
  return {
    id: newEntityId('msg'),
    threadId: newEntityId('thr'),
    role,
    text,
    reasoning: null,
    modelRef: null,
    runId: null,
    tokenCount: null,
    tokenCountKind: null,
    status: 'complete',
    createdAt: '2026-12-10T10:00:00.000Z',
    ...overrides,
  };
}

const NOW = Date.parse('2026-12-10T12:00:00.000Z');

describe('search (B.4 pure helpers)', () => {
  it('orders recents first, completes with the most recent and caps the list', () => {
    const a = thread('thr_a', 'A');
    const b = thread('thr_b', 'B', { lastMessageAt: '2026-12-10T11:00:00.000Z' });
    const c = thread('thr_c', 'C', { lastMessageAt: '2026-12-10T09:00:00.000Z' });
    // Unknown and duplicate ids are ignored; recents keep their order.
    expect(recentsOrder(['thr_b', 'thr_missing', 'thr_b', 'thr_a'], [a, b, c], 5)).toEqual([b, a, c]);
    // The limit caps the completed list (5 in «Todo», 20 in «Conversaciones»).
    expect(recentsOrder(['thr_c'], [a, b, c], 2)).toEqual([c, b]);
  });

  it('sorts by last message, falling back to updatedAt', () => {
    const updated = thread('thr_u', 'U', { updatedAt: '2026-12-10T11:30:00.000Z' });
    const messaged = thread('thr_m', 'M', { lastMessageAt: '2026-12-10T11:45:00.000Z' });
    expect(threadSortKey(messaged)).toBeGreaterThan(threadSortKey(updated));
    expect(threadSortKey(updated)).toBe(Date.parse('2026-12-10T11:30:00.000Z'));
  });

  it('matches titles case-insensitively', () => {
    expect(titleMatches('Buscar en Chat', 'chat')).toBe(true);
    expect(titleMatches('Otro título', 'chat')).toBe(false);
  });

  it('splits text into highlight parts around the first match', () => {
    expect(highlightParts('abc', '')).toEqual([{ text: 'abc', match: false }]);
    expect(highlightParts('abc', 'z')).toEqual([{ text: 'abc', match: false }]);
    // The matched part keeps the original text casing (prototype `hlq` slices
    // the source string, not the query).
    expect(highlightParts('hola mundo', 'MUNDO')).toEqual([
      { text: 'hola ', match: false },
      { text: 'mundo', match: true },
    ]);
    expect(highlightParts('inicio', 'in')).toEqual([
      { text: 'in', match: true },
      { text: 'icio', match: false },
    ]);
  });

  it('builds snippets with the 36/60 window and ellipses', () => {
    expect(snippetFor('texto', 'z')).toBeNull();
    expect(snippetFor('texto', '')).toBeNull();
    const prefix = 'x'.repeat(50);
    const long = `${prefix}aguja${'y'.repeat(80)}`;
    const snippet = snippetFor(long, 'aguja');
    expect(snippet?.startsWith('…')).toBe(true);
    expect(snippet?.endsWith('…')).toBe(true);
    // 36 characters before the match + the match + 60 after, plus ellipses.
    expect(snippet?.length).toBe(36 + 'aguja'.length + 60 + 2);
    const short = snippetFor('hola aguja', 'aguja');
    expect(short).toBe('hola aguja');
  });

  it('maps instants to relative-time parts', () => {
    expect(relativeTime('2026-12-10T11:59:45.000Z', NOW)).toEqual({ key: 'relNow' });
    expect(relativeTime('2026-12-10T11:55:00.000Z', NOW)).toEqual({ key: 'relMinutes', count: 5 });
    expect(relativeTime('2026-12-10T10:30:00.000Z', NOW)).toEqual({ key: 'relHours', count: 2 });
    expect(relativeTime('2026-12-09T12:00:00.000Z', NOW)).toEqual({ key: 'relYesterday' });
    expect(relativeTime('2026-12-07T12:00:00.000Z', NOW)).toEqual({ key: 'relDays', count: 3 });
  });

  it('joins user and assistant text for content search', () => {
    const joined = joinMessageText([
      message('user', 'primero'),
      message('system', 'ignorado'),
      message('assistant', 'segundo'),
    ]);
    expect(joined).toBe('primero \n segundo');
  });

  it('finds the model ref of the last assistant message', () => {
    const ref = { providerId: newEntityId('prv'), modelId: 'm1' };
    const messages = [
      message('assistant', 'una', { modelRef: null }),
      message('user', 'dos'),
      message('assistant', 'tres', { modelRef: ref }),
    ];
    expect(lastAssistantModelRef(messages)).toEqual(ref);
    expect(lastAssistantModelRef([message('user', 'solo')])).toBeNull();
    expect(lastAssistantModelRef([])).toBeNull();
  });
});
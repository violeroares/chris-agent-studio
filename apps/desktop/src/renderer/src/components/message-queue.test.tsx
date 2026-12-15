// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { clearQueue, QUEUE_LIMIT, reconcileQueues, useMessageQueue } from './message-queue';

describe('message queue', () => {
  beforeEach(() => window.localStorage.clear());

  it('keeps the messages of each conversation, in order, across mounts', () => {
    const first = renderHook(() => useMessageQueue('a'));
    act(() => void first.result.current.add('uno', null));
    act(() => void first.result.current.add('dos', 'p'));
    first.unmount();
    expect(renderHook(() => useMessageQueue('b')).result.current.items).toEqual([]);
    const again = renderHook(() => useMessageQueue('a'));
    expect(again.result.current.items.map((item) => item.text)).toEqual(['uno', 'dos']);
    act(() => again.result.current.remove(again.result.current.items[0]!.id));
    expect(again.result.current.items.map((item) => item.text)).toEqual(['dos']);
  });

  it('forgets the queue of a deleted conversation', () => {
    const queue = renderHook(() => useMessageQueue('a'));
    act(() => void queue.result.current.add('uno', null));
    clearQueue('a');
    expect(window.localStorage.getItem('cas.queue.a')).toBeNull();
  });

  it('drops at startup the queues of conversations that are gone, and nothing else', () => {
    for (const thread of ['a', 'gone']) window.localStorage.setItem(`cas.queue.${thread}`, '[]');
    window.localStorage.setItem('cas.other', 'x');
    reconcileQueues(['a', 'b']);
    expect(Object.keys(window.localStorage).sort()).toEqual(['cas.other', 'cas.queue.a']);
  });

  it('keeps the attachments of a row as part of the unit and edits it in place', () => {
    const queue = renderHook(() => useMessageQueue('a'));
    const travel = [{ id: 'att_1', name: 'captura.png', sizeBytes: 3, mimeType: 'image/png' }];
    act(() => void queue.result.current.add('uno', null, travel));
    expect(queue.result.current.items[0]!.attachments).toEqual(travel);
    act(() => queue.result.current.update(queue.result.current.items[0]!.id, { text: 'uno editado' }));
    expect(queue.result.current.items[0]!.text).toBe('uno editado');
    expect(queue.result.current.items[0]!.attachments).toEqual(travel);
    // A damaged attachment list is dropped, never guessed.
    window.localStorage.setItem(
      'cas.queue.a',
      JSON.stringify([{ id: 'x', text: 't', projectId: null, attachments: [{ id: 'att_1', name: 7 }] }]),
    );
    const again = renderHook(() => useMessageQueue('a'));
    expect(again.result.current.items[0]!.attachments).toEqual([]);
  });

  it('refuses past its limit and ignores a damaged store', () => {
    window.localStorage.setItem('cas.queue.a', 'no es json');
    const queue = renderHook(() => useMessageQueue('a'));
    expect(queue.result.current.items).toEqual([]);
    for (let index = 0; index < QUEUE_LIMIT; index += 1) act(() => void queue.result.current.add(String(index), null));
    let added = true;
    act(() => void (added = queue.result.current.add('otro', null)));
    expect(added).toBe(false);
    expect(queue.result.current.items).toHaveLength(QUEUE_LIMIT);
  });
});

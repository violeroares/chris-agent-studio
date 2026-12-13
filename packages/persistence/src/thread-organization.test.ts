import { describe, expect, it } from 'vitest';
import { newEntityId } from '@cas/protocol';
import { createSqlDriver, MessageRepository, migrate, ThreadRepository } from './index';

async function open() {
  const driver = await createSqlDriver({ path: ':memory:' });
  migrate(driver);
  return { threads: new ThreadRepository(driver), messages: new MessageRepository(driver) };
}

const RUN = newEntityId('run');

describe('conversation organization (V2.5 E8)', () => {
  it('pins and archives without removing anything', async () => {
    const { threads } = await open();
    const thread = threads.create({ title: 'A' });
    expect(threads.organize(thread.id, { pinned: true })).toMatchObject({ pinned: true, archived: false });
    expect(threads.organize(thread.id, { archived: true })).toMatchObject({ pinned: true, archived: true });
    expect(threads.list().map((entry) => entry.id)).toContain(thread.id);
  });

  it('keeps track of a title nobody chose, until someone renames', async () => {
    const { threads } = await open();
    const thread = threads.create({ title: 'Nueva conversación', autoTitle: true });
    expect(threads.awaitsTitle(thread.id)).toBe(true);
    threads.rename(thread.id, 'Mío');
    expect(threads.awaitsTitle(thread.id)).toBe(false);
  });

  it('forks up to a message, leaving the original as it was and keeping each answer\'s run', async () => {
    const { threads, messages } = await open();
    const source = threads.create({ title: 'Origen', projectId: null });
    const first = messages.append({ threadId: source.id, role: 'user', text: 'uno' });
    const answer = messages.append({ threadId: source.id, role: 'assistant', text: 'dos', runId: RUN });
    const second = messages.append({ threadId: source.id, role: 'user', text: 'tres' });

    const whole = threads.fork(source.id, { messageId: answer.id, include: true, title: 'Rama' });
    expect(messages.list(whole.id).map((message) => [message.text, message.runId])).toEqual([['uno', null], ['dos', RUN]]);
    const before = threads.fork(source.id, { messageId: second.id, include: false, title: 'Edición' });
    expect(messages.list(before.id).map((message) => message.text)).toEqual(['uno', 'dos']);
    expect(messages.list(source.id).map((message) => message.id)).toEqual([first.id, answer.id, second.id]);
    expect(() => threads.fork(source.id, { messageId: 'msg_missing', include: true, title: 'x' })).toThrow(/not found/);
  });
});

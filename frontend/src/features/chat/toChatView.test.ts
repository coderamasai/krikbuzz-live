import { describe, expect, it } from '@jest/globals';
import { ASHA, chatMessage, chatPage, DEV } from './chat.fixtures';
import { fromLatestPage, withMessages } from './chatLog';
import { formatPostedAt, toChatView } from './toChatView';

const IDLE = { isLoading: false, hasFailed: false };

describe('the messages as the panel shows them', () => {
  it('marks the reader’s own messages', () => {
    const view = toChatView(fromLatestPage(chatPage(1, 2)), DEV.id, IDLE);

    expect(view.entries.map(({ author, isOwn }) => [author, isOwn])).toEqual([
      ['Asha Rao', false],
      ['Dev Malhotra', true],
    ]);
  });

  it('marks nothing as their own for a visitor', () => {
    const view = toChatView(fromLatestPage(chatPage(1, 2)), null, IDLE);

    expect(view.entries.every(({ isOwn }) => !isOwn)).toBe(true);
  });

  it('groups messages that one fan posts close together', () => {
    const at = (minute: number) => `2026-12-22T14:${String(minute).padStart(2, '0')}:00.000Z`;
    const log = withMessages(fromLatestPage(chatPage(1, 0, 0)), [
      chatMessage(1, { user: ASHA, createdAt: at(0) }),
      chatMessage(2, { user: ASHA, createdAt: at(2) }),
      chatMessage(3, { user: DEV, createdAt: at(2) }),
      chatMessage(4, { user: DEV, createdAt: at(10) }),
    ]);

    expect(toChatView(log, null, IDLE).entries.map(({ continues }) => continues)).toEqual([
      false,
      true,
      false,
      false,
    ]);
  });

  it.each([
    [{ isLoading: false, hasFailed: false }, 'available'],
    [{ isLoading: true, hasFailed: false }, 'loading'],
    [{ isLoading: false, hasFailed: true }, 'failed'],
  ] as const)('offers earlier messages: %p is %s', (earlier, state) => {
    expect(toChatView(fromLatestPage(chatPage(51, 100)), null, earlier).earlier).toBe(state);
  });

  it('offers no earlier messages at the start of the chat', () => {
    expect(toChatView(fromLatestPage(chatPage(1, 10)), null, IDLE).earlier).toBe('none');
  });
});

describe('the time of a message', () => {
  const options = { locale: 'en-GB', timeZone: 'UTC' };

  it('is the time alone on the day it was posted', () => {
    const now = new Date('2026-12-22T20:00:00.000Z');

    expect(formatPostedAt('2026-12-22T14:05:00.000Z', { ...options, now })).toBe('14:05');
  });

  it('has the day as well after that', () => {
    const now = new Date('2026-12-23T09:00:00.000Z');

    expect(formatPostedAt('2026-12-22T14:05:00.000Z', { ...options, now })).toBe('22 Dec, 14:05');
  });
});

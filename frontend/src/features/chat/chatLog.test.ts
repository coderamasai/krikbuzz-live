import { describe, expect, it } from '@jest/globals';
import { chatMessage, chatMessages, chatPage } from './chat.fixtures';
import {
  canLoadEarlier,
  combine,
  fromLatestPage,
  hasGap,
  MOST_KEPT,
  withEarlier,
  withMessages,
  type ChatLog,
} from './chatLog';

const sequences = (log: ChatLog) => log.messages.map(({ sequence }) => sequence);

describe('the first page', () => {
  it('knows the chat up to its newest message', () => {
    const log = fromLatestPage(chatPage(51, 100));

    expect(sequences(log)).toEqual(chatMessages(51, 100).map(({ sequence }) => sequence));
    expect(log.through).toBe(100);
    expect(log.hasEarlier).toBe(true);
  });

  it('of an empty chat counts from the number the server gives', () => {
    const log = fromLatestPage(chatPage(1, 0, 0));

    expect(log).toEqual({ messages: [], hasEarlier: false, through: 0 });
  });
});

describe('adding messages', () => {
  const log = fromLatestPage(chatPage(1, 3));

  it('puts them in order and keeps each once', () => {
    const next = withMessages(log, [chatMessage(5), chatMessage(4), chatMessage(3)]);

    expect(sequences(next)).toEqual([1, 2, 3, 4, 5]);
    expect(next.through).toBe(5);
  });

  it('gives back the same log when nothing is new, so nothing is drawn again', () => {
    expect(withMessages(log, [chatMessage(2), chatMessage(3)])).toBe(log);
  });

  it('notices a gap, and closes it when the missing message arrives', () => {
    const withGap = withMessages(log, [chatMessage(6)]);

    expect(withGap.through).toBe(3);
    expect(hasGap(withGap)).toBe(true);

    const closed = withMessages(withGap, [chatMessage(4), chatMessage(5)]);
    expect(closed.through).toBe(6);
    expect(hasGap(closed)).toBe(false);
  });

  it('lets the oldest go beyond the limit, and says that there are earlier ones', () => {
    const full = fromLatestPage(chatPage(1, MOST_KEPT, MOST_KEPT, { hasEarlier: false }));
    const next = withMessages(full, [chatMessage(MOST_KEPT + 1), chatMessage(MOST_KEPT + 2)]);

    expect(next.messages).toHaveLength(MOST_KEPT);
    expect(next.messages[0]!.sequence).toBe(3);
    expect(next.hasEarlier).toBe(true);
    expect(next.through).toBe(MOST_KEPT + 2);
  });
});

describe('putting a request together with live messages', () => {
  it('keeps both, in order', () => {
    const live = withMessages(fromLatestPage(chatPage(1, 3)), [chatMessage(6)]);
    const loaded = withMessages(fromLatestPage(chatPage(1, 3)), chatMessages(4, 5));

    const log = combine(live, loaded);
    expect(sequences(log)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(log.through).toBe(6);
  });

  it('takes "there are earlier messages" from the log that holds the first one', () => {
    const current = withEarlier(fromLatestPage(chatPage(51, 60)), chatPage(41, 50, 60));
    const loaded = withMessages(fromLatestPage(chatPage(51, 60)), [chatMessage(61)]);

    const log = combine(current, loaded);
    expect(log.messages[0]!.sequence).toBe(41);
    expect(log.hasEarlier).toBe(true);
    expect(combine(current, { ...loaded, hasEarlier: false }).hasEarlier).toBe(true);
    expect(combine({ ...current, hasEarlier: false }, loaded).hasEarlier).toBe(false);
  });
});

describe('earlier messages', () => {
  it('go before the others, and say whether there are more', () => {
    const log = withEarlier(fromLatestPage(chatPage(51, 100)), chatPage(1, 50, 100));

    expect(sequences(log)).toEqual(chatMessages(1, 100).map(({ sequence }) => sequence));
    expect(log.hasEarlier).toBe(false);
    expect(canLoadEarlier(log)).toBe(false);
  });

  it('are offered while there are some, until the page holds as many as it keeps', () => {
    expect(canLoadEarlier(fromLatestPage(chatPage(51, 100)))).toBe(true);
    const full = fromLatestPage(chatPage(101, 100 + MOST_KEPT));
    expect(canLoadEarlier(full)).toBe(false);
  });
});

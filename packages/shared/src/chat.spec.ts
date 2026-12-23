import { describe, expect, it } from '@jest/globals';
import {
  CHAT_MESSAGE_MAX_LENGTH,
  CHAT_PAGE_SIZE,
  chatMessageRequestSchema,
  chatQuerySchema,
  idempotencyKeySchema,
} from './chat.js';
import { matchChatPath } from './routes.js';

const textOf = (text: unknown) => chatMessageRequestSchema.safeParse({ text });

describe('chatMessageRequestSchema', () => {
  it('accepts a message and keeps it as it is', () => {
    expect(chatMessageRequestSchema.parse({ text: 'What a fantastic shot!' })).toEqual({
      text: 'What a fantastic shot!',
    });
  });

  it('turns any run of spaces and line breaks into one space', () => {
    expect(chatMessageRequestSchema.parse({ text: '  Six!\n\n\tWhat   a hit  ' }).text).toBe(
      'Six! What a hit',
    );
  });

  it.each([
    ['an empty message', ''],
    ['a message of spaces', '     '],
    ['a message of line breaks and tabs', '\n\t\r\n'],
    ['a message of invisible characters', '\u200b\u200d\ufeff'],
  ])('rejects %s', (_name, text) => {
    expect(textOf(text).success).toBe(false);
  });

  it('accepts the longest message and rejects one character more', () => {
    expect(textOf('a'.repeat(CHAT_MESSAGE_MAX_LENGTH)).success).toBe(true);
    expect(textOf('a'.repeat(CHAT_MESSAGE_MAX_LENGTH + 1)).success).toBe(false);
  });

  it('counts the length after the spaces have been tidied up', () => {
    expect(textOf(` ${'a'.repeat(CHAT_MESSAGE_MAX_LENGTH)}   `).success).toBe(true);
  });

  it('rejects a huge string before working on it', () => {
    expect(textOf(' '.repeat(10_000)).success).toBe(false);
  });

  it.each([
    ['a control character', 'Six\u0007!'],
    ['a direction override', 'Six \u202eti tih'],
  ])('rejects %s', (_name, text) => {
    expect(textOf(text).success).toBe(false);
  });

  it('keeps markup as plain text: it is shown, never run', () => {
    expect(textOf('<img src=x onerror=alert(1)>').data).toEqual({
      text: '<img src=x onerror=alert(1)>',
    });
  });

  it.each([['userId'], ['createdAt'], ['user'], ['sequence']])(
    'rejects a %s chosen by the client',
    (field) => {
      expect(chatMessageRequestSchema.safeParse({ text: 'Hi', [field]: 'x' }).success).toBe(false);
    },
  );

  it.each([undefined, null, 5, ['Hi'], { text: 'Hi' }])('rejects text=%j', (text) => {
    expect(textOf(text).success).toBe(false);
  });
});

describe('chatQuerySchema', () => {
  it('gives the latest page by default', () => {
    expect(chatQuerySchema.parse({})).toEqual({ limit: CHAT_PAGE_SIZE });
  });

  it('reads a cursor in either direction', () => {
    expect(chatQuerySchema.parse({ before: '40', limit: '10' })).toEqual({
      before: 40,
      limit: 10,
    });
    expect(chatQuerySchema.parse({ after: '0' })).toEqual({ after: 0, limit: CHAT_PAGE_SIZE });
  });

  it.each([
    { before: '5', after: '2' },
    { before: '-1' },
    { after: '1.5' },
    { after: 'abc' },
    { limit: '0' },
    { limit: '101' },
    { offset: '10' },
  ])('rejects %j', (query) => {
    expect(chatQuerySchema.safeParse(query).success).toBe(false);
  });
});

describe('idempotencyKeySchema', () => {
  it('accepts a UUID and other plain keys', () => {
    expect(idempotencyKeySchema.safeParse('3f1c2d4e-5b6a-4c7d-8e9f-0a1b2c3d4e5f').success).toBe(
      true,
    );
    expect(idempotencyKeySchema.safeParse('abc_DEF-123').success).toBe(true);
  });

  it.each(['', 'short', 'a'.repeat(65), 'has space1', 'semi;colon'])('rejects "%s"', (key) => {
    expect(idempotencyKeySchema.safeParse(key).success).toBe(false);
  });
});

describe('matchChatPath', () => {
  it('is below the match', () => {
    expect(matchChatPath('demo')).toBe('matches/demo/chat');
  });
});

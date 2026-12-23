import { describe, expect, it } from '@jest/globals';
import { liveMessageSchema, liveQuerySchema } from './live.js';
import { MAX_SEQUENCE, type MatchBall } from './matches.js';

const ball: MatchBall = {
  sequence: 26,
  round: 1,
  innings: 1,
  over: 4,
  ball: 1,
  striker: { id: '00000000-0000-4000-8000-000000000001', name: 'A One' },
  nonStriker: { id: '00000000-0000-4000-8000-000000000002', name: 'A Two' },
  bowler: { id: '00000000-0000-4000-8000-000000000003', name: 'B One' },
  runs: 4,
  runsOffBat: 4,
  extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0 },
  legal: true,
  boundary: true,
  wicket: null,
  commentary: null,
  bowledAt: '2026-12-21T10:00:00.000Z',
};

describe('liveQuerySchema', () => {
  it('reads the match and the last number received', () => {
    expect(liveQuerySchema.parse({ matchId: 'demo', since: '25' })).toEqual({
      matchId: 'demo',
      since: 25,
      include: [],
    });
  });

  it('asks for the whole history without a number', () => {
    expect(liveQuerySchema.parse({ matchId: 'demo' }).since).toBe(0);
  });

  it.each([
    '',
    ' ',
    '-1',
    '1.5',
    '1e3',
    '0x10',
    '25 ',
    'abc',
    String(MAX_SEQUENCE + 1),
    '9'.repeat(30),
  ])('rejects since="%s"', (since) => {
    expect(liveQuerySchema.safeParse({ matchId: 'demo', since }).success).toBe(false);
  });

  it.each([undefined, '', 'Demo', '../users', ['demo', 'other']])(
    'rejects matchId=%s',
    (matchId) => {
      expect(liveQuerySchema.safeParse({ matchId }).success).toBe(false);
    },
  );

  it('reads the topics to include', () => {
    const topics = (include: string) => liveQuerySchema.parse({ matchId: 'demo', include }).include;
    expect(topics('match')).toEqual(['match']);
    expect(topics('predictions')).toEqual(['predictions']);
    expect(topics('match,predictions')).toEqual(['match', 'predictions']);
    expect(topics('match,predictions,chat')).toEqual(['match', 'predictions', 'chat']);
  });

  it.each(['', 'comments', 'match,', 'match, predictions', 'match,comments', 'Chat'])(
    'rejects include="%s"',
    (include) => {
      expect(liveQuerySchema.safeParse({ matchId: 'demo', include }).success).toBe(false);
    },
  );
});

describe('the chat cursor of a live connection', () => {
  it('is a counter of its own, next to the one for balls', () => {
    expect(
      liveQuerySchema.parse({ matchId: 'demo', since: '25', include: 'chat', chatSince: '7' }),
    ).toEqual({ matchId: 'demo', since: 25, include: ['chat'], chatSince: 7 });
  });

  it('is left out to follow only the messages that are stored from now on', () => {
    expect(liveQuerySchema.parse({ matchId: 'demo', include: 'chat' }).chatSince).toBeUndefined();
  });

  it.each(['', '-1', '1.5', 'abc', String(MAX_SEQUENCE + 1)])(
    'rejects chatSince="%s"',
    (chatSince) => {
      expect(liveQuerySchema.safeParse({ matchId: 'demo', chatSince }).success).toBe(false);
    },
  );
});

describe('liveMessageSchema', () => {
  it('accepts a ball exactly as the contract describes it', () => {
    const message = { type: 'ball', seq: 26, matchId: 'demo', ball };
    expect(liveMessageSchema.parse(message)).toEqual(message);
  });

  it('accepts a chat message with its own sequence number', () => {
    const message = {
      type: 'chat:message',
      matchId: 'demo',
      message: {
        id: '00000000-0000-4000-8000-000000000010',
        sequence: 3,
        matchId: 'demo',
        user: { id: '00000000-0000-4000-8000-000000000011', name: 'Asha' },
        text: 'What a fantastic shot!',
        createdAt: '2026-12-21T10:00:00.000Z',
      },
    };
    expect(liveMessageSchema.parse(message)).toEqual(message);
  });

  it('rejects unknown messages and a ball without its number', () => {
    expect(liveMessageSchema.safeParse({ type: 'chat', matchId: 'demo' }).success).toBe(false);
    expect(liveMessageSchema.safeParse({ type: 'ball', matchId: 'demo', ball }).success).toBe(
      false,
    );
  });
});

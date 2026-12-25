import { afterEach, describe, expect, it } from '@jest/globals';
import { apiMatch, apiScorecard, AWAY, HOME, inningsId } from '../matches/matches.fixtures';
import {
  OFFLINE_SCORECARDS_KEY,
  readOfflineScorecard,
  saveOfflineScorecard,
  toOfflineScorecard,
} from './offlineScorecards';

const SAVED_AT = new Date('2026-12-25T10:15:00.000Z');

/** The chase after this many balls: the side batting first made 150. */
function chase(balls: number) {
  const first = apiScorecard(120, {
    id: inningsId(1),
    number: 1,
    runs: 150,
    wickets: 6,
    legalBalls: 120,
    overs: '20.0',
    closed: true,
  });
  const second = apiScorecard(balls, {
    id: inningsId(2),
    number: 2,
    battingTeamId: AWAY.id,
    runs: 40,
    wickets: 1,
    legalBalls: 30,
    overs: '5.0',
    runRate: 8,
    target: 151,
  });
  return apiMatch(120 + balls, { scorecards: [first, second] });
}

afterEach(() => localStorage.clear());

describe('toOfflineScorecard', () => {
  it('keeps the public facts of the score: match, status, innings, score, overs and rate', () => {
    const match = apiMatch(9);
    const innings = match.innings[0]!;
    const card = toOfflineScorecard(match, SAVED_AT);

    expect(card).toEqual({
      matchId: 'demo',
      savedAt: SAVED_AT.toISOString(),
      lastSequence: 9,
      competition: 'Simulated match',
      home: HOME.name,
      away: AWAY.name,
      status: 'live',
      result: null,
      innings: {
        number: 1,
        battingTeam: HOME.name,
        runs: innings.runs,
        wickets: innings.wickets,
        overs: '1.3',
        runRate: innings.runRate,
        target: null,
        runsRequired: null,
        ballsRemaining: null,
      },
    });
  });

  it('works out the runs required and the balls left in a chase', () => {
    const card = toOfflineScorecard(chase(30), SAVED_AT);

    expect(card.innings).toMatchObject({
      number: 2,
      battingTeam: AWAY.name,
      runs: 40,
      wickets: 1,
      target: 151,
      runsRequired: 111,
      ballsRemaining: 90,
    });
  });

  it('has no innings before the first ball', () => {
    expect(toOfflineScorecard(apiMatch(0), SAVED_AT).innings).toBeNull();
  });

  it('keeps nothing but those facts', () => {
    const card = toOfflineScorecard(
      { ...apiMatch(9), ...{ email: 'asha@example.com', token: 'secret' } },
      SAVED_AT,
    );

    expect(JSON.stringify(card)).not.toMatch(/asha@example\.com|secret|batting"|bowling/);
  });
});

describe('saved scorecards', () => {
  it('reads back what was saved, for the match or as the one saved last', () => {
    const card = toOfflineScorecard(apiMatch(9), SAVED_AT);

    expect(saveOfflineScorecard(card)).toBe(true);

    expect(readOfflineScorecard('demo')).toEqual(card);
    expect(readOfflineScorecard()).toEqual(card);
    expect(readOfflineScorecard('another-match')).toBeNull();
  });

  it('never replaces a newer score with an older one', () => {
    const newer = toOfflineScorecard(apiMatch(12), SAVED_AT);
    const older = toOfflineScorecard(apiMatch(9), new Date(SAVED_AT.getTime() + 1_000));
    saveOfflineScorecard(newer);

    expect(saveOfflineScorecard(older)).toBe(false);

    expect(readOfflineScorecard('demo')?.lastSequence).toBe(12);
  });

  it('replaces an older score with a newer one', () => {
    saveOfflineScorecard(toOfflineScorecard(apiMatch(9), SAVED_AT));
    const later = new Date(SAVED_AT.getTime() + 5_000);

    saveOfflineScorecard(toOfflineScorecard(apiMatch(14), later));

    expect(readOfflineScorecard('demo')).toMatchObject({
      lastSequence: 14,
      savedAt: later.toISOString(),
    });
  });

  it('keeps the newest three matches', () => {
    for (const [index, id] of ['one', 'two', 'three', 'four'].entries()) {
      saveOfflineScorecard(
        toOfflineScorecard({ ...apiMatch(9), id }, new Date(SAVED_AT.getTime() + index * 1_000)),
      );
    }

    expect(readOfflineScorecard('one')).toBeNull();
    expect(readOfflineScorecard()?.matchId).toBe('four');
    const saved = JSON.parse(localStorage.getItem(OFFLINE_SCORECARDS_KEY)!) as object;
    expect(Object.keys(saved)).toHaveLength(3);
  });

  it('treats anything unreadable as nothing saved', () => {
    localStorage.setItem(OFFLINE_SCORECARDS_KEY, '{not json');
    expect(readOfflineScorecard()).toBeNull();

    localStorage.setItem(OFFLINE_SCORECARDS_KEY, JSON.stringify({ demo: { matchId: 'demo' } }));
    expect(readOfflineScorecard('demo')).toBeNull();
  });
});

import { describe, expect, it } from '@jest/globals';
import { sampleDetail } from '../../preview/sampleMatches';
import type { MatchDetail } from '../matches/types';
import { suggestionsFor } from './suggestions';

describe('suggestionsFor', () => {
  it('suggests nothing before the first ball', () => {
    expect(suggestionsFor({ ...sampleDetail, innings: null })).toEqual([]);
    expect(suggestionsFor(undefined)).toEqual([]);
  });

  it('suggests what the scorecard of a chase can answer', () => {
    const innings = sampleDetail.innings!;
    const detail: MatchDetail = {
      summary: { ...sampleDetail.summary, status: 'live' },
      innings: { ...innings, target: 187 },
    };
    const team = detail.summary.sides[innings.battingSide].team.name;

    expect(suggestionsFor(detail)).toEqual([
      'What is the current score?',
      'Who is the top scorer?',
      'Who has taken the most wickets?',
      `How many runs do ${team} need?`,
      'What is the required run rate?',
    ]);
  });

  it('leaves out leaders that do not exist yet', () => {
    const innings = sampleDetail.innings!;
    const detail: MatchDetail = {
      summary: { ...sampleDetail.summary, status: 'live' },
      innings: {
        ...innings,
        target: undefined,
        extras: 0,
        batting: innings.batting.map((row) => ({ ...row, runs: 0 })),
        bowling: innings.bowling.map((row) => ({ ...row, wickets: 0 })),
      },
    };

    expect(suggestionsFor(detail)).toEqual([
      'What is the current score?',
      'What is the run rate?',
      'Give me a short summary of the match so far.',
    ]);
  });
});

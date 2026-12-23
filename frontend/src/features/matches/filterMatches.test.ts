import { describe, expect, it } from '@jest/globals';
import { filterMatches, parseFilters } from './filterMatches';
import type { MatchSummary } from './types';

function match(id: string, changes: Partial<MatchSummary> = {}): MatchSummary {
  return {
    id,
    status: 'upcoming',
    format: 't20',
    competition: 'City Cup',
    venue: 'North Ground',
    startsAt: '2030-01-01T10:00:00Z',
    sides: [
      { team: { name: 'Alpha Town', code: 'ALP' }, innings: [] },
      { team: { name: 'Bravo County', code: 'BRV' }, innings: [] },
    ],
    ...changes,
  };
}

const list = (matches: MatchSummary[], query: string) =>
  filterMatches(matches, parseFilters(new URLSearchParams(query))).map(({ id }) => id);

describe('parseFilters', () => {
  it('starts on live matches in time order', () => {
    expect(parseFilters(new URLSearchParams())).toEqual({
      status: 'live',
      search: '',
      competition: '',
      format: '',
      sort: 'time',
    });
  });

  it('ignores values it does not know', () => {
    expect(
      parseFilters(new URLSearchParams('status=postponed&format=t10&sort=price')),
    ).toMatchObject({ status: 'live', format: '', sort: 'time' });
  });
});

describe('filterMatches', () => {
  it('keeps the chosen status, competition and format', () => {
    const matches = [
      match('a'),
      match('live', { status: 'live' }),
      match('league', { competition: 'City League' }),
      match('test', { format: 'test' }),
    ];

    expect(list(matches, 'status=upcoming&competition=City Cup&format=t20')).toEqual(['a']);
    expect(list(matches, '')).toEqual(['live']);
  });

  it.each(['bravo', 'ALP', '  county   alpha ', 'north ground', 'city'])(
    'finds a match by "%s"',
    (search) => {
      expect(list([match('a')], `status=upcoming&search=${search}`)).toEqual(['a']);
    },
  );

  it('needs every search word to match', () => {
    expect(list([match('a')], 'status=upcoming&search=alpha charlie')).toEqual([]);
  });

  it('shows the next fixture first, but the latest result first', () => {
    const early = { startsAt: '2030-01-01T10:00:00Z' };
    const late = { startsAt: '2030-01-05T10:00:00Z' };

    expect(list([match('late', late), match('early', early)], 'status=upcoming')).toEqual([
      'early',
      'late',
    ]);
    expect(
      list(
        [
          match('early', { ...early, status: 'completed' }),
          match('late', { ...late, status: 'completed' }),
        ],
        'status=completed',
      ),
    ).toEqual(['late', 'early']);
  });

  it('sorts by team without changing the list it was given', () => {
    const zulu = match('zulu', {
      sides: [
        { team: { name: 'Zulu Park', code: 'ZUL' }, innings: [] },
        { team: { name: 'Bravo County', code: 'BRV' }, innings: [] },
      ],
      startsAt: '2029-01-01T10:00:00Z',
    });
    const matches = [zulu, match('alpha')];

    expect(list(matches, 'status=upcoming&sort=team')).toEqual(['alpha', 'zulu']);
    expect(matches[0]).toBe(zulu);
  });
});

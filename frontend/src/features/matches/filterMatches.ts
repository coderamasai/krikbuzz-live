import {
  MATCH_FORMATS,
  MATCH_STATUSES,
  type MatchFormat,
  type MatchStatus,
  type MatchSummary,
} from './types';

export const SORT_ORDERS = ['time', 'team'] as const;
export type SortOrder = (typeof SORT_ORDERS)[number];

export interface MatchFilters {
  status: MatchStatus;
  search: string;
  /** Empty means every competition. */
  competition: string;
  format: MatchFormat | '';
  sort: SortOrder;
}

const oneOf = <T extends string, F>(options: readonly T[], value: string | null, fallback: F) =>
  options.find((option) => option === value) ?? fallback;

/** Reads filters from the address bar, and ignores values it does not know. */
export function parseFilters(params: URLSearchParams): MatchFilters {
  return {
    status: oneOf(MATCH_STATUSES, params.get('status'), 'live'),
    search: params.get('search') ?? '',
    competition: params.get('competition') ?? '',
    format: oneOf(MATCH_FORMATS, params.get('format'), ''),
    sort: oneOf(SORT_ORDERS, params.get('sort'), 'time'),
  };
}

/** Matches without a start time come after the others. */
const startTime = ({ startsAt }: MatchSummary) =>
  startsAt === null ? Number.MAX_SAFE_INTEGER : Date.parse(startsAt);

export function filterMatches(matches: MatchSummary[], filters: MatchFilters): MatchSummary[] {
  const words = filters.search.toLowerCase().split(/\s+/).filter(Boolean);
  const firstTeam = (match: MatchSummary) => match.sides[0].team.name;
  // The next match first, but the latest result first.
  const direction = filters.status === 'completed' ? -1 : 1;

  return matches
    .filter((match) => {
      const text = [
        match.competition,
        match.venue,
        ...match.sides.flatMap(({ team }) => [team.name, team.code]),
      ]
        .join(' ')
        .toLowerCase();
      return (
        match.status === filters.status &&
        (filters.competition === '' || match.competition === filters.competition) &&
        (filters.format === '' || match.format === filters.format) &&
        words.every((word) => text.includes(word))
      );
    })
    .sort((a, b) =>
      filters.sort === 'team'
        ? firstTeam(a).localeCompare(firstTeam(b))
        : direction * (startTime(a) - startTime(b)),
    );
}

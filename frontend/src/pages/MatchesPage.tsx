import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import InputAdornment from '@mui/material/InputAdornment';
import MenuItem from '@mui/material/MenuItem';
import Tab from '@mui/material/Tab';
import Tabs from '@mui/material/Tabs';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { CalendarSearch, Search } from 'lucide-react';
import { useSearchParams } from 'react-router';
import { EmptyState } from '../components/EmptyState';
import { ErrorState } from '../components/ErrorState';
import { toLoadable, type Loadable } from '../components/loadable';
import { LoadingSkeleton } from '../components/LoadingSkeleton';
import { OutdatedNotice } from '../components/OutdatedNotice';
import { PageContainer } from '../components/PageContainer';
import { PageHeader } from '../components/PageHeader';
import { ConnectionStatus } from '../features/matches/ConnectionStatus';
import {
  filterMatches,
  parseFilters,
  type MatchFilters,
  type SortOrder,
} from '../features/matches/filterMatches';
import { FORMAT_LABEL } from '../features/matches/format';
import { MatchCard } from '../features/matches/MatchCard';
import {
  MATCH_FORMATS,
  MATCH_STATUSES,
  type MatchStatus,
  type MatchSummary,
} from '../features/matches/types';
import type { Connection } from '../features/matches/useLiveFeeds';
import { useMatches } from '../features/matches/useMatches';

const TAB_LABEL: Record<MatchStatus, string> = {
  live: 'Live',
  upcoming: 'Upcoming',
  completed: 'Completed',
};

const NONE_YET: Record<MatchStatus, { title: string; description: string }> = {
  live: {
    title: 'No match is live',
    description: 'Matches in play will be listed here, with scores that update ball by ball.',
  },
  upcoming: {
    title: 'No fixtures yet',
    description: 'Scheduled matches will be listed here with their start times.',
  },
  completed: {
    title: 'No results yet',
    description: 'Completed matches will be listed here with their final scores.',
  },
};

const SORT_LABEL: Record<SortOrder, string> = { time: 'Start time', team: 'Team name' };

export function MatchesPage() {
  const query = useMatches();
  return (
    <MatchesView state={toLoadable(query, (matches) => matches)} connection={query.connection} />
  );
}

interface MatchesViewProps {
  state: Loadable<MatchSummary[]>;
  connection?: Connection | null;
}

export function MatchesView({ state, connection }: MatchesViewProps) {
  const [searchParams, setSearchParams] = useSearchParams();
  const filters = parseFilters(searchParams);
  const matches = state.status === 'ready' ? state.data : [];
  const { status } = filters;
  const inTab = matches.filter((match) => match.status === status);
  const shown = filterMatches(matches, filters);

  /** Filters live in the address, so a filtered list can be shared or reloaded. */
  const update = (changes: Partial<MatchFilters>) => {
    setSearchParams(
      (current) => {
        const next = new URLSearchParams(current);
        for (const [name, value] of Object.entries(changes)) {
          if (value) next.set(name, value);
          else next.delete(name);
        }
        return next;
      },
      // Without flushSync the search box would lag behind fast typing.
      { replace: true, preventScrollReset: true, flushSync: true },
    );
  };

  return (
    <PageContainer>
      <title>Matches | Krikbuzz Live</title>
      <PageHeader
        title="Matches"
        description="Every match in one list: in play, on the way and in the books."
        aside={connection && <ConnectionStatus connection={connection} />}
      />

      <Box sx={{ borderBottom: 1, borderColor: 'divider' }}>
        <Tabs
          value={status}
          onChange={(_event, value: MatchStatus) => update({ status: value })}
          aria-label="Match status"
          variant="scrollable"
          scrollButtons={false}
        >
          {MATCH_STATUSES.map((value) => {
            const count = matches.filter((match) => match.status === value).length;
            return (
              <Tab
                key={value}
                value={value}
                id={`tab-${value}`}
                aria-controls="match-list"
                label={
                  state.status === 'ready' ? `${TAB_LABEL[value]} (${count})` : TAB_LABEL[value]
                }
              />
            );
          })}
        </Tabs>
      </Box>

      <Filters
        filters={filters}
        competitions={[...new Set(matches.map(({ competition }) => competition))].sort()}
        onChange={update}
      />

      <Box role="tabpanel" id="match-list" aria-labelledby={`tab-${status}`}>
        {state.status === 'ready' && state.isOutdated && (
          <Box sx={{ pb: 3 }}>
            <OutdatedNotice />
          </Box>
        )}
        {state.status === 'loading' && (
          <LoadingSkeleton variant="cards" label="matches" count={6} />
        )}
        {state.status === 'error' && (
          <ErrorState
            title="Matches couldn’t be loaded"
            description="Check your connection and try again."
            onRetry={state.onRetry}
          />
        )}
        {state.status === 'ready' && shown.length > 0 && (
          <Box
            component="ul"
            sx={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 340px), 1fr))',
              gap: 2,
              listStyle: 'none',
              m: 0,
              p: 0,
            }}
          >
            {shown.map((match) => (
              <li key={match.id}>
                <MatchCard match={match} to={`/matches/${match.id}`} />
              </li>
            ))}
          </Box>
        )}
        {state.status === 'ready' && shown.length === 0 && (
          <EmptyState
            variant="page"
            icon={CalendarSearch}
            {...(inTab.length === 0
              ? NONE_YET[status]
              : {
                  title: 'No match fits these filters',
                  description: 'Try another team, competition or format.',
                  action: (
                    <Button
                      variant="outlined"
                      onClick={() => update({ search: '', competition: '', format: '' })}
                    >
                      Clear filters
                    </Button>
                  ),
                })}
          />
        )}
      </Box>
    </PageContainer>
  );
}

interface FiltersProps {
  filters: MatchFilters;
  competitions: string[];
  onChange: (changes: Partial<MatchFilters>) => void;
}

function Filters({ filters, competitions, onChange }: FiltersProps) {
  const selects = [
    {
      name: 'competition',
      label: 'Competition',
      value: competitions.includes(filters.competition) ? filters.competition : '',
      options: [
        ['', 'All competitions'],
        ...competitions.map((competition) => [competition, competition]),
      ],
    },
    {
      name: 'format',
      label: 'Format',
      value: filters.format,
      options: [
        ['', 'All formats'],
        ...MATCH_FORMATS.map((format) => [format, FORMAT_LABEL[format]]),
      ],
    },
    { name: 'sort', label: 'Sort by', value: filters.sort, options: Object.entries(SORT_LABEL) },
  ];

  return (
    <Box
      role="search"
      aria-label="Filter matches"
      sx={{
        display: 'grid',
        gridTemplateColumns: {
          xs: 'repeat(2, minmax(0, 1fr))',
          md: 'minmax(0, 2fr) minmax(0, 1.4fr) minmax(0, 1fr) minmax(0, 1fr)',
        },
        gap: 1.5,
        py: 3,
        '& > :nth-of-type(-n + 2)': { gridColumn: { xs: '1 / -1', md: 'auto' } },
      }}
    >
      <TextField
        id="match-search"
        type="search"
        label="Search teams, venues and competitions"
        value={filters.search}
        onChange={(event) => onChange({ search: event.target.value })}
        slotProps={{
          input: {
            endAdornment: (
              <InputAdornment position="end">
                <Search size={20} aria-hidden />
              </InputAdornment>
            ),
          },
        }}
      />
      {selects.map(({ name, label, value, options }) => (
        <TextField
          select
          key={name}
          id={`match-${name}`}
          label={label}
          value={value}
          onChange={(event) => onChange({ [name]: event.target.value })}
          slotProps={{ inputLabel: { shrink: true }, select: { displayEmpty: true } }}
        >
          {options.map(([optionValue, optionLabel]) => (
            <MenuItem key={optionValue} value={optionValue}>
              <Typography component="span" noWrap>
                {optionLabel}
              </Typography>
            </MenuItem>
          ))}
        </TextField>
      ))}
    </Box>
  );
}

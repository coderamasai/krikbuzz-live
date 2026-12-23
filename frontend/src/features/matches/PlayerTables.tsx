import Box from '@mui/material/Box';
import type { ReactNode } from 'react';
import { color } from '../../theme/tokens';
import { formatOvers, formatRate } from './format';
import { PlayerStatRow } from './PlayerStatRow';
import type { BatterRow, BowlerRow } from './types';

interface PlayerTableProps {
  label: string;
  player: string;
  /** Short heading and its full meaning. */
  columns: [string, string][];
  children: ReactNode;
}

function PlayerTable({ label, player, columns, children }: PlayerTableProps) {
  return (
    <Box
      component="table"
      aria-label={label}
      sx={{
        width: '100%',
        borderCollapse: 'collapse',
        fontVariantNumeric: 'tabular-nums',
        fontSize: '0.9375rem',
        '& th, & td': {
          py: 1.5,
          px: { xs: 0.75, sm: 1.25 },
          textAlign: 'right',
          verticalAlign: 'top',
        },
        '& th:first-of-type': { pl: 0, textAlign: 'left' },
        '& td:last-of-type, & thead th:last-of-type': { pr: 0 },
        '& thead th': { typography: 'label', color: 'text.secondary', py: 1.25 },
        '& thead abbr': { textDecoration: 'none' },
        '& tbody tr': { borderTop: `1px solid ${color.line}` },
      }}
    >
      <thead>
        <tr>
          <th scope="col">{player}</th>
          {columns.map(([short, long]) => (
            <th key={short} scope="col">
              <abbr title={long}>{short}</abbr>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>{children}</tbody>
    </Box>
  );
}

const BATTING_COLUMNS: [string, string][] = [
  ['R', 'Runs'],
  ['B', 'Balls faced'],
  ['4s', 'Fours'],
  ['6s', 'Sixes'],
  ['SR', 'Strike rate'],
];

export function BattingTable({ rows }: { rows: BatterRow[] }) {
  return (
    <PlayerTable label="Batting" player="Batter" columns={BATTING_COLUMNS}>
      {rows.map(({ name, status, runs, balls, fours, sixes, onStrike }) => (
        <PlayerStatRow
          key={name}
          name={name}
          detail={status}
          values={[runs, balls, fours, sixes, formatRate(runs, balls, 100)]}
          keyValue={0}
          activeLabel={onStrike ? 'on strike' : undefined}
        />
      ))}
    </PlayerTable>
  );
}

const BOWLING_COLUMNS: [string, string][] = [
  ['O', 'Overs'],
  ['M', 'Maidens'],
  ['R', 'Runs conceded'],
  ['W', 'Wickets'],
  ['Econ', 'Economy rate'],
];

export function BowlingTable({ rows }: { rows: BowlerRow[] }) {
  return (
    <PlayerTable label="Bowling" player="Bowler" columns={BOWLING_COLUMNS}>
      {rows.map(({ name, balls, maidens, runs, wickets, isBowling }) => (
        <PlayerStatRow
          key={name}
          name={name}
          values={[
            balls % 6 === 0 ? balls / 6 : formatOvers(balls),
            maidens,
            runs,
            wickets,
            formatRate(runs, balls),
          ]}
          keyValue={3}
          activeLabel={isBowling ? 'bowling now' : undefined}
        />
      ))}
    </PlayerTable>
  );
}

import Box from '@mui/material/Box';
import { color, font, radius } from '../../theme/tokens';
import type { LeaderboardData, LeaderboardRow } from './types';

/** The best players, and the user's own place below them if it is not among them. */
export function LeaderboardTable({ rows, own }: Omit<LeaderboardData, 'total'>) {
  const isListed = rows.some(({ id }) => id === own?.id);
  return (
    <Box
      component="table"
      aria-label="Leaderboard"
      sx={{
        width: '100%',
        borderCollapse: 'separate',
        borderSpacing: 0,
        fontVariantNumeric: 'tabular-nums',
        '& th, & td': { py: 1.75, px: 1.25, textAlign: 'right' },
        '& thead th': { typography: 'label', color: 'text.secondary', py: 1.25 },
        '& .start': { textAlign: 'left' },
        '& tbody th, & tbody td': { borderTop: `1px solid ${color.line}` },
        '& tr[aria-current] > *': { bgcolor: color.limeWash },
        '& tr[aria-current] > td:first-of-type': {
          borderRadius: `${radius.control} 0 0 ${radius.control}`,
        },
        '& tr[aria-current] > :last-child': {
          borderRadius: `0 ${radius.control} ${radius.control} 0`,
        },
      }}
    >
      <thead>
        <tr>
          <th scope="col" className="start">
            Rank
          </th>
          <th scope="col" className="start">
            Player
          </th>
          <th scope="col">Correct</th>
          <th scope="col">Points</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <PlayerRow key={row.id} row={row} isOwn={row.id === own?.id} />
        ))}
      </tbody>
      {own && !isListed && (
        <tbody>
          <PlayerRow row={own} isOwn />
        </tbody>
      )}
    </Box>
  );
}

function PlayerRow({ row, isOwn }: { row: LeaderboardRow; isOwn: boolean }) {
  const { rank, name, totalPoints, correctPredictions, totalPredictions } = row;
  return (
    <tr aria-current={isOwn ? 'true' : undefined}>
      <Box
        component="td"
        className="start"
        sx={{
          width: 60,
          fontFamily: font.display,
          fontWeight: 760,
          fontSize: rank <= 3 ? '1.375rem' : '1rem',
          color: rank <= 3 ? 'primary.main' : 'text.secondary',
        }}
      >
        {rank}
      </Box>
      <Box
        component="th"
        scope="row"
        className="start"
        sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}
      >
        {name}
        {isOwn && ' (you)'}
      </Box>
      <Box component="td" sx={{ color: 'text.secondary', whiteSpace: 'nowrap' }}>
        {correctPredictions} of {totalPredictions}
      </Box>
      <Box component="td" sx={{ fontWeight: 700 }}>
        {totalPoints}
      </Box>
    </tr>
  );
}

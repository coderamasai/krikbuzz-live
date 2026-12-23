import Box from '@mui/material/Box';
import { StatCard } from '../../components/StatCard';
import { plural } from '../matches/format';
import type { LeaderboardData } from './types';

/** Where the user stands, at a glance. */
export function OwnStanding({ own, total }: Pick<LeaderboardData, 'own' | 'total'>) {
  if (!own) return null;
  return (
    <Box
      component="dl"
      aria-label="Your ranking"
      sx={{
        display: 'grid',
        gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
        gap: 2,
        m: 0,
        py: 2.5,
        px: 1.25,
      }}
    >
      <StatCard label="Your rank" value={`#${own.rank}`} detail={`of ${plural(total, 'player')}`} />
      <StatCard
        label="Points"
        value={String(own.totalPoints)}
        detail={`from ${plural(own.totalPredictions, 'call')}`}
      />
      <StatCard
        label="Correct"
        value={String(own.correctPredictions)}
        detail={`of ${own.totalPredictions}`}
      />
    </Box>
  );
}

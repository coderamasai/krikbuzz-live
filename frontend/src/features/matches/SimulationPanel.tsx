import type { MatchSummary as ApiMatch } from '@krikbuzz/shared';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Typography from '@mui/material/Typography';
import { Cpu, Pause, Play } from 'lucide-react';
import { color, radius } from '../../theme/tokens';
import { useSession } from '../session/useSession';
import { useSimulator } from './useMatches';

interface SimulationPanelProps {
  matchId: string;
  simulation: NonNullable<ApiMatch['simulation']>;
}

/** Tells everybody that the match is not real, and lets administrators start and stop it. */
export function SimulationPanel({ matchId, simulation }: SimulationPanelProps) {
  const session = useSession();
  const simulator = useSimulator(matchId);
  // Only hides a button that would not work. The API checks the role itself.
  const isAdmin = session.status === 'signedIn' && session.user.role === 'admin';
  const { running, previousResult } = simulation;

  return (
    <Box
      component="section"
      aria-label="About this match"
      sx={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: 2,
        mt: { xs: 3, md: 4 },
        p: 2.5,
        borderRadius: radius.surface,
        border: `1px solid ${color.line}`,
        bgcolor: 'background.paper',
      }}
    >
      <Box component={Cpu} aria-hidden size={24} strokeWidth={1.75} sx={{ flexShrink: 0 }} />
      <Box sx={{ flex: '1 1 260px' }}>
        <Typography variant="h3" component="p">
          {running ? 'This match is simulated' : 'This match is simulated, and paused'}
        </Typography>
        <Typography variant="body2" sx={{ color: 'text.secondary' }}>
          Our server plays it ball by ball. The teams and players are invented.
          {previousResult && ` The last game: ${previousResult}.`}
        </Typography>
        {simulator.isError && (
          <Typography variant="body2" role="alert" sx={{ mt: 0.5, color: 'error.main' }}>
            That didn’t work. Check that you are still logged in as an administrator, and try again.
          </Typography>
        )}
      </Box>
      {isAdmin && (
        <Button
          variant={running ? 'outlined' : 'contained'}
          startIcon={running ? <Pause size={18} /> : <Play size={18} />}
          loading={simulator.isPending}
          loadingPosition="start"
          onClick={() => simulator.mutate(running ? 'stop' : 'start')}
        >
          {running ? 'Pause simulation' : 'Start simulation'}
        </Button>
      )}
    </Box>
  );
}

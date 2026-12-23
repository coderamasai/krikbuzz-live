import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import { Link } from 'react-router';
import { color, motion, radius, shadow } from '../../theme/tokens';
import { FORMAT_LABEL, formatStart } from './format';
import { MatchLiveIndicator } from './LiveIndicator';
import { ScoreDisplay } from './ScoreDisplay';
import { TeamIdentity } from './TeamIdentity';
import type { MatchSummary } from './types';

interface MatchCardProps {
  match: MatchSummary;
  /** Where the card leads. */
  to: string;
  /** `card` stands alone in a grid; `row` belongs to a ruled list. */
  variant?: 'card' | 'row';
}

export function MatchCard({ match, to, variant = 'card' }: MatchCardProps) {
  const start = match.startsAt === null ? null : formatStart(match.startsAt);

  return (
    <Box
      component="article"
      sx={{
        position: 'relative',
        display: 'flex',
        flexDirection: 'column',
        gap: 2,
        transition: `background-color ${motion.quick}, border-color ${motion.quick}`,
        ...(variant === 'card'
          ? {
              p: 2.5,
              height: '100%',
              borderRadius: radius.surface,
              border: `1px solid ${color.line}`,
              bgcolor: 'background.paper',
              boxShadow: shadow.raised,
              '&:hover': { borderColor: color.lineStrong, bgcolor: color.raised },
            }
          : {
              py: 2.5,
              px: 1.5,
              mx: -1.5,
              borderRadius: radius.control,
              '&:hover': { bgcolor: color.hover },
            }),
      }}
    >
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 1.5,
          minHeight: 28,
          typography: 'label',
          color: 'text.secondary',
        }}
      >
        <span>
          {match.competition}, {FORMAT_LABEL[match.format]}
        </span>
        {match.status === 'live' && <MatchLiveIndicator match={match} />}
        {match.status !== 'live' && start === null && <span>Not started yet</span>}
        {match.status !== 'live' && start !== null && (
          <Box component="time" dateTime={match.startsAt ?? ''} sx={{ whiteSpace: 'nowrap' }}>
            {match.status === 'upcoming' ? `${start.day}, ${start.time}` : start.day}
          </Box>
        )}
      </Box>

      {/* One link for the whole card: its hit area is stretched over the article. */}
      <Box
        component={Link}
        to={to}
        sx={{
          display: 'grid',
          gap: 1.25,
          color: 'inherit',
          textDecoration: 'none',
          '&::after': { content: '""', position: 'absolute', inset: 0, borderRadius: 'inherit' },
          '&:focus-visible': { outline: 'none' },
          '&:focus-visible::after': { outline: `2px solid ${color.lime}`, outlineOffset: 2 },
        }}
      >
        {match.sides.map(({ team, innings }) => (
          <Box
            key={team.code}
            sx={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 2,
            }}
          >
            <TeamIdentity team={team} />
            {match.status !== 'upcoming' && <ScoreDisplay innings={innings} />}
          </Box>
        ))}
      </Box>

      <Typography variant="body2" sx={{ mt: 'auto', color: 'text.secondary' }}>
        {match.note ?? match.venue}
      </Typography>
    </Box>
  );
}

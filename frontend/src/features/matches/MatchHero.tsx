import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Typography from '@mui/material/Typography';
import { ArrowRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { HeroBackdrop } from '../../components/HeroBackdrop';
import { color, layout } from '../../theme/tokens';
import { ConnectionStatus } from './ConnectionStatus';
import { FORMAT_LABEL, formatStart } from './format';
import { LiveIndicator, MatchLiveIndicator } from './LiveIndicator';
import { ScoreDisplay } from './ScoreDisplay';
import { TeamIdentity } from './TeamIdentity';
import type { MatchSummary } from './types';
import type { Connection } from './useLiveFeeds';

interface MatchHeroProps {
  /** The page's heading. */
  title: string;
  match: MatchSummary | null;
  /** Where the featured match leads. Leave out on that match's own page. */
  to?: string;
  /** Left out if the match is not followed live. */
  connection?: Connection | null;
  /** Shown in place of a match when there is none. */
  fallback?: ReactNode;
  /** The scores are the last ones known and are not being updated, so nothing says live. */
  isOutdated?: boolean;
}

export function MatchHero({
  title,
  match,
  to,
  connection,
  fallback,
  isOutdated = false,
}: MatchHeroProps) {
  return (
    <Box
      sx={{
        position: 'relative',
        borderBottom: 1,
        borderColor: 'divider',
        background: `linear-gradient(100deg, ${color.midnight} 35%, ${color.surface})`,
      }}
    >
      <HeroBackdrop behindText={match !== null} />
      <Box
        sx={{
          position: 'relative',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: { xs: 'flex-end', md: 'center' },
          maxWidth: layout.contentWidth,
          minHeight: match ? { md: 460 } : { xs: 540, md: 'clamp(480px, 66vh, 640px)' },
          mx: 'auto',
          px: { xs: 2, sm: 3, lg: 5 },
          py: { xs: 4, md: 7 },
        }}
      >
        {match ? (
          <FeaturedMatch
            title={title}
            match={match}
            to={to}
            connection={connection}
            isOutdated={isOutdated}
          />
        ) : (
          fallback
        )}
      </Box>
    </Box>
  );
}

function FeaturedMatch({
  title,
  match,
  to,
  connection,
  isOutdated,
}: Omit<MatchHeroProps, 'match' | 'fallback'> & { match: MatchSummary }) {
  const start = match.startsAt === null ? null : formatStart(match.startsAt);

  return (
    <Box sx={{ maxWidth: 760 }}>
      <Typography component="h1" variant="h3" sx={{ color: 'text.secondary' }}>
        {title}
      </Typography>
      <Box
        sx={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          columnGap: 2,
          rowGap: 1,
          mt: 1.5,
          mb: { xs: 3, md: 4 },
        }}
      >
        {match.status === 'live' &&
          (isOutdated ? (
            <LiveIndicator isLive={false} label="Not updating" />
          ) : (
            <MatchLiveIndicator match={match} />
          ))}
        <Typography variant="body2">
          {match.competition}, {FORMAT_LABEL[match.format]}, {match.venue}
        </Typography>
        {connection && <ConnectionStatus connection={connection} />}
      </Box>

      <Box sx={{ display: 'grid', gap: { xs: 2.5, md: 3 } }}>
        {match.sides.map(({ team, innings }, index) => {
          const isWaiting = match.battingSide !== undefined && index !== match.battingSide;
          return (
            <Box
              key={team.code}
              sx={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                columnGap: 3,
                rowGap: 1,
              }}
            >
              <TeamIdentity team={team} size="large" muted={isWaiting} />
              {match.status !== 'upcoming' && (
                <ScoreDisplay
                  innings={innings}
                  size={isWaiting ? 'medium' : 'large'}
                  muted={isWaiting}
                />
              )}
            </Box>
          );
        })}
      </Box>

      <Box
        sx={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 2,
          mt: { xs: 3, md: 4 },
          pt: 2.5,
          borderTop: 1,
          borderColor: 'divider',
        }}
      >
        <Box>
          <Typography variant="h3" component="p">
            {match.note ?? (start ? `Starts ${start.day}, ${start.time}` : 'Not started yet')}
          </Typography>
          {match.noteDetail && (
            <Typography sx={{ mt: 0.5, color: 'text.secondary' }}>{match.noteDetail}</Typography>
          )}
        </Box>
        {to && (
          <Button component={Link} to={to} variant="contained" endIcon={<ArrowRight size={18} />}>
            Follow this match
          </Button>
        )}
      </Box>
    </Box>
  );
}

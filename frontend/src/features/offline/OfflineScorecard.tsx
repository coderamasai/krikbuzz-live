import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import { History } from 'lucide-react';
import { StatCard } from '../../components/StatCard';
import { color, radius } from '../../theme/tokens';
import { plural } from '../matches/format';
import type { OfflineScorecard as Card } from './offlineScorecards';

const STATUS: Record<Card['status'], string> = {
  scheduled: 'Not started when saved',
  live: 'In play when saved',
  completed: 'Completed',
};

const savedTime = (iso: string) =>
  new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(iso),
  );

const score = (runs: number, wickets: number) =>
  wickets === 10 ? String(runs) : `${runs}/${wickets}`;

/**
 * The last score that this device saved, for when the API cannot be reached. It says when it was
 * saved and that it may be out of date, and it never shows anything that says live.
 */
export function OfflineScorecard({ card }: { card: Card }) {
  const { innings } = card;
  const title = `${card.home} v ${card.away}`;

  return (
    <Box
      component="section"
      aria-label={`Saved scorecard: ${title}`}
      sx={{
        p: { xs: 2.5, md: 3 },
        borderRadius: radius.surface,
        border: 1,
        borderColor: 'divider',
        bgcolor: color.surface,
      }}
    >
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, color: 'text.secondary' }}>
        <History size={16} aria-hidden />
        <Typography variant="label" sx={{ fontWeight: 600 }}>
          Saved copy · not live
        </Typography>
      </Box>
      <Typography variant="h2" sx={{ mt: 1 }}>
        {title}
      </Typography>
      <Typography variant="body2" sx={{ mt: 0.5, color: 'text.secondary' }}>
        {card.competition} · {STATUS[card.status]}
      </Typography>
      <Typography variant="body2" sx={{ mt: 1.5 }}>
        Last updated <time dateTime={card.savedAt}>{savedTime(card.savedAt)}</time>. This score may
        be out of date: it will refresh when you’re back online.
      </Typography>
      {card.result && (
        <Typography variant="body1" sx={{ mt: 1.5, fontWeight: 600 }}>
          {card.result}
        </Typography>
      )}
      {innings ? (
        <Box
          component="dl"
          aria-label="Saved score"
          sx={{
            display: 'grid',
            gridTemplateColumns: {
              xs: 'repeat(2, minmax(0, 1fr))',
              md: 'repeat(auto-fit, minmax(140px, 1fr))',
            },
            gap: 3,
            m: 0,
            mt: 3,
          }}
        >
          <StatCard
            label={`${innings.battingTeam}, innings ${innings.number}`}
            value={score(innings.runs, innings.wickets)}
            detail={plural(innings.wickets, 'wicket')}
          />
          <StatCard label="Overs" value={innings.overs} />
          <StatCard
            label="Run rate"
            value={innings.runRate === null ? '–' : innings.runRate.toFixed(2)}
            detail="runs an over"
          />
          {innings.target !== null && (
            <StatCard label="Target" value={String(innings.target)} detail="runs to win" />
          )}
          {innings.runsRequired !== null && (
            <StatCard
              label="Runs required"
              value={String(innings.runsRequired)}
              detail={
                innings.ballsRemaining === null
                  ? undefined
                  : `from ${plural(innings.ballsRemaining, 'ball')}`
              }
            />
          )}
        </Box>
      ) : (
        <Typography variant="body2" sx={{ mt: 2, color: 'text.secondary' }}>
          No ball had been bowled when this copy was saved.
        </Typography>
      )}
    </Box>
  );
}

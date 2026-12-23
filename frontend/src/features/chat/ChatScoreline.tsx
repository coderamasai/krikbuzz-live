import Box from '@mui/material/Box';
import { visuallyHidden } from '../../components/visuallyHidden';
import { color } from '../../theme/tokens';
import { describeScore, formatOvers, formatScore } from '../matches/format';
import { MatchLiveIndicator } from '../matches/LiveIndicator';
import { BallMark } from '../matches/OverTimeline';
import type { MatchDetail } from '../matches/types';

/** The score and the over being bowled, at the top of the chat, so the match stays in sight. */
export function ChatScoreline({ detail }: { detail: MatchDetail }) {
  const { summary, innings } = detail;
  const batting = innings && summary.sides[innings.battingSide];
  const score = batting?.innings.at(-1);
  const over = innings?.recentOvers[0];

  return (
    <Box
      role="group"
      aria-label="Score"
      sx={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        columnGap: 1.5,
        rowGap: 1,
        px: 2.5,
        py: 1.25,
        bgcolor: color.sunken,
        borderBottom: 1,
        borderColor: 'divider',
      }}
    >
      {summary.status === 'live' && <MatchLiveIndicator match={summary} />}
      {batting && score ? (
        <Box sx={{ display: 'inline-flex', alignItems: 'baseline', gap: 1, whiteSpace: 'nowrap' }}>
          <Box component="span" sx={visuallyHidden}>
            {batting.team.name}: {describeScore(score)}
          </Box>
          <Box component="span" aria-hidden sx={{ typography: 'label', color: 'text.secondary' }}>
            {batting.team.code}
          </Box>
          <Box component="span" aria-hidden sx={{ typography: 'score', fontSize: '1.25rem' }}>
            {formatScore(score)}
          </Box>
          <Box
            component="span"
            aria-hidden
            sx={{
              typography: 'label',
              color: 'text.secondary',
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            {formatOvers(score.balls)} ov
          </Box>
        </Box>
      ) : (
        <Box component="span" sx={{ typography: 'body2', color: 'text.secondary' }}>
          {summary.note ?? 'Waiting for the first ball'}
        </Box>
      )}
      {over && over.balls.length > 0 && (
        <Box
          component="ol"
          aria-label={`Balls in over ${over.number}`}
          sx={{ display: 'flex', gap: 0.5, ml: 'auto', p: 0, my: 0, listStyle: 'none' }}
        >
          {over.balls.map((ball, index) => (
            <li key={index}>
              <BallMark ball={ball} />
            </li>
          ))}
        </Box>
      )}
    </Box>
  );
}

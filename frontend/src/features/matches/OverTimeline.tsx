import Box from '@mui/material/Box';
import { visuallyHidden } from '../../components/visuallyHidden';
import { color } from '../../theme/tokens';
import { ballMark, describeBall, totalRuns } from './format';
import type { Ball, Over } from './types';

function ballStyle(ball: Ball) {
  if (ball.kind === 'wicket') return { bgcolor: color.live, color: color.midnight };
  if (ball.kind !== 'runs') {
    return { boxShadow: `inset 0 0 0 1px ${color.lineStrong}`, color: color.textMuted };
  }
  if (ball.runs === 6) return { bgcolor: color.lime, color: color.midnight };
  if (ball.runs === 4) {
    return { boxShadow: `inset 0 0 0 1.5px ${color.lime}`, color: color.lime };
  }
  return { bgcolor: color.raised, color: color.text };
}

export function BallMark({ ball }: { ball: Ball }) {
  return (
    <Box
      component="span"
      sx={{
        display: 'inline-grid',
        placeItems: 'center',
        flexShrink: 0,
        width: { xs: 28, sm: 34 },
        height: { xs: 28, sm: 34 },
        borderRadius: '50%',
        typography: 'label',
        fontWeight: 700,
        ...ballStyle(ball),
      }}
    >
      <span aria-hidden>{ballMark(ball)}</span>
      <Box component="span" sx={visuallyHidden}>
        {describeBall(ball)}
      </Box>
    </Box>
  );
}

/** The latest overs, ball by ball, newest over first. */
export function OverTimeline({ overs }: { overs: Over[] }) {
  return (
    <Box component="ol" sx={{ listStyle: 'none', m: 0, p: 0 }}>
      {overs.map(({ number, balls }) => (
        <Box
          component="li"
          key={number}
          sx={{
            display: 'grid',
            gridTemplateColumns: '52px minmax(0, 1fr) auto',
            alignItems: 'center',
            gap: { xs: 1, sm: 1.5 },
            py: 1.75,
            '& + &': { borderTop: 1, borderColor: 'divider' },
          }}
        >
          <Box component="span" sx={{ typography: 'label', color: 'text.secondary' }}>
            Over {number}
          </Box>
          <Box
            component="ol"
            aria-label={`Balls in over ${number}`}
            sx={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: { xs: 0.5, sm: 0.75 },
              listStyle: 'none',
              m: 0,
              p: 0,
            }}
          >
            {balls.map((ball, index) => (
              <li key={index}>
                <BallMark ball={ball} />
              </li>
            ))}
          </Box>
          <Box component="span" sx={{ typography: 'h3', fontVariantNumeric: 'tabular-nums' }}>
            {totalRuns(balls)}
            <Box component="span" sx={{ typography: 'label', color: 'text.secondary' }}>
              {' '}
              runs
            </Box>
          </Box>
        </Box>
      ))}
    </Box>
  );
}

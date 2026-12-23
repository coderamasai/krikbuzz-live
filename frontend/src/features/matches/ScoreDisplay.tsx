import Box from '@mui/material/Box';
import { visuallyHidden } from '../../components/visuallyHidden';
import { describeScore, formatOvers, formatScore } from './format';
import type { InningsScore } from './types';

const FONT_SIZE = {
  small: '1.25rem',
  medium: '2rem',
  large: 'clamp(2.75rem, 6vw, 5rem)',
};

interface ScoreDisplayProps {
  /** One score for each innings. Empty means the side has not batted. */
  innings: InningsScore[];
  size?: keyof typeof FONT_SIZE;
  muted?: boolean;
}

export function ScoreDisplay({ innings, size = 'small', muted = false }: ScoreDisplayProps) {
  const latest = innings.at(-1);
  if (!latest) {
    return (
      <Box component="span" sx={{ typography: 'body2', color: 'text.secondary' }}>
        Yet to bat
      </Box>
    );
  }

  return (
    <Box
      component="span"
      sx={{
        display: 'inline-flex',
        alignItems: 'baseline',
        justifyContent: 'flex-end',
        columnGap: 1,
        whiteSpace: 'nowrap',
      }}
    >
      <Box component="span" sx={visuallyHidden}>
        {innings.map(describeScore).join(', and ')}
      </Box>
      <Box
        component="span"
        aria-hidden
        sx={{
          typography: 'score',
          fontSize: FONT_SIZE[size],
          color: muted ? 'text.secondary' : 'text.primary',
        }}
      >
        {innings.map(formatScore).join(' & ')}
      </Box>
      <Box
        component="span"
        aria-hidden
        sx={{
          typography: size === 'large' ? 'body1' : 'label',
          color: 'text.secondary',
          fontVariantNumeric: 'tabular-nums',
        }}
      >
        {formatOvers(latest.balls)}
      </Box>
    </Box>
  );
}

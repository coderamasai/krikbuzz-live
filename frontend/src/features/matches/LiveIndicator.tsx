import { keyframes } from '@emotion/react';
import Box from '@mui/material/Box';
import { color, radius } from '../../theme/tokens';
import type { MatchSummary } from './types';

const pulse = keyframes({
  '0%': { boxShadow: `0 0 0 0 rgba(255, 112, 79, 0.55)` },
  '70%, 100%': { boxShadow: `0 0 0 8px rgba(255, 112, 79, 0)` },
});

interface LiveIndicatorProps {
  isLive: boolean;
  /** Words beside the dot. */
  label?: string;
}

/** The one place that says play is happening now. The words carry it, not only the colour. */
export function LiveIndicator({
  isLive,
  label = isLive ? 'Live' : 'No live match',
}: LiveIndicatorProps) {
  return (
    <Box
      component="span"
      sx={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 1,
        px: 1.25,
        py: 0.5,
        borderRadius: radius.pill,
        typography: 'label',
        fontWeight: 600,
        whiteSpace: 'nowrap',
        color: isLive ? 'text.primary' : 'text.secondary',
        bgcolor: isLive ? color.liveWash : color.hover,
      }}
    >
      <Box
        component="span"
        aria-hidden
        sx={{
          width: 8,
          height: 8,
          borderRadius: '50%',
          bgcolor: isLive ? color.live : color.textMuted,
          animation: isLive ? `${pulse} 2s ease-out infinite` : 'none',
        }}
      />
      {label}
    </Box>
  );
}

/** For a match in progress: a paused one is not live at this moment. */
export function MatchLiveIndicator({ match }: { match: Pick<MatchSummary, 'isPaused'> }) {
  return match.isPaused ? (
    <LiveIndicator isLive={false} label="Paused" />
  ) : (
    <LiveIndicator isLive />
  );
}

import { RUNS_BUCKETS } from '@krikbuzz/shared';
import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import { Lock } from 'lucide-react';
import { visuallyHidden } from '../../components/visuallyHidden';
import { color, radius } from '../../theme/tokens';
import type { LockedOver } from './types';

/** The over that is being bowled. Its predictions are closed and wait for the result. */
export function LockedOverStrip({ over }: { over: LockedOver }) {
  const { title, detail, bucket } = over;
  return (
    <Box
      component="section"
      aria-label={title}
      sx={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        justifyContent: 'space-between',
        columnGap: 3,
        rowGap: 1.5,
        px: { xs: 2.5, md: 3.5 },
        py: 2,
        borderRadius: radius.surface,
        border: `1px solid ${color.line}`,
      }}
    >
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.75 }}>
        <Box component={Lock} aria-hidden size={20} sx={{ color: 'text.secondary' }} />
        <Box>
          <Typography variant="h3" component="p">
            {title}
          </Typography>
          <Typography variant="body2" sx={{ color: 'text.secondary' }}>
            {detail}
          </Typography>
        </Box>
      </Box>
      {bucket === null ? (
        <Typography variant="body2" sx={{ color: 'text.secondary' }}>
          Locked. No call from you.
        </Typography>
      ) : (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25 }}>
          <Typography variant="body2" sx={{ color: 'text.secondary' }}>
            Your call is locked
            <Box component="span" sx={visuallyHidden}>
              : {bucket} runs
            </Box>
          </Typography>
          <Box aria-hidden sx={{ display: 'flex', gap: 0.5 }}>
            {RUNS_BUCKETS.map((each) => (
              <Box
                component="span"
                key={each}
                sx={{
                  px: 1.25,
                  py: 0.5,
                  borderRadius: radius.pill,
                  typography: 'label',
                  fontVariantNumeric: 'tabular-nums',
                  ...(each === bucket
                    ? { bgcolor: color.lime, color: color.midnight, fontWeight: 700 }
                    : { color: 'text.secondary' }),
                }}
              >
                {each}
              </Box>
            ))}
          </Box>
        </Box>
      )}
    </Box>
  );
}

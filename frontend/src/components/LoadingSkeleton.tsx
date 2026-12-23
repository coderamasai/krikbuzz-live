import Box from '@mui/material/Box';
import Skeleton from '@mui/material/Skeleton';
import { radius } from '../theme/tokens';
import { visuallyHidden } from './visuallyHidden';

interface LoadingSkeletonProps {
  /** What is loading, for screen readers. Example: "matches". */
  label: string;
  /** Matches the shape of the content that will replace it. */
  variant: 'hero' | 'cards' | 'rows';
  count?: number;
}

export function LoadingSkeleton({ label, variant, count = 3 }: LoadingSkeletonProps) {
  const items = Array.from({ length: count }, (_, index) => index);

  return (
    <Box role="status">
      <Box component="span" sx={visuallyHidden}>
        Loading {label}
      </Box>
      {variant === 'hero' && (
        <Box sx={{ display: 'grid', gap: 2.5, py: { xs: 4, md: 8 }, maxWidth: 560 }}>
          <Skeleton variant="rounded" width={160} height={20} />
          <Skeleton variant="rounded" height={64} />
          <Skeleton variant="rounded" height={64} />
          <Skeleton variant="rounded" width="60%" height={20} />
        </Box>
      )}
      {variant === 'cards' && (
        <Box
          sx={{
            display: 'grid',
            gap: 2,
            gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 340px), 1fr))',
          }}
        >
          {items.map((item) => (
            <Skeleton
              key={item}
              variant="rounded"
              height={196}
              sx={{ borderRadius: radius.surface }}
            />
          ))}
        </Box>
      )}
      {variant === 'rows' && (
        <Box sx={{ display: 'grid', gap: 1.5, py: 2 }}>
          {items.map((item) => (
            <Skeleton key={item} variant="rounded" height={56} />
          ))}
        </Box>
      )}
    </Box>
  );
}

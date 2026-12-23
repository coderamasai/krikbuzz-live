import Box from '@mui/material/Box';
import type { ReactNode } from 'react';
import { layout } from '../theme/tokens';

/** Keeps every page on the same width and gutters. */
export function PageContainer({ children }: { children: ReactNode }) {
  return (
    <Box
      sx={{
        maxWidth: layout.contentWidth,
        mx: 'auto',
        px: { xs: 2, sm: 3, lg: 5 },
        pb: { xs: 6, md: 10 },
      }}
    >
      {children}
    </Box>
  );
}

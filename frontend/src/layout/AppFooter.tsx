import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import { memo } from 'react';
import { ApiStatus } from '../features/health/ApiStatus';
import { layout } from '../theme/tokens';

export const AppFooter = memo(function AppFooter() {
  return (
    <Box component="footer" sx={{ borderTop: 1, borderColor: 'divider' }}>
      <Box
        sx={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 1.5,
          maxWidth: layout.contentWidth,
          mx: 'auto',
          px: { xs: 2, sm: 3, lg: 5 },
          py: 3,
        }}
      >
        <Typography variant="body2" sx={{ color: 'text.secondary' }}>
          The Game. The Moment. The Intelligence.
        </Typography>
        <ApiStatus />
      </Box>
    </Box>
  );
});

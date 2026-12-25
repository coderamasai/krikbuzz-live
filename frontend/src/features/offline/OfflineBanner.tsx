import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import { WifiOff } from 'lucide-react';
import { color, radius } from '../../theme/tokens';
import { useOnlineStatus } from './useOnlineStatus';

/** Stands above every page while the browser is offline. Nothing is live meanwhile. */
export function OfflineBanner() {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;
  return <OfflineBannerView />;
}

export function OfflineBannerView() {
  return (
    <Box
      role="status"
      aria-live="polite"
      sx={{
        display: 'flex',
        alignItems: 'center',
        gap: 1.5,
        px: { xs: 2, sm: 3 },
        py: 1.25,
        bgcolor: color.liveWash,
        borderBottom: 1,
        borderColor: 'divider',
      }}
    >
      <Box
        component="span"
        sx={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 0.75,
          px: 1,
          py: 0.25,
          borderRadius: radius.pill,
          bgcolor: color.live,
          color: color.midnight,
          typography: 'label',
          fontWeight: 700,
          letterSpacing: '0.06em',
        }}
      >
        <WifiOff size={14} aria-hidden />
        OFFLINE
      </Box>
      <Typography variant="body2">
        You’re offline. Scores shown are the last ones this device saved and may be out of date.
      </Typography>
    </Box>
  );
}

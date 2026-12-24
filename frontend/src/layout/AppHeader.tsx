import Box from '@mui/material/Box';
import IconButton from '@mui/material/IconButton';
import { Menu } from 'lucide-react';
import { memo } from 'react';
import { useAppDispatch } from '../app/hooks';
import { LiveIndicator } from '../features/matches/LiveIndicator';
import { mobileNavOpened } from '../features/navigation/navigationSlice';
import { layout } from '../theme/tokens';
import { Brand } from './Brand';
import { NotificationsControl } from './NotificationsControl';
import { ProfileControl } from './ProfileControl';

export const AppHeader = memo(function AppHeader({
  liveMatches,
}: {
  liveMatches: number | undefined;
}) {
  const dispatch = useAppDispatch();

  return (
    <Box
      component="header"
      sx={{
        position: 'sticky',
        top: 0,
        zIndex: 'appBar',
        display: 'flex',
        alignItems: 'center',
        gap: { xs: 0.5, sm: 1.5 },
        height: layout.headerHeight,
        px: { xs: 1.5, sm: 3 },
        bgcolor: 'background.default',
        borderBottom: 1,
        borderColor: 'divider',
      }}
    >
      <IconButton
        aria-label="Open navigation"
        onClick={() => dispatch(mobileNavOpened())}
        sx={{ display: { md: 'none' }, ml: -1 }}
      >
        <Menu size={22} strokeWidth={1.75} />
      </IconButton>
      <Brand />
      <Box sx={{ display: { xs: 'none', sm: 'flex' }, ml: { sm: 1, md: 3 } }}>
        {liveMatches === 0 && <LiveIndicator isLive={false} />}
        {liveMatches !== undefined && liveMatches > 0 && (
          <LiveIndicator
            isLive
            label={`${liveMatches} live ${liveMatches === 1 ? 'match' : 'matches'}`}
          />
        )}
      </Box>
      <Box sx={{ flexGrow: 1 }} />
      <NotificationsControl />
      <ProfileControl />
    </Box>
  );
});

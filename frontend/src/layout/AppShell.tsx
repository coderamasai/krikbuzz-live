import Box from '@mui/material/Box';
import type { ReactNode } from 'react';
import { Outlet, ScrollRestoration } from 'react-router';
import { layout } from '../theme/tokens';
import { AppFooter } from './AppFooter';
import { AppHeader } from './AppHeader';
import { AppSidebar } from './AppSidebar';
import { MobileNavigation } from './MobileNavigation';
import { SkipLink } from './SkipLink';

interface AppShellProps {
  /** How many matches are in play. Leave out while that is not known. */
  liveMatches?: number;
  /** A notice that stays above every page. */
  banner?: ReactNode;
}

export function AppShell({ liveMatches, banner }: AppShellProps) {
  return (
    <>
      <SkipLink />
      <AppHeader liveMatches={liveMatches} />
      <AppSidebar />
      <Box
        sx={{
          display: 'flex',
          flexDirection: 'column',
          minHeight: `calc(100dvh - ${layout.headerHeight}px)`,
          pl: { md: `${layout.railWidth}px` },
          pb: {
            xs: `calc(${layout.tabBarHeight}px + env(safe-area-inset-bottom))`,
            md: 0,
          },
        }}
      >
        {banner}
        <Box
          component="main"
          id="main"
          tabIndex={-1}
          sx={{ flexGrow: 1, minWidth: 0, outline: 'none' }}
        >
          <Outlet />
        </Box>
        <AppFooter />
      </Box>
      <MobileNavigation />
      <ScrollRestoration />
    </>
  );
}

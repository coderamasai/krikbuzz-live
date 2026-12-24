import Box from '@mui/material/Box';
import type { ReactNode } from 'react';
import { ScrollRestoration } from 'react-router';
import { layout } from '../theme/tokens';
import { AppFooter } from './AppFooter';
import { AppHeader } from './AppHeader';
import { AppSidebar } from './AppSidebar';
import { MobileNavigation } from './MobileNavigation';
import { PageArea } from './PageArea';
import { SkipLink } from './SkipLink';

interface AppShellProps {
  /** How many matches are in play. Leave out while that is not known. */
  liveMatches?: number;
  /** A notice that stays above every page. */
  banner?: ReactNode;
}

/**
 * The header, the navigation and the footer stay where they are while the pages change. None of
 * them is drawn again for a page, or for a new ball, unless what it shows has changed.
 */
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
        <PageArea />
        <AppFooter />
      </Box>
      <MobileNavigation />
      <ScrollRestoration />
    </>
  );
}

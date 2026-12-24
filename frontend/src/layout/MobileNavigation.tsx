import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Drawer from '@mui/material/Drawer';
import IconButton from '@mui/material/IconButton';
import { X } from 'lucide-react';
import { memo, useEffect } from 'react';
import { Link, NavLink, useLocation } from 'react-router';
import { useAppDispatch, useAppSelector } from '../app/hooks';
import { mobileNavClosed, selectMobileNavOpen } from '../features/navigation/navigationSlice';
import { useSession } from '../features/session/useSession';
import { color, layout, radius } from '../theme/tokens';
import { Brand } from './Brand';
import { NAV_ITEMS, navLinkStates } from './navItems';

/** Phones and tablets: tabs within reach of the thumb, and a full menu from the header. */
export const MobileNavigation = memo(function MobileNavigation() {
  return (
    <>
      <TabBar />
      <NavigationDrawer />
    </>
  );
});

function TabBar() {
  return (
    <Box
      component="nav"
      aria-label="Quick access"
      sx={{
        position: 'fixed',
        right: 0,
        bottom: 0,
        left: 0,
        zIndex: 'appBar',
        display: { xs: 'grid', md: 'none' },
        gridTemplateColumns: `repeat(${NAV_ITEMS.length}, minmax(0, 1fr))`,
        pb: 'env(safe-area-inset-bottom)',
        bgcolor: 'background.paper',
        borderTop: 1,
        borderColor: 'divider',
      }}
    >
      {NAV_ITEMS.map(({ to, label, Icon }) => (
        <Box
          component={NavLink}
          key={to}
          to={to}
          end={to === '/'}
          sx={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 0.5,
            height: layout.tabBarHeight,
            typography: 'label',
            fontSize: '0.6875rem',
            whiteSpace: 'nowrap',
            textDecoration: 'none',
            color: 'text.secondary',
            '&:focus-visible': { outlineOffset: -3 },
            '&[aria-current="page"]': {
              color: 'text.primary',
              boxShadow: `inset 0 2px 0 ${color.lime}`,
            },
            '&[aria-current="page"] svg': { color: color.lime },
            ...navLinkStates,
          }}
        >
          <Icon size={22} strokeWidth={1.75} aria-hidden />
          {label}
        </Box>
      ))}
    </Box>
  );
}

function NavigationDrawer() {
  const dispatch = useAppDispatch();
  const isOpen = useAppSelector(selectMobileNavOpen);
  const { status } = useSession();
  const { pathname } = useLocation();
  const close = () => dispatch(mobileNavClosed());

  // However the page changes, Back and Forward included, the menu is not left open over it.
  useEffect(() => {
    dispatch(mobileNavClosed());
  }, [dispatch, pathname]);

  return (
    <Drawer
      open={isOpen}
      onClose={close}
      sx={{ display: { md: 'none' } }}
      slotProps={{
        paper: { 'aria-label': 'Navigation', sx: { width: 'min(320px, 88vw)' } },
      }}
    >
      <Box
        onClick={(event) => {
          // Every link in the drawer leaves for another page.
          if ((event.target as Element).closest('a')) close();
        }}
        sx={{ display: 'flex', flexDirection: 'column', minHeight: '100%', px: 2, pb: 3 }}
      >
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            height: layout.headerHeight,
            mb: 1,
          }}
        >
          <Brand />
          <IconButton aria-label="Close navigation" onClick={close} edge="end">
            <X size={22} strokeWidth={1.75} />
          </IconButton>
        </Box>
        <Box component="nav" aria-label="Main menu" sx={{ display: 'grid', gap: 0.5 }}>
          {NAV_ITEMS.map(({ to, label, Icon }) => (
            <Box
              component={NavLink}
              key={to}
              to={to}
              end={to === '/'}
              sx={{
                display: 'flex',
                alignItems: 'center',
                gap: 2,
                minHeight: 56,
                px: 1.5,
                borderRadius: radius.control,
                typography: 'h3',
                textDecoration: 'none',
                color: 'text.secondary',
                '&[aria-current="page"]': { color: 'text.primary', bgcolor: color.hover },
                '&[aria-current="page"] svg': { color: color.lime },
                ...navLinkStates,
              }}
            >
              <Icon size={22} strokeWidth={1.75} aria-hidden />
              {label}
            </Box>
          ))}
        </Box>
        {status === 'signedOut' && (
          <Box sx={{ display: 'grid', gap: 1.5, mt: 'auto', pt: 4 }}>
            <Button component={Link} to="/signup" variant="contained">
              Create account
            </Button>
            <Button component={Link} to="/login" variant="outlined">
              Log in
            </Button>
          </Box>
        )}
      </Box>
    </Drawer>
  );
}

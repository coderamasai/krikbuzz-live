import Box from '@mui/material/Box';
import { NavLink } from 'react-router';
import { color, layout, motion, radius } from '../theme/tokens';
import { NAV_ITEMS } from './navItems';

/** The desktop navigation: a slim rail that leaves the width to the match. */
export function AppSidebar() {
  return (
    <Box
      component="nav"
      aria-label="Main"
      sx={{
        position: 'fixed',
        top: layout.headerHeight,
        bottom: 0,
        left: 0,
        display: { xs: 'none', md: 'flex' },
        flexDirection: 'column',
        gap: 1,
        width: layout.railWidth,
        px: 1,
        py: 2.5,
        overflowY: 'auto',
        borderRight: 1,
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
            position: 'relative',
            display: 'grid',
            justifyItems: 'center',
            gap: 0.75,
            px: 0.5,
            py: 1.5,
            borderRadius: radius.control,
            typography: 'label',
            fontSize: '0.75rem',
            lineHeight: 1.25,
            textAlign: 'center',
            textDecoration: 'none',
            color: 'text.secondary',
            transition: `color ${motion.quick}, background-color ${motion.quick}`,
            '&:hover': { color: 'text.primary', bgcolor: color.hover },
            // NavLink sets aria-current on the active route.
            '&[aria-current="page"]': { color: 'text.primary', bgcolor: color.hover },
            '&[aria-current="page"] svg': { color: color.lime },
            '&[aria-current="page"]::before': {
              content: '""',
              position: 'absolute',
              top: 12,
              bottom: 12,
              left: -8,
              width: 3,
              borderRadius: '0 3px 3px 0',
              bgcolor: color.lime,
            },
          }}
        >
          <Icon size={22} strokeWidth={1.75} aria-hidden />
          {label}
        </Box>
      ))}
    </Box>
  );
}

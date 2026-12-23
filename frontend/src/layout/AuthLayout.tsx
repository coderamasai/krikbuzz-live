import Box from '@mui/material/Box';
import { Outlet } from 'react-router';
import { HeroBackdrop } from '../components/HeroBackdrop';
import { Tagline } from '../components/Tagline';
import { color } from '../theme/tokens';
import { Brand } from './Brand';

/** The brand on one side and the form on the other. Phones get the form first. */
export function AuthLayout() {
  return (
    <Box
      sx={{
        display: 'grid',
        gridTemplateColumns: { md: 'minmax(0, 1.15fr) minmax(440px, 1fr)' },
        gridTemplateRows: { xs: 'auto 1fr', md: 'auto' },
        minHeight: '100dvh',
      }}
    >
      <Box
        component="header"
        sx={{
          position: 'relative',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          px: { xs: 2, sm: 4, md: 6 },
          py: { xs: 2.5, md: 5 },
          borderRight: { md: `1px solid ${color.line}` },
        }}
      >
        <Box sx={{ display: { xs: 'none', md: 'contents' } }}>
          <HeroBackdrop />
        </Box>
        <Box sx={{ position: 'relative' }}>
          <Brand />
        </Box>
        <Box sx={{ position: 'relative', display: { xs: 'none', md: 'block' } }}>
          <Tagline />
        </Box>
      </Box>
      <Box
        component="main"
        sx={{
          display: 'grid',
          alignContent: { xs: 'start', md: 'center' },
          justifyItems: 'center',
          px: { xs: 2, sm: 4, md: 6 },
          pt: { xs: 4, md: 6 },
          pb: 6,
        }}
      >
        <Box sx={{ width: '100%', maxWidth: 420 }}>
          <Outlet />
        </Box>
      </Box>
    </Box>
  );
}

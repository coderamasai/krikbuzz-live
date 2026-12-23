import Box from '@mui/material/Box';
import { Link } from 'react-router';
import { BrandMark } from '../components/BrandMark';
import { visuallyHidden } from '../components/visuallyHidden';
import { font } from '../theme/tokens';

export function Brand() {
  return (
    <Box
      component={Link}
      to="/"
      sx={{
        display: 'flex',
        alignItems: 'center',
        flexShrink: 0,
        gap: { xs: 1, sm: 1.25 },
        color: 'text.primary',
        textDecoration: 'none',
        fontFamily: font.display,
        fontStretch: '112%',
        fontWeight: 780,
        fontSize: { xs: '1.0625rem', sm: '1.25rem' },
        letterSpacing: '-0.02em',
        whiteSpace: 'nowrap',
      }}
    >
      <BrandMark size={28} />
      <Box component="span" sx={{ '@media (max-width: 359px)': visuallyHidden }}>
        Krikbuzz{' '}
        <Box component="span" sx={{ color: 'primary.main' }}>
          Live
        </Box>
      </Box>
    </Box>
  );
}

import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';

/** The brand's line, always set as three lines. */
export function Tagline() {
  return (
    <Typography
      variant="display"
      component="p"
      sx={{
        whiteSpace: 'nowrap',
        // Sized by the viewport on phones, so that the longest line always fits.
        fontSize: { xs: 'min(9.2vw, 4rem)', md: 'clamp(3.25rem, 4.7vw, 5rem)' },
      }}
    >
      {['The Game.', 'The Moment.', 'The Intelligence.'].map((line) => (
        <Box component="span" key={line} sx={{ display: 'block' }}>
          {line}{' '}
        </Box>
      ))}
    </Typography>
  );
}

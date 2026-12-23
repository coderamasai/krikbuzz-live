import { createTheme } from '@mui/material/styles';
import { components } from './components';
import { color, font } from './tokens';

const displayType = {
  fontFamily: font.display,
  fontStretch: '116%',
  fontWeight: 780,
  letterSpacing: '-0.022em',
};

export const theme = createTheme({
  palette: {
    mode: 'dark',
    primary: { main: color.lime, light: color.limeBright, contrastText: color.midnight },
    success: { main: color.lime, contrastText: color.midnight },
    error: { main: color.live, contrastText: color.midnight },
    background: { default: color.midnight, paper: color.surface },
    text: { primary: color.text, secondary: color.textMuted },
    divider: color.line,
    action: { hover: color.hover, selected: color.limeWash },
  },
  shape: { borderRadius: 8 },
  typography: {
    fontFamily: font.body,
    display: { ...displayType, fontSize: '4rem', lineHeight: 0.98 },
    h1: { ...displayType, fontSize: 'clamp(2.125rem, 3.8vw, 3.5rem)', lineHeight: 1.02 },
    h2: { ...displayType, fontSize: '1.5rem', lineHeight: 1.15, letterSpacing: '-0.015em' },
    h3: { fontWeight: 600, fontSize: '1.0625rem', lineHeight: 1.35 },
    body1: { fontSize: '1rem', lineHeight: 1.6 },
    body2: { fontSize: '0.9375rem', lineHeight: 1.55 },
    label: { fontFamily: font.body, fontWeight: 500, fontSize: '0.8125rem', lineHeight: 1.4 },
    button: { textTransform: 'none', fontWeight: 600, fontSize: '0.9375rem', letterSpacing: 0 },
    score: {
      fontFamily: font.display,
      fontStretch: '108%',
      fontWeight: 740,
      letterSpacing: '-0.03em',
      lineHeight: 1,
      fontVariantNumeric: 'tabular-nums lining-nums',
    },
  },
  components,
});

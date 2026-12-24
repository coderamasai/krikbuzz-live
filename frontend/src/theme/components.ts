import type { Components, Theme } from '@mui/material/styles';
import { color, font, motion, radius, shadow } from './tokens';

const overlay = {
  backgroundColor: color.surface,
  backgroundImage: 'none',
  border: `1px solid ${color.line}`,
  borderRadius: radius.surface,
  boxShadow: shadow.overlay,
};

/** Turns Material UI's behaviour into this product's look. */
export const components: Components<Theme> = {
  MuiCssBaseline: {
    styleOverrides: {
      // Always room for the scrollbar, so that the page does not move sideways between a long
      // page and a short one. Material UI's dialogs know this setting and keep it steady too.
      html: { scrollPaddingTop: 88, WebkitTextSizeAdjust: '100%', overflowY: 'scroll' },
      body: { WebkitFontSmoothing: 'antialiased', MozOsxFontSmoothing: 'grayscale' },
      '::selection': { backgroundColor: color.lime, color: color.midnight },
      ':focus-visible': { outline: `2px solid ${color.lime}`, outlineOffset: 3 },
      '@media (prefers-reduced-motion: reduce)': {
        '*, *::before, *::after': {
          animationDuration: '0.01ms !important',
          animationIterationCount: '1 !important',
          transitionDuration: '0.01ms !important',
        },
      },
    },
  },
  MuiButtonBase: {
    defaultProps: { disableRipple: true },
    styleOverrides: {
      root: {
        '&.Mui-focusVisible': { outline: `2px solid ${color.lime}`, outlineOffset: 3 },
      },
    },
  },
  MuiButton: {
    defaultProps: { disableElevation: true },
    styleOverrides: {
      root: {
        minHeight: 44,
        paddingInline: 20,
        borderRadius: radius.control,
        transition: `background-color ${motion.quick}, border-color ${motion.quick}, color ${motion.quick}`,
      },
      sizeLarge: { minHeight: 52, paddingInline: 26, fontSize: '1rem' },
      contained: { '&:hover': { backgroundColor: color.limeBright } },
      outlined: {
        borderColor: color.lineStrong,
        color: color.text,
        '&:hover': { borderColor: color.text, backgroundColor: color.hover },
      },
      text: { color: color.text, '&:hover': { backgroundColor: color.hover } },
    },
  },
  MuiIconButton: {
    styleOverrides: {
      root: {
        width: 44,
        height: 44,
        borderRadius: radius.control,
        color: color.text,
        transition: `background-color ${motion.quick}`,
        '&:hover': { backgroundColor: color.hover },
      },
    },
  },
  MuiPaper: { styleOverrides: { root: { backgroundImage: 'none' } } },
  MuiMenu: { styleOverrides: { paper: overlay } },
  MuiPopover: { styleOverrides: { paper: overlay } },
  MuiMenuItem: {
    styleOverrides: {
      root: {
        minHeight: 44,
        marginInline: 6,
        borderRadius: radius.control,
        '&.Mui-selected': { color: color.lime },
      },
    },
  },
  MuiTooltip: {
    styleOverrides: {
      tooltip: {
        ...overlay,
        backgroundColor: color.raised,
        borderRadius: radius.control,
        color: color.text,
        fontSize: '0.8125rem',
        fontWeight: 500,
        padding: '8px 12px',
      },
    },
  },
  MuiOutlinedInput: {
    styleOverrides: {
      root: {
        minHeight: 50,
        borderRadius: radius.control,
        backgroundColor: color.sunken,
        transition: `background-color ${motion.quick}`,
        '& .MuiOutlinedInput-notchedOutline': { borderColor: color.lineStrong },
        '&:hover .MuiOutlinedInput-notchedOutline': { borderColor: color.textMuted },
        '&.Mui-focused .MuiOutlinedInput-notchedOutline': { borderWidth: 2 },
        '&.Mui-disabled .MuiOutlinedInput-notchedOutline': { borderColor: color.line },
      },
      input: {
        // Keeps the browser's autofill from painting the field pale blue.
        '&:-webkit-autofill': {
          WebkitBoxShadow: `0 0 0 100px ${color.sunken} inset`,
          WebkitTextFillColor: color.text,
          caretColor: color.text,
          borderRadius: 'inherit',
        },
      },
    },
  },
  MuiFormHelperText: { styleOverrides: { root: { marginInline: 0, fontSize: '0.8125rem' } } },
  MuiTabs: {
    styleOverrides: {
      root: { minHeight: 48 },
      indicator: { height: 3, borderRadius: '3px 3px 0 0' },
    },
  },
  MuiTab: {
    styleOverrides: {
      root: {
        minHeight: 48,
        minWidth: 0,
        padding: '0 4px',
        marginRight: 20,
        fontSize: '1rem',
        color: color.textMuted,
        transition: `color ${motion.quick}`,
        '&:hover, &.Mui-selected': { color: color.text },
      },
    },
  },
  MuiSkeleton: {
    defaultProps: { animation: 'pulse' },
    styleOverrides: { root: { backgroundColor: color.raised, borderRadius: radius.control } },
  },
  MuiDrawer: {
    styleOverrides: { paper: { backgroundColor: color.midnight, backgroundImage: 'none' } },
  },
  MuiBackdrop: {
    styleOverrides: {
      root: { '&:not(.MuiBackdrop-invisible)': { backgroundColor: 'rgba(8, 12, 16, 0.72)' } },
    },
  },
  MuiAvatar: {
    styleOverrides: {
      root: {
        backgroundColor: color.lime,
        color: color.midnight,
        fontFamily: font.display,
        fontWeight: 750,
      },
    },
  },
};

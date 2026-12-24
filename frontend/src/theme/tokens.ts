/** Every colour, radius, shadow and duration in the interface comes from here. */
export const color = {
  /** Page background. */
  midnight: '#101820',
  /** Wells that sit below the page, such as inputs. */
  sunken: '#0c1319',
  /** Panels. */
  surface: '#18252b',
  /** Controls and highlights on a panel. */
  raised: '#202f35',
  /** Brand accent: primary actions, selection and focus. */
  lime: '#b7f36b',
  limeBright: '#c9fa8a',
  limeWash: 'rgba(183, 243, 107, 0.1)',
  /** Live play, wickets and errors. Always paired with a word or an icon. */
  live: '#ff704f',
  liveWash: 'rgba(255, 112, 79, 0.14)',
  text: '#f3f5ef',
  textMuted: '#89999b',
  line: 'rgba(243, 245, 239, 0.1)',
  lineStrong: 'rgba(243, 245, 239, 0.2)',
  hover: 'rgba(243, 245, 239, 0.05)',
} as const;

export const font = {
  display: '"Archivo Variable", "Arial Black", sans-serif',
  body: '"Instrument Sans Variable", system-ui, sans-serif',
} as const;

export const radius = { control: '8px', surface: '12px', pill: '999px' } as const;

export const shadow = {
  raised: 'inset 0 1px 0 rgba(243, 245, 239, 0.05), 0 12px 32px -20px rgba(0, 0, 0, 0.7)',
  overlay: 'inset 0 1px 0 rgba(243, 245, 239, 0.06), 0 24px 64px -16px rgba(0, 0, 0, 0.75)',
} as const;

export const motion = { quick: '160ms ease-out', gentle: '260ms cubic-bezier(0.2, 0.7, 0.2, 1)' };

/** A page that navigation brings in fades up from this opacity, as quickly as `motion.quick`. */
export const pageEntrance = { fromOpacity: 0.5, durationMs: 160, easing: 'ease-out' } as const;

export const layout = {
  headerHeight: 68,
  railWidth: 96,
  tabBarHeight: 64,
  contentWidth: 1320,
} as const;

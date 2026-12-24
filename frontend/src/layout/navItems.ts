import { CalendarDays, MessagesSquare, RadioTower, Target } from 'lucide-react';
import { color, motion } from '../theme/tokens';

export const NAV_ITEMS = [
  { to: '/', label: 'Match centre', Icon: RadioTower },
  { to: '/matches', label: 'Matches', Icon: CalendarDays },
  { to: '/predictions', label: 'Predictions', Icon: Target },
  { to: '/ask', label: 'Ask the Match', Icon: MessagesSquare },
];

/**
 * How a navigation link answers the pointer, in the rail, the tab bar and the menu alike: it
 * lights up under a mouse and darkens while it is pressed. Only where there is a mouse to hover,
 * so that on a phone the tab just left does not stay lit. Each place keeps its own mark for the
 * page that is open.
 */
export const navLinkStates = {
  transition: `color ${motion.quick}, background-color ${motion.quick}`,
  '@media (hover: hover)': { '&:hover': { color: 'text.primary', bgcolor: color.hover } },
  '&:active': { bgcolor: color.line },
};

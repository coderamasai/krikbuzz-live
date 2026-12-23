import { CalendarDays, MessagesSquare, RadioTower, Target } from 'lucide-react';

export const NAV_ITEMS = [
  { to: '/', label: 'Match centre', Icon: RadioTower },
  { to: '/matches', label: 'Matches', Icon: CalendarDays },
  { to: '/predictions', label: 'Predictions', Icon: Target },
  { to: '/ask', label: 'Ask the Match', Icon: MessagesSquare },
];

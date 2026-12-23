import Box from '@mui/material/Box';
import { RefreshCw, Wifi, WifiOff, type LucideIcon } from 'lucide-react';
import type { Connection } from './useLiveFeeds';

const STATES: Record<Connection, { icon: LucideIcon; text: string }> = {
  connecting: { icon: RefreshCw, text: 'Connecting' },
  connected: { icon: Wifi, text: 'Connected' },
  lost: { icon: WifiOff, text: 'Reconnecting, scores may be delayed' },
};

/** Says how new scores reach the page. Whether play is happening is another question. */
export function ConnectionStatus({ connection }: { connection: Connection }) {
  const { icon: Icon, text } = STATES[connection];
  return (
    <Box
      role="status"
      aria-label="Live updates"
      sx={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 1,
        typography: 'body2',
        color: connection === 'lost' ? 'text.primary' : 'text.secondary',
      }}
    >
      <Icon size={16} aria-hidden />
      {text}
    </Box>
  );
}

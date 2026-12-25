import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import FormControlLabel from '@mui/material/FormControlLabel';
import Switch from '@mui/material/Switch';
import Typography from '@mui/material/Typography';
import { CircleAlert, CircleCheck } from 'lucide-react';
import { useId } from 'react';
import { Link } from 'react-router';
import type { WicketAlertsMessage, WicketAlertsStatus } from './useWicketAlerts';

/** What each state means for the fan, and what they can do. */
const EXPLAINED: Record<WicketAlertsStatus, string> = {
  checking: 'Checking this device…',
  unsupported: 'This browser can’t show push notifications.',
  'needs-install':
    'On iPhone and iPad, add Krikbuzz Live to your Home Screen (Share, then Add to Home Screen) and open it from there to turn on wicket alerts.',
  'no-service-worker':
    'Wicket alerts need the app’s service worker, which isn’t running on this page. Reload and try again.',
  'signed-out': 'Log in to get a notification on this device when a wicket falls.',
  denied:
    'Notifications are blocked for this site. Allow them in your browser’s site settings, then try again.',
  unavailable: 'Wicket alerts aren’t available on this server right now.',
  off: 'Get a notification on this device when a wicket falls, even while Krikbuzz Live is closed.',
  on: 'This device gets a notification when a wicket falls.',
};

interface WicketAlertsPanelProps {
  /** The match the switch is for, by name. Null if there is no match to follow. */
  matchName: string | null;
  status: WicketAlertsStatus;
  message: WicketAlertsMessage | null;
  isWorking: boolean;
  onEnable: () => void;
  onDisable: () => void;
}

/** The switch for wicket alerts, in the notifications panel. */
export function WicketAlertsPanel({
  matchName,
  status,
  message,
  isWorking,
  onEnable,
  onDisable,
}: WicketAlertsPanelProps) {
  const titleId = useId();
  const canSwitch = matchName !== null && (status === 'on' || status === 'off');

  return (
    <Box component="section" aria-labelledby={titleId} sx={{ mt: 2 }}>
      <Typography id={titleId} variant="h3" component="h3">
        Wicket alerts
      </Typography>
      {matchName === null ? (
        <Typography variant="body2" sx={{ mt: 0.5, color: 'text.secondary' }}>
          There is no match to follow right now.
        </Typography>
      ) : (
        <>
          <Typography variant="body2" sx={{ mt: 0.5, color: 'text.secondary' }}>
            {matchName}
          </Typography>
          <FormControlLabel
            sx={{ mt: 1, ml: 0, gap: 1 }}
            control={
              <Switch
                checked={status === 'on'}
                disabled={!canSwitch || isWorking}
                onChange={(_event, checked) => (checked ? onEnable() : onDisable())}
              />
            }
            label="Wicket alerts on this device"
          />
          <Typography variant="body2" sx={{ mt: 0.5 }}>
            {EXPLAINED[status]}
          </Typography>
          {status === 'signed-out' && (
            <Button component={Link} to="/login" variant="outlined" size="small" sx={{ mt: 1.5 }}>
              Log in
            </Button>
          )}
        </>
      )}
      <Box role="status" aria-live="polite" sx={{ mt: message ? 1.5 : 0 }}>
        {message && (
          <Box
            sx={{
              display: 'flex',
              gap: 1,
              alignItems: 'flex-start',
              color: message.kind === 'error' ? 'error.main' : 'primary.main',
            }}
          >
            {message.kind === 'error' ? (
              <CircleAlert size={18} aria-hidden style={{ flexShrink: 0, marginTop: 2 }} />
            ) : (
              <CircleCheck size={18} aria-hidden style={{ flexShrink: 0, marginTop: 2 }} />
            )}
            <Typography variant="body2" sx={{ color: 'text.primary' }}>
              {message.text}
            </Typography>
          </Box>
        )}
      </Box>
    </Box>
  );
}

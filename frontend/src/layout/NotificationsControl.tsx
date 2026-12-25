import Box from '@mui/material/Box';
import IconButton from '@mui/material/IconButton';
import Popover from '@mui/material/Popover';
import Typography from '@mui/material/Typography';
import { Bell } from 'lucide-react';
import { useId, useState } from 'react';
import { useMatch as useRouteMatch } from 'react-router';
import { useFeaturedMatch, useMatchesGlance } from '../features/matches/useMatches';
import { useWicketAlerts } from '../features/push/useWicketAlerts';
import { WicketAlertsPanel } from '../features/push/WicketAlertsPanel';

/** The notifications panel: wicket alerts for the match on screen, or else the featured one. */
export function NotificationsControl() {
  const titleId = useId();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);

  return (
    <>
      <IconButton
        aria-label="Notifications"
        aria-haspopup="dialog"
        aria-expanded={anchor !== null}
        onClick={(event) => setAnchor(event.currentTarget)}
      >
        <Bell size={21} strokeWidth={1.75} />
      </IconButton>
      <Popover
        anchorEl={anchor}
        open={anchor !== null}
        onClose={() => setAnchor(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
        slotProps={{
          paper: { role: 'dialog', 'aria-labelledby': titleId, sx: { width: 340, mt: 1 } },
        }}
      >
        <Box sx={{ p: 2.5 }}>
          <Typography id={titleId} variant="h2">
            Notifications
          </Typography>
          <WicketAlerts />
        </Box>
      </Popover>
    </>
  );
}

/** Mounted only while the panel is open, so the browser is asked about nothing before. */
function WicketAlerts() {
  const routeMatchId = useRouteMatch('/matches/:matchId')?.params.matchId ?? null;
  const featured = useFeaturedMatch().data ?? null;
  const matches = useMatchesGlance();
  const matchId = routeMatchId ?? featured;
  const match = matches?.find(({ id }) => id === matchId);
  const matchName = match ? `${match.sides[0].team.name} v ${match.sides[1].team.name}` : null;
  const alerts = useWicketAlerts(match ? match.id : null);

  return (
    <WicketAlertsPanel
      matchName={matchName}
      status={alerts.status}
      message={alerts.message}
      isWorking={alerts.isWorking}
      onEnable={() => void alerts.enable()}
      onDisable={() => void alerts.disable()}
    />
  );
}

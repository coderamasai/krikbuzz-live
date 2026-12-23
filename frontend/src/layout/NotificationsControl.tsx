import Box from '@mui/material/Box';
import IconButton from '@mui/material/IconButton';
import Popover from '@mui/material/Popover';
import Typography from '@mui/material/Typography';
import { Bell } from 'lucide-react';
import { useId, useState } from 'react';

/** The API sends no notifications yet, so the panel says that there are none. */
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
          paper: { role: 'dialog', 'aria-labelledby': titleId, sx: { width: 320, mt: 1 } },
        }}
      >
        <Box sx={{ p: 2.5 }}>
          <Typography id={titleId} variant="h2">
            Notifications
          </Typography>
          <Typography variant="body2" sx={{ mt: 1, color: 'text.secondary' }}>
            Nothing yet. Wickets, results and settled predictions will show up here once match
            updates are switched on.
          </Typography>
        </Box>
      </Popover>
    </>
  );
}

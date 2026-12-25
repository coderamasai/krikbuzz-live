import Button from '@mui/material/Button';
import Snackbar from '@mui/material/Snackbar';
import { useEffect, useState } from 'react';
import { APP_UPDATED_EVENT } from './registerServiceWorker';

/**
 * Offers a reload once a new version of the app has been installed in the background, so that
 * nobody stays on an old one. New pages already come from the new version.
 */
export function UpdateReadyNotice() {
  const [isOpen, setOpen] = useState(false);
  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(APP_UPDATED_EVENT, show);
    return () => window.removeEventListener(APP_UPDATED_EVENT, show);
  }, []);

  return (
    <Snackbar
      open={isOpen}
      onClose={(_event, reason) => {
        if (reason !== 'clickaway') setOpen(false);
      }}
      message="A new version of Krikbuzz Live is ready."
      action={
        <Button color="primary" size="small" onClick={() => window.location.reload()}>
          Reload
        </Button>
      }
    />
  );
}

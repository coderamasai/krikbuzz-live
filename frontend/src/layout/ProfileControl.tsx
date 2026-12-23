import Avatar from '@mui/material/Avatar';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Divider from '@mui/material/Divider';
import IconButton from '@mui/material/IconButton';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import Typography from '@mui/material/Typography';
import { LogOut, UserRound } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { useSession, useSessionActions } from '../features/session/useSession';

/** Log in and sign up when signed out, and the account menu when signed in. */
export function ProfileControl() {
  const session = useSession();
  const { end } = useSessionActions();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);

  if (session.status === 'signedOut') {
    return (
      <Box sx={{ display: 'flex', gap: 1 }}>
        <Button component={Link} to="/login" sx={{ minWidth: 0, px: { xs: 1.25, sm: 2 } }}>
          Log in
        </Button>
        <Button
          component={Link}
          to="/signup"
          variant="contained"
          // Below this width there is no room; the navigation drawer has it instead.
          sx={{ display: { xs: 'none', md: 'inline-flex' } }}
        >
          Sign up
        </Button>
      </Box>
    );
  }

  const user = session.status === 'signedIn' ? session.user : null;
  const close = () => setAnchor(null);

  return (
    <>
      <IconButton
        aria-label="Your account"
        aria-haspopup="menu"
        aria-expanded={anchor !== null}
        onClick={(event) => setAnchor(event.currentTarget)}
      >
        <Avatar sx={{ width: 34, height: 34, fontSize: '0.9375rem' }}>
          {user ? user.name.charAt(0).toUpperCase() : <UserRound size={18} />}
        </Avatar>
      </IconButton>
      <Menu
        anchorEl={anchor}
        open={anchor !== null}
        onClose={close}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
        slotProps={{ paper: { sx: { width: 280, mt: 1 } } }}
      >
        <Box component="li" role="presentation" sx={{ px: 2.5, py: 1.5 }}>
          <Typography variant="h3" component="p" noWrap>
            {user ? user.name : 'Checking your account'}
          </Typography>
          <Typography variant="body2" noWrap sx={{ color: 'text.secondary' }}>
            {user ? user.email : 'This needs a connection to the API.'}
          </Typography>
          {user?.role === 'admin' && (
            <Typography variant="label" sx={{ color: 'primary.main' }}>
              Administrator
            </Typography>
          )}
        </Box>
        <Divider component="li" role="presentation" sx={{ mb: 0.75 }} />
        <MenuItem
          onClick={() => {
            close();
            end();
          }}
          sx={{ gap: 1.5 }}
        >
          <LogOut size={18} aria-hidden />
          Sign out
        </MenuItem>
      </Menu>
    </>
  );
}

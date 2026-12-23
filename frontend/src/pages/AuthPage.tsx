import Box from '@mui/material/Box';
import MuiLink from '@mui/material/Link';
import Typography from '@mui/material/Typography';
import { useMutation } from '@tanstack/react-query';
import { Link, Navigate, useLocation } from 'react-router';
import { logIn, signUp } from '../features/session/api';
import { AuthForm } from '../features/session/AuthForm';
import { authErrorMessage } from '../features/session/authErrorMessage';
import { useSession, useSessionActions } from '../features/session/useSession';
import type { AuthMode, AuthRequest } from '../features/session/validation';

const COPY = {
  login: {
    title: 'Log in',
    description: 'Welcome back. Pick up where the match is.',
    prompt: 'New to Krikbuzz Live?',
    linkTo: '/signup',
    linkLabel: 'Create an account',
  },
  signup: {
    title: 'Create account',
    description: 'One account for scores, predictions and questions.',
    prompt: 'Already have an account?',
    linkTo: '/login',
    linkLabel: 'Log in',
  },
};

/** Where the user came from, if a page of the application sent them here to log in. */
function readReturnPath(state: unknown): string {
  const isKnown = typeof state === 'object' && state !== null && 'from' in state;
  return isKnown && typeof state.from === 'string' ? state.from : '/';
}

export function AuthPage({ mode }: { mode: AuthMode }) {
  const { state } = useLocation() as { state: unknown };
  const { title, description, prompt, linkTo, linkLabel } = COPY[mode];
  const session = useSession();
  const { start } = useSessionActions();
  const { mutate, isPending, error } = useMutation({
    mutationFn: (request: AuthRequest) =>
      request.mode === 'signup' ? signUp(request.body) : logIn(request.body),
    onSuccess: start,
  });

  if (session.status === 'signedIn') return <Navigate to={readReturnPath(state)} replace />;

  return (
    <>
      <title>{`${title} | Krikbuzz Live`}</title>
      <Typography variant="h1" sx={{ fontSize: '2.375rem' }}>
        {title}
      </Typography>
      <Typography sx={{ mt: 1.5, mb: 4, color: 'text.secondary' }}>{description}</Typography>
      <AuthForm
        mode={mode}
        onSubmit={(request) => mutate(request)}
        isPending={isPending}
        error={error ? authErrorMessage(error) : undefined}
      />
      <Box sx={{ mt: 3.5, pt: 3, borderTop: 1, borderColor: 'divider' }}>
        <Typography variant="body2" sx={{ color: 'text.secondary' }}>
          {prompt}{' '}
          <MuiLink component={Link} to={linkTo} state={state} sx={{ fontWeight: 600 }}>
            {linkLabel}
          </MuiLink>
        </Typography>
      </Box>
    </>
  );
}

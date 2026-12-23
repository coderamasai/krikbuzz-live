import type { AuthResponse, PublicUser } from '@krikbuzz/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { useCallback, useEffect } from 'react';
import { useAppDispatch, useAppSelector } from '../../app/hooks';
import { fetchCurrentUser } from './api';
import { selectToken, signedIn, signedOut } from './sessionSlice';

export const CURRENT_USER = ['currentUser'];

const isRejected = (error: unknown) => isAxiosError(error) && error.response?.status === 401;

export type Session =
  | { status: 'signedOut' }
  /** There is a token, and the API has not confirmed it yet or cannot be reached. */
  | { status: 'unconfirmed' }
  | { status: 'signedIn'; user: PublicUser };

/** The current user, as confirmed by the API. An expired or refused token signs the user out. */
export function useSession(): Session {
  const token = useAppSelector(selectToken);
  const dispatch = useAppDispatch();
  const { data: user, error } = useQuery({
    queryKey: CURRENT_USER,
    queryFn: ({ signal }) => fetchCurrentUser(token ?? '', signal),
    enabled: token !== null,
    staleTime: 5 * 60_000,
    retry: (failures, failure) => !isRejected(failure) && failures < 1,
  });
  const tokenRejected = token !== null && isRejected(error);

  useEffect(() => {
    if (tokenRejected) dispatch(signedOut());
  }, [tokenRejected, dispatch]);

  if (token === null || tokenRejected) return { status: 'signedOut' };
  return user ? { status: 'signedIn', user } : { status: 'unconfirmed' };
}

export function useSessionActions() {
  const dispatch = useAppDispatch();
  const queryClient = useQueryClient();

  const start = useCallback(
    ({ token, user }: AuthResponse) => {
      queryClient.setQueryData(CURRENT_USER, user);
      dispatch(signedIn(token));
    },
    [dispatch, queryClient],
  );
  const end = useCallback(() => {
    dispatch(signedOut());
    queryClient.removeQueries({ queryKey: CURRENT_USER });
  }, [dispatch, queryClient]);

  return { start, end };
}

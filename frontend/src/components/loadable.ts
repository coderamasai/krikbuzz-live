/** Data that a view shows, in each state it can be in. */
export type Loadable<T> =
  | { status: 'loading' }
  | { status: 'error'; onRetry: () => void }
  | {
      status: 'ready';
      data: T;
      /** The data was loaded before, and looking for newer data has failed since. */
      isOutdated?: boolean;
    };

interface Query<T> {
  data: T | undefined;
  isRefetchError: boolean;
  errorUpdateCount: number;
  refetch: () => Promise<unknown>;
}

export function toLoadable<T, U>(query: Query<T>, view: (data: T) => U): Loadable<U> {
  const { data, isRefetchError, errorUpdateCount, refetch } = query;
  if (data !== undefined) return { status: 'ready', data: view(data), isOutdated: isRefetchError };
  // Counts failures instead of asking for the current state, which goes back to
  // "pending" with every new attempt and would make the page flicker.
  return errorUpdateCount > 0
    ? { status: 'error', onRetry: () => void refetch() }
    : { status: 'loading' };
}

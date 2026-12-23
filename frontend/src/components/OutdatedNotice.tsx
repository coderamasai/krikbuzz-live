import { ErrorState } from './ErrorState';

/** Stands above data that is still shown although it can no longer be updated. */
export function OutdatedNotice() {
  return (
    <ErrorState
      title="Live updates have stopped"
      description="You see the last score that arrived. New scores will show up here as soon as the connection is back."
    />
  );
}

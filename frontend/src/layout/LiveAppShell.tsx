import { useMatchesGlance } from '../features/matches/useMatches';
import { AppShell } from './AppShell';

/** The shell of the real application, which knows how many matches are in play. */
export function LiveAppShell() {
  const matches = useMatchesGlance();
  return (
    <AppShell
      liveMatches={matches?.filter(({ status, isPaused }) => status === 'live' && !isPaused).length}
    />
  );
}

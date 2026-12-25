import { useMatchesGlance } from '../features/matches/useMatches';
import { OfflineBanner } from '../features/offline/OfflineBanner';
import { useOnlineStatus } from '../features/offline/useOnlineStatus';
import { useOfflineScorecardKeeper } from '../features/offline/useOfflineScorecard';
import { UpdateReadyNotice } from '../pwa/UpdateReadyNotice';
import { AppShell } from './AppShell';

/**
 * The shell of the real application, which knows how many matches are in play, says when the
 * browser is offline, and keeps the last score of each match for when it is.
 */
export function LiveAppShell() {
  const matches = useMatchesGlance();
  const isOnline = useOnlineStatus();
  useOfflineScorecardKeeper();
  return (
    <>
      <AppShell
        // Offline, the list is an old one: nothing is said to be live.
        liveMatches={
          isOnline
            ? matches?.filter(({ status, isPaused }) => status === 'live' && !isPaused).length
            : undefined
        }
        banner={<OfflineBanner />}
      />
      <UpdateReadyNotice />
    </>
  );
}

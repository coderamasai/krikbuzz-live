/** The matches whose wickets this browser asked for. The browser has one subscription for all. */
export const FOLLOWED_MATCHES_KEY = 'krikbuzz-live.wicket-alerts.v1';

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readFollowedMatches(): string[] {
  try {
    const parsed: unknown = JSON.parse(storage()?.getItem(FOLLOWED_MATCHES_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

function write(matchIds: string[]): void {
  try {
    storage()?.setItem(FOLLOWED_MATCHES_KEY, JSON.stringify(matchIds));
  } catch {
    // Without storage the switch forgets its state on reload; the alerts still arrive.
  }
}

export function followMatch(matchId: string): void {
  const followed = readFollowedMatches();
  if (!followed.includes(matchId)) write([...followed, matchId]);
}

/** @returns the matches still followed */
export function unfollowMatch(matchId: string): string[] {
  const remaining = readFollowedMatches().filter((id) => id !== matchId);
  write(remaining);
  return remaining;
}

export function forgetFollowedMatches(): void {
  write([]);
}

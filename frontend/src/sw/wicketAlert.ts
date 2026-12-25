/** What a push message turns into: the arguments of `showNotification`. */
export interface NotificationToShow {
  title: string;
  options: {
    body: string;
    tag: string;
    icon: string;
    badge: string;
    data: { url: string };
  };
}

const ICON = '/icons/icon-192.png';
const BADGE = '/icons/badge-96.png';
const MATCH_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** The page of a match in this app. */
export const matchUrl = (matchId: string): string => `/matches/${encodeURIComponent(matchId)}`;

const isText = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= max;

/**
 * The notification of a wicket alert from the API, checked as the shared contract describes it
 * (see `wicketAlertPayloadSchema`). Null for anything else.
 */
export function toWicketNotification(data: unknown): NotificationToShow | null {
  const alert = data as Record<string, unknown> | null;
  if (typeof alert !== 'object' || alert === null || alert['type'] !== 'wicket') return null;
  const { matchId, sequence, title, body } = alert;
  if (typeof matchId !== 'string' || matchId.length > 64 || !MATCH_ID.test(matchId)) return null;
  if (typeof sequence !== 'number' || !Number.isInteger(sequence) || sequence < 1) return null;
  if (!isText(title, 120) || !isText(body, 240)) return null;
  return {
    title,
    options: {
      body,
      // One notification for each wicket: the same one delivered twice replaces itself.
      tag: `wicket-${matchId}-${sequence}`,
      icon: ICON,
      badge: BADGE,
      data: { url: matchUrl(matchId) },
    },
  };
}

/**
 * Browsers want every push message to show something. A message that is not a wicket alert
 * (none is ever sent) says only where to look, and makes up nothing about the match.
 */
export const UNREADABLE_PUSH: NotificationToShow = {
  title: 'Krikbuzz Live',
  options: {
    body: 'Open Krikbuzz Live for the latest score.',
    tag: 'krikbuzz-live-update',
    icon: ICON,
    badge: BADGE,
    data: { url: '/' },
  },
};

/** Where a click on a notification leads: a page of this site, never another one. */
export function clickTarget(data: unknown, origin: string): string {
  const url = (data as { url?: unknown } | null)?.url;
  if (typeof url !== 'string' || !url.startsWith('/') || url.startsWith('//')) return `${origin}/`;
  const target = new URL(url, origin);
  return target.origin === origin ? target.href : `${origin}/`;
}

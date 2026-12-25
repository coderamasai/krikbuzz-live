import { PUSH_RATE_LIMIT } from '@krikbuzz/shared';
import { isAxiosError } from 'axios';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useAppSelector } from '../../app/hooks';
import { selectToken } from '../session/sessionSlice';
import {
  deletePushSubscription,
  fetchPushKey,
  savePushSubscription,
  UnsupportedPushServiceError,
} from './api';
import { followMatch, readFollowedMatches, unfollowMatch } from './followedMatches';
import { isSubscribedWith, keyBytes, pushSupport } from './pushSupport';

/** Where the switch for wicket alerts stands on this device. */
export type WicketAlertsStatus =
  | 'checking'
  /** The browser cannot get push notifications at all. */
  | 'unsupported'
  /** Safari on iPhone and iPad: only after adding the app to the Home Screen. */
  | 'needs-install'
  /** The page has no service worker: a development build, or one that failed to start. */
  | 'no-service-worker'
  | 'signed-out'
  /** The fan, or the browser, has blocked notifications for this site. */
  | 'denied'
  /** The server has no VAPID keys. */
  | 'unavailable'
  | 'off'
  | 'on';

export interface WicketAlertsMessage {
  kind: 'success' | 'error';
  text: string;
}

/** A service worker that has not started in this time is taken to be missing. */
const SERVICE_WORKER_WAIT_MS = 5_000;

async function serviceWorker(): Promise<ServiceWorkerRegistration | null> {
  const timeout = new Promise<null>((resolve) =>
    setTimeout(() => resolve(null), SERVICE_WORKER_WAIT_MS),
  );
  return Promise.race([navigator.serviceWorker.ready, timeout]);
}

class StatusError extends Error {
  constructor(
    readonly status: WicketAlertsStatus,
    message: string,
  ) {
    super(message);
  }
}

const UNAVAILABLE = 'Wicket alerts aren’t available on this server right now.';

/** What went wrong, in words for the fan. */
function problem(error: unknown): { status?: WicketAlertsStatus; text: string } {
  if (error instanceof StatusError) return { status: error.status, text: error.message };
  if (error instanceof UnsupportedPushServiceError) {
    return { text: 'This browser’s push service isn’t supported, so alerts can’t be sent to it.' };
  }
  if (error instanceof DOMException && error.name === 'NotAllowedError') {
    return { status: 'denied', text: 'Notifications are blocked for this site.' };
  }
  if (isAxiosError(error)) {
    const status = error.response?.status;
    if (status === undefined) {
      return { text: 'Krikbuzz Live can’t be reached. Check your connection and try again.' };
    }
    if (status === 401)
      return { status: 'signed-out', text: 'Your login has expired. Log in again.' };
    if (status === 503) return { status: 'unavailable', text: UNAVAILABLE };
    if (status === 429) {
      const seconds = Number(error.response?.headers['retry-after']) || PUSH_RATE_LIMIT.seconds;
      return { text: `Too many changes in a short time. Try again in ${seconds} seconds.` };
    }
  }
  return { text: 'Wicket alerts couldn’t be changed. Try again.' };
}

/**
 * The switch for the wicket alerts of one match on this device: asks for permission only when
 * the fan turns it on, subscribes the browser with the server's VAPID key, and hands the
 * subscription to the API for the signed-in fan. Turning it off takes the match off on the
 * server, and the browser's subscription too once no other match is followed.
 */
export function useWicketAlerts(matchId: string | null) {
  const token = useAppSelector(selectToken);
  const [status, setStatus] = useState<WicketAlertsStatus>('checking');
  const [message, setMessage] = useState<WicketAlertsMessage | null>(null);
  const [isWorking, setWorking] = useState(false);
  const synced = useRef(new Set<string>());

  useEffect(() => {
    let isCurrent = true;
    const settle = (next: WicketAlertsStatus) => {
      if (isCurrent) setStatus(next);
    };
    void (async () => {
      const support = pushSupport();
      if (support !== 'supported') return settle(support);
      if (!token) return settle('signed-out');
      if (Notification.permission === 'denied') return settle('denied');
      const registration = await serviceWorker();
      if (!registration) return settle('no-service-worker');
      const subscription = await registration.pushManager.getSubscription();
      const isOn = !!subscription && !!matchId && readFollowedMatches().includes(matchId);
      settle(isOn ? 'on' : 'off');
      // Once a visit, the server hears again of a subscription it may have lost, or that now
      // belongs to another fan who signed in on this device.
      if (isOn && !synced.current.has(matchId)) {
        synced.current.add(matchId);
        await savePushSubscription(matchId, subscription.toJSON(), token).catch(
          (error: unknown) => {
            if (isCurrent && problem(error).status === 'unavailable') {
              setMessage({ kind: 'error', text: UNAVAILABLE });
            }
          },
        );
      }
    })().catch(() => settle('off'));
    return () => {
      isCurrent = false;
    };
  }, [matchId, token]);

  const fail = useCallback((error: unknown) => {
    const { status: next, text } = problem(error);
    if (next) setStatus(next);
    setMessage({ kind: 'error', text });
  }, []);

  const enable = useCallback(async () => {
    if (!matchId) return;
    if (!token) {
      setStatus('signed-out');
      return;
    }
    setMessage(null);
    setWorking(true);
    try {
      // First, while the click still counts as the fan's own action: browsers ask for that.
      const permission = await Notification.requestPermission();
      if (permission === 'denied')
        throw new StatusError('denied', 'Notifications are blocked for this site.');
      if (permission !== 'granted') {
        throw new StatusError(
          'off',
          'Notifications weren’t allowed, so wicket alerts are still off.',
        );
      }
      const key = keyBytes(await fetchPushKey(token));
      const registration = await serviceWorker();
      if (!registration) {
        throw new StatusError(
          'no-service-worker',
          'The app isn’t ready for alerts yet. Reload and try again.',
        );
      }
      let subscription = await registration.pushManager.getSubscription();
      if (subscription && !isSubscribedWith(subscription, key)) {
        await subscription.unsubscribe();
        subscription = null;
      }
      subscription ??= await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: key,
      });
      await savePushSubscription(matchId, subscription.toJSON(), token);
      followMatch(matchId);
      synced.current.add(matchId);
      setStatus('on');
      setMessage({
        kind: 'success',
        text: 'Wicket alerts are on. This device gets a notification when a wicket falls.',
      });
    } catch (error) {
      fail(error);
    } finally {
      setWorking(false);
    }
  }, [matchId, token, fail]);

  const disable = useCallback(async () => {
    if (!matchId) return;
    setMessage(null);
    setWorking(true);
    try {
      const registration = await serviceWorker();
      const subscription = await registration?.pushManager.getSubscription();
      const remaining = unfollowMatch(matchId);
      let serverError: { cause: unknown } | null = null;
      if (subscription && token) {
        try {
          await deletePushSubscription(matchId, subscription.endpoint, token);
        } catch (error) {
          serverError = { cause: error };
        }
      }
      // Without a subscription the push service refuses every message, and the server then
      // forgets it: so the alerts stop even if the server could not be told just now.
      if (subscription && remaining.length === 0) await subscription.unsubscribe();
      else if (serverError) {
        // Other matches keep the subscription, so this one stays on until the server knows.
        followMatch(matchId);
        fail(serverError.cause);
        return;
      }
      setStatus('off');
      setMessage({ kind: 'success', text: 'Wicket alerts are off on this device.' });
    } catch (error) {
      fail(error);
    } finally {
      setWorking(false);
    }
  }, [matchId, token, fail]);

  return { status, message, isWorking, enable, disable };
}

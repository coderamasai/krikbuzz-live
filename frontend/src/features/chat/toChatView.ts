import type { ChatMessage } from '@krikbuzz/shared';
import { canLoadEarlier, type ChatLog } from './chatLog';

/** One message as the panel shows it. */
export interface ChatEntry {
  id: string;
  sequence: number;
  author: string;
  text: string;
  /** ISO 8601, from the server. */
  postedAt: string;
  isOwn: boolean;
  /** The same fan posted the message before, a moment earlier: the name is not repeated. */
  continues: boolean;
}

/** Messages of one fan this close together are shown as one group. */
const GROUP_GAP_MS = 3 * 60_000;

export type EarlierState = 'none' | 'available' | 'loading' | 'failed';

export interface ChatView {
  entries: ChatEntry[];
  earlier: EarlierState;
}

function continues(previous: ChatMessage | undefined, message: ChatMessage): boolean {
  if (!previous || previous.user.id !== message.user.id) return false;
  return Date.parse(message.createdAt) - Date.parse(previous.createdAt) < GROUP_GAP_MS;
}

export function toChatView(
  log: ChatLog,
  userId: string | null,
  earlier: { isLoading: boolean; hasFailed: boolean },
): ChatView {
  const { messages } = log;
  let state: EarlierState = 'none';
  if (canLoadEarlier(log)) {
    state = earlier.isLoading ? 'loading' : earlier.hasFailed ? 'failed' : 'available';
  }
  return {
    entries: messages.map((message, index) => ({
      id: message.id,
      sequence: message.sequence,
      author: message.user.name,
      text: message.text,
      postedAt: message.createdAt,
      isOwn: message.user.id === userId,
      continues: continues(messages[index - 1], message),
    })),
    earlier: state,
  };
}

/** The time of a message, with the day as well if it was not posted today. */
export function formatPostedAt(
  postedAt: string,
  options: { now?: Date; locale?: string; timeZone?: string } = {},
): string {
  const { now = new Date(), locale, timeZone } = options;
  const date = new Date(postedAt);
  const time = date.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit', timeZone });
  const day = (when: Date) =>
    when.toLocaleDateString(locale, { day: 'numeric', month: 'short', timeZone });
  return day(date) === day(now) ? time : `${day(date)}, ${time}`;
}

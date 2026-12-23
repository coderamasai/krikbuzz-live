import { useState } from 'react';
import type { ChatLog } from './chatLog';

/**
 * Messages from others that arrived while the chat was closed. What was there when the page
 * opened counts as read.
 */
export function useUnread(log: ChatLog | undefined, isOpen: boolean, userId: string | null) {
  const newest = log?.messages.at(-1)?.sequence ?? 0;
  const [seenThrough, setSeenThrough] = useState<number | null>(null);
  if (log && (seenThrough === null || (isOpen && seenThrough !== newest))) {
    setSeenThrough(newest);
  }
  if (!log || isOpen || seenThrough === null) return 0;
  return log.messages.filter(({ sequence, user }) => sequence > seenThrough && user.id !== userId)
    .length;
}

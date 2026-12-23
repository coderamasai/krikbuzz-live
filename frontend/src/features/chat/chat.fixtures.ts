import type { ChatMessage, ChatPage } from '@krikbuzz/shared';

export const ASHA = { id: '3f0f7a52-6d1c-4a8e-9a55-0d8c2f2d7b11', name: 'Asha Rao' };
export const DEV = { id: '7c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f', name: 'Dev Malhotra' };

const START = Date.parse('2026-12-22T14:00:00.000Z');

/** A message as the API sends it, posted `sequence` minutes after the first one. */
export function chatMessage(sequence: number, changes: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id: `00000000-0000-4000-8000-${String(sequence).padStart(12, '0')}`,
    sequence,
    matchId: 'demo',
    user: sequence % 2 === 0 ? DEV : ASHA,
    text: `Message ${sequence}`,
    createdAt: new Date(START + sequence * 60_000).toISOString(),
    ...changes,
  };
}

export const chatMessages = (first: number, last: number) =>
  Array.from({ length: Math.max(0, last - first + 1) }, (_, index) => chatMessage(first + index));

/** A page as the API sends it, from a chat that has `lastSequence` messages. */
export function chatPage(
  first: number,
  last: number,
  lastSequence = last,
  changes: Partial<ChatPage> = {},
): ChatPage {
  const messages = chatMessages(first, last);
  return {
    matchId: 'demo',
    messages,
    hasEarlier: messages.length > 0 && first > 1,
    hasLater: last < lastSequence,
    lastSequence,
    ...changes,
  };
}

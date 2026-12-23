import type { ChatMessage, ChatPage } from '@krikbuzz/shared';

/**
 * As many messages as a page keeps while new ones arrive. The oldest are let go, and can be
 * read again from the API.
 */
export const MOST_KEPT = 1_000;

/** The chat of a match as far as the page knows it. */
export interface ChatLog {
  /** In order of sequence number, each once. */
  readonly messages: readonly ChatMessage[];
  /** There are older messages than the first one here. */
  readonly hasEarlier: boolean;
  /**
   * Nothing is missing up to this sequence number. The server numbers the messages of a match
   * without gaps, so a message after a gap shows that some were missed.
   */
  readonly through: number;
}

/** The newest messages of a match, as the API sends them first. */
export function fromLatestPage(page: ChatPage): ChatLog {
  return {
    messages: page.messages,
    hasEarlier: page.hasEarlier,
    through: page.messages.at(-1)?.sequence ?? page.lastSequence,
  };
}

function inOrder(messages: Iterable<ChatMessage>): ChatMessage[] {
  const bySequence = new Map<number, ChatMessage>();
  for (const message of messages) bySequence.set(message.sequence, message);
  return [...bySequence.values()].sort((a, b) => a.sequence - b.sequence);
}

/** Messages that follow on from `through` without a gap move it forward. */
function advance(messages: readonly ChatMessage[], through: number): number {
  for (const { sequence } of messages) {
    if (sequence <= through) continue;
    if (sequence !== through + 1) break;
    through = sequence;
  }
  return through;
}

/**
 * Adds newer messages, in order and each once. The same log comes back if none of them is
 * new, so that nothing is drawn again for a message that arrived twice.
 */
export function withMessages(log: ChatLog, incoming: readonly ChatMessage[]): ChatLog {
  const known = new Set(log.messages.map(({ sequence }) => sequence));
  if (incoming.every(({ sequence }) => known.has(sequence))) return log;
  const messages = inOrder([...log.messages, ...incoming]);
  // Counted before old messages are let go, so that a long catch-up always moves on.
  const through = advance(messages, log.through);
  if (messages.length <= MOST_KEPT) return { ...log, messages, through };
  return { messages: messages.slice(-MOST_KEPT), hasEarlier: true, through };
}

/**
 * What a request to the API brought, put together with what arrived over the live connection
 * while it was on its way.
 */
export function combine(current: ChatLog, loaded: ChatLog): ChatLog {
  const messages = inOrder([...current.messages, ...loaded.messages]);
  const through = advance(messages, Math.max(current.through, loaded.through));
  // Only the log that holds the first message can say whether there are older ones.
  const first = messages[0]?.sequence;
  const holders = [current, loaded].filter((log) => log.messages[0]?.sequence === first);
  const hasEarlier = holders.length > 0 && holders.every((log) => log.hasEarlier);
  if (messages.length <= MOST_KEPT) return { messages, hasEarlier, through };
  return { messages: messages.slice(-MOST_KEPT), hasEarlier: true, through };
}

/** Adds a page of older messages, which the reader asked for. They are kept. */
export function withEarlier(log: ChatLog, page: ChatPage): ChatLog {
  return {
    ...log,
    messages: inOrder([...page.messages, ...log.messages]),
    hasEarlier: page.hasEarlier,
  };
}

/** Whether the reader can still be offered older messages. */
export const canLoadEarlier = (log: ChatLog): boolean =>
  log.hasEarlier && log.messages.length < MOST_KEPT;

/** Some messages were missed: one arrived that does not follow on from the others. */
export const hasGap = (log: ChatLog): boolean => (log.messages.at(-1)?.sequence ?? 0) > log.through;

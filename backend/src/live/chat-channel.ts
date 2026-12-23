import type { ChatMessage, ChatMessageEvent } from '@krikbuzz/shared';
import type { ChatService } from '../chat/chat.service.js';
import type { Limiter } from '../common/limiter.js';
import type { ProblemLog } from '../common/problem-log.js';
import type { ClientLink } from './client-link.js';
import { NumberedChannel, NumberedFollower, type NumberedKind } from './numbered-channel.js';

/** Where the channel reads what is committed. */
export type ChatSource = Pick<ChatService, 'lastSequences' | 'messagesAfter'>;

const numberOf = (event: ChatMessageEvent) => event.message.sequence;

const CHAT: NumberedKind<ChatMessage, ChatMessageEvent> = {
  name: 'the chat',
  toEvent: (matchId, message) => ({ type: 'chat:message', matchId, message }),
  numberOf,
};

/** One connected client, and how far it has come in the chat. */
export class ChatFollower extends NumberedFollower<ChatMessageEvent> {
  constructor(link: ClientLink, cursor: number) {
    super(link, cursor, numberOf);
  }
}

/**
 * Brings the approved chat messages of one match to the clients that asked for them, in the
 * order of their numbers, without a gap and without a message twice: see
 * {@link NumberedChannel}. Blocked messages have no number, and so never reach this channel.
 */
export class ChatChannel extends NumberedChannel<ChatMessage, ChatMessageEvent> {
  constructor(
    matchId: string,
    source: ChatSource,
    replays: Limiter,
    problems: ProblemLog,
    retryDelayMs?: number,
  ) {
    super(
      matchId,
      {
        lastSequences: (matchIds) => source.lastSequences(matchIds),
        itemsAfter: (id, after, limit) => source.messagesAfter(id, after, limit),
      },
      CHAT,
      replays,
      problems,
      retryDelayMs,
    );
  }

  /** @param cursor the last message that the client has, at most the newest one */
  add(link: ClientLink, cursor: number): ChatFollower {
    return this.follow(new ChatFollower(link, cursor));
  }
}

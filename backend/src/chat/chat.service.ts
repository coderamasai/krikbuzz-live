import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { ChatPage, ChatQuery, ChatMessage as ChatMessageView } from '@krikbuzz/shared';
import { DataSource, type EntityManager } from 'typeorm';
import { isUniqueViolation } from '../common/is-unique-violation.js';
import { Limiter } from '../common/limiter.js';
import { MatchChanges } from '../matches/match-changes.service.js';
import { Match } from '../matches/match.entity.js';
import { ModerationUnavailableError } from '../moderation/content-moderator.js';
import { ModerationService } from '../moderation/moderation.service.js';
import type { User } from '../users/user.entity.js';
import {
  IdempotencyKeyReusedException,
  MessageRejectedException,
  ModerationUnavailableException,
} from './chat-errors.js';
import { ChatMessage } from './chat-message.entity.js';
import { ChatRateLimiter } from './chat-rate-limiter.js';

/**
 * Database work for sending messages, from this process at the same time. A rush of
 * messages then waits here and leaves connections for balls and predictions.
 */
const QUERIES_AT_ONCE = 3;

interface MessageRow {
  id: string;
  sequence: number;
  match_id: string;
  user_id: string;
  user_name: string;
  message_text: string;
  created_at: Date;
}

/** Only approved messages have a sequence number, so any condition on it leaves out the rest. */
const SELECT_MESSAGES = `
  SELECT m.id, m.sequence, m.match_id, m.user_id, u.name AS user_name, m.message_text, m.created_at
  FROM chat_messages m JOIN users u ON u.id = m.user_id`;

const toView = (row: MessageRow): ChatMessageView => ({
  id: row.id,
  sequence: row.sequence,
  matchId: row.match_id,
  user: { id: row.user_id, name: row.user_name },
  text: row.message_text,
  createdAt: row.created_at.toISOString(),
});

@Injectable()
export class ChatService {
  private readonly logger = new Logger(ChatService.name);
  private readonly queries = new Limiter(QUERIES_AT_ONCE);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly rateLimiter: ChatRateLimiter,
    private readonly moderation: ModerationService,
    private readonly changes: MatchChanges,
  ) {}

  /**
   * Checks a message and posts it if it is allowed. The order is chosen so that the cheap
   * checks protect the expensive ones: the match, a repeated request, the rate limit, and
   * only then the moderator. No transaction is open while the moderator thinks.
   * @param text validated and tidied up by chatTextSchema
   * @param idempotencyKey makes a retry return the first answer
   */
  async send(
    user: User,
    matchId: string,
    text: string,
    idempotencyKey?: string,
  ): Promise<ChatMessageView> {
    const earlier = await this.queries.run(async () => {
      await this.assertMatch(this.dataSource.manager, matchId);
      const found = idempotencyKey ? await this.findByKey(user.id, idempotencyKey) : null;
      // A retry of a request that has been answered is not another message.
      if (!found) await this.rateLimiter.consume(user.id);
      return found;
    });
    if (earlier) return this.repeat(earlier, user, matchId, text);

    const verdict = await this.moderate(text);
    if (!verdict.allowed) {
      const category = verdict.category ?? 'other';
      await this.queries.run(() =>
        this.storeBlocked(user.id, matchId, text, category, idempotencyKey),
      );
      // Never the text: the log is not the place for what was too bad to publish.
      this.logger.log(`Blocked a chat message in match ${matchId} (${category})`);
      throw new MessageRejectedException();
    }

    const message = await this.queries.run(() =>
      this.storeApproved(user, matchId, text, idempotencyKey),
    );
    // The message has been committed, so the news is true.
    this.changes.announce(matchId, 'chat');
    return message;
  }

  /** A page of the approved messages of a match, oldest first, as of one moment. */
  async list(matchId: string, { limit, before, after }: ChatQuery): Promise<ChatPage> {
    return this.dataSource.transaction('REPEATABLE READ', async (manager) => {
      await this.assertMatch(manager, matchId);
      const lastSequence = (await this.lastSequences([matchId], manager)).get(matchId) ?? 0;
      const exists = async (condition: string, sequence: number) => {
        const [row] = await manager.query<{ found: boolean }[]>(
          `SELECT EXISTS (SELECT 1 FROM chat_messages
             WHERE match_id = $1 AND sequence ${condition} $2) AS found`,
          [matchId, sequence],
        );
        return row?.found ?? false;
      };

      if (after !== undefined) {
        const rows = await manager.query<MessageRow[]>(
          `${SELECT_MESSAGES} WHERE m.match_id = $1 AND m.sequence > $2
           ORDER BY m.sequence LIMIT $3`,
          [matchId, after, limit + 1],
        );
        return {
          matchId,
          messages: rows.slice(0, limit).map(toView),
          hasEarlier: await exists('<=', after),
          hasLater: rows.length > limit,
          lastSequence,
        };
      }

      const rows = await manager.query<MessageRow[]>(
        `${SELECT_MESSAGES} WHERE m.match_id = $1 AND m.sequence IS NOT NULL
         ${before === undefined ? '' : 'AND m.sequence < $3'}
         ORDER BY m.sequence DESC LIMIT $2`,
        before === undefined ? [matchId, limit + 1] : [matchId, limit + 1, before],
      );
      return {
        matchId,
        messages: rows.slice(0, limit).reverse().map(toView),
        hasEarlier: rows.length > limit,
        hasLater: before !== undefined && (await exists('>=', before)),
        lastSequence,
      };
    });
  }

  /** The number of the newest message of each match, 0 without any. Cheap to ask often. */
  async lastSequences(
    matchIds: readonly string[],
    manager: EntityManager = this.dataSource.manager,
  ): Promise<Map<string, number>> {
    const rows = await manager.query<{ match_id: string; last: number }[]>(
      `SELECT asked.match_id, coalesce(counters.last_sequence, 0) AS last
       FROM unnest($1::text[]) AS asked (match_id)
       LEFT JOIN chat_counters counters ON counters.match_id = asked.match_id`,
      [matchIds],
    );
    return new Map(rows.map(({ match_id: matchId, last }) => [matchId, last]));
  }

  /** Approved messages after a sequence number, oldest first. For live connections. */
  async messagesAfter(matchId: string, after: number, limit: number): Promise<ChatMessageView[]> {
    const rows = await this.dataSource.query<MessageRow[]>(
      `${SELECT_MESSAGES} WHERE m.match_id = $1 AND m.sequence > $2
       ORDER BY m.sequence LIMIT $3`,
      [matchId, after, limit],
    );
    return rows.map(toView);
  }

  private async moderate(text: string) {
    try {
      return await this.moderation.check(text);
    } catch (error) {
      if (error instanceof ModerationUnavailableError) throw new ModerationUnavailableException();
      throw error;
    }
  }

  /**
   * Numbers and stores a message in one statement, and so in one transaction. The counter
   * of the match stays locked until the commit, so the next message waits for it and gets
   * the next number: the numbers become visible in their order, without gaps. The time is
   * taken after the lock, so it rises with the number.
   */
  private async storeApproved(
    user: User,
    matchId: string,
    text: string,
    idempotencyKey: string | undefined,
  ): Promise<ChatMessageView> {
    try {
      const [row] = await this.dataSource.query<
        Pick<MessageRow, 'id' | 'sequence' | 'created_at'>[]
      >(
        `WITH counter AS (
           INSERT INTO chat_counters AS counters (match_id, last_sequence) VALUES ($1, 1)
           ON CONFLICT (match_id) DO UPDATE SET last_sequence = counters.last_sequence + 1
           RETURNING last_sequence
         )
         INSERT INTO chat_messages
           (match_id, user_id, sequence, message_text, moderation_status, idempotency_key, created_at)
         SELECT $1, $2, last_sequence, $3, 'approved', $4, clock_timestamp() FROM counter
         RETURNING id, sequence, created_at`,
        [matchId, user.id, text, idempotencyKey ?? null],
      );
      return toView({
        ...row!,
        match_id: matchId,
        user_id: user.id,
        user_name: user.name,
        message_text: text,
      });
    } catch (error) {
      // The same request, sent twice at the same moment. The first one wins.
      if (idempotencyKey && isUniqueViolation(error, 'chat_messages_user_id_idempotency_key_key')) {
        const earlier = await this.findByKey(user.id, idempotencyKey);
        if (earlier) return this.repeat(earlier, user, matchId, text);
      }
      throw error;
    }
  }

  /** Kept, never shown: a retry gets the same answer without another question to the moderator. */
  private async storeBlocked(
    userId: string,
    matchId: string,
    text: string,
    category: string,
    idempotencyKey: string | undefined,
  ): Promise<void> {
    await this.dataSource.query(
      `INSERT INTO chat_messages
         (match_id, user_id, message_text, moderation_status, moderation_category, idempotency_key)
       VALUES ($1, $2, $3, 'blocked', $4, $5)
       ON CONFLICT ON CONSTRAINT chat_messages_user_id_idempotency_key_key DO NOTHING`,
      [matchId, userId, text, category.slice(0, 40), idempotencyKey ?? null],
    );
  }

  private findByKey(userId: string, idempotencyKey: string): Promise<ChatMessage | null> {
    return this.dataSource.manager.findOneBy(ChatMessage, { userId, idempotencyKey });
  }

  /** The answer that the first request with this key got. */
  private repeat(earlier: ChatMessage, user: User, matchId: string, text: string): ChatMessageView {
    if (earlier.matchId !== matchId || earlier.text !== text) {
      throw new IdempotencyKeyReusedException();
    }
    if (earlier.moderationStatus !== 'approved' || earlier.sequence === null) {
      throw new MessageRejectedException();
    }
    return toView({
      id: earlier.id,
      sequence: earlier.sequence,
      match_id: earlier.matchId,
      user_id: user.id,
      user_name: user.name,
      message_text: earlier.text,
      created_at: earlier.createdAt,
    });
  }

  private async assertMatch(manager: EntityManager, matchId: string): Promise<void> {
    if (!(await manager.existsBy(Match, { id: matchId }))) {
      throw new NotFoundException('Match not found');
    }
  }
}

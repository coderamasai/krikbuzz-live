import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { CHAT_RATE_LIMIT } from '@krikbuzz/shared';
import { DataSource } from 'typeorm';
import { consumeSlidingWindow } from '../common/sliding-window.js';
import { ChatRateLimitedException } from './chat-errors.js';

/**
 * At most {@link CHAT_RATE_LIMIT} messages for each user in any window of that length, for
 * all server processes together: see {@link consumeSlidingWindow}.
 */
@Injectable()
export class ChatRateLimiter {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /** @throws {ChatRateLimitedException} if the user has used up the limit */
  async consume(userId: string): Promise<void> {
    const wait = await consumeSlidingWindow(
      this.dataSource,
      'chat_rate_limits',
      userId,
      CHAT_RATE_LIMIT.messages,
      CHAT_RATE_LIMIT.seconds,
    );
    if (wait !== null) throw new ChatRateLimitedException(wait);
  }
}

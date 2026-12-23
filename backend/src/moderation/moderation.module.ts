import { Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import { ContentModerator, UnconfiguredModerator } from './content-moderator.js';
import { GroqModerator } from './groq-moderator.js';
import { ModerationService } from './moderation.service.js';

/** The one place that chooses the provider. Tests put a fake in its place. */
function createModerator(config: ConfigService<Env, true>): ContentModerator {
  const logger = new Logger('Moderation');
  const apiKey = config.get('GROQ_API_KEY', { infer: true });
  if (!apiKey) {
    logger.warn('GROQ_API_KEY is not set, so every chat message is refused (503).');
    return new UnconfiguredModerator();
  }
  const moderator = new GroqModerator({
    apiKey,
    model: config.get('GROQ_MODERATION_MODEL', { infer: true }),
    timeoutMs: config.get('GROQ_MODERATION_TIMEOUT_MS', { infer: true }),
  });
  logger.log(`Chat messages are checked by ${moderator.description}`);
  return moderator;
}

@Module({
  providers: [
    { provide: ContentModerator, inject: [ConfigService], useFactory: createModerator },
    {
      provide: ModerationService,
      inject: [ContentModerator],
      useFactory: (moderator: ContentModerator) => new ModerationService(moderator),
    },
  ],
  exports: [ModerationService],
})
export class ModerationModule {}

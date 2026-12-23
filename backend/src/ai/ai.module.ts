import { Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import { GroqLanguageModel } from './groq-language-model.js';
import {
  ASK_MODEL,
  COMMENTARY_MODEL,
  LanguageModel,
  SUMMARY_MODEL,
  UnconfiguredLanguageModel,
} from './language-model.js';

type ModelSettings = 'GROQ_COMMENTARY_MODEL' | 'GROQ_ASK_MODEL' | 'GROQ_SUMMARY_MODEL';
type TimeoutSettings =
  'GROQ_COMMENTARY_TIMEOUT_MS' | 'GROQ_ASK_TIMEOUT_MS' | 'GROQ_SUMMARY_TIMEOUT_MS';

/** The one place that chooses the provider. Tests put fakes in its place. */
function createModel(
  config: ConfigService<Env, true>,
  use: string,
  model: ModelSettings,
  timeout: TimeoutSettings,
  reservedRequests = 0,
): LanguageModel {
  const logger = new Logger('AI');
  const apiKey = config.get('GROQ_API_KEY', { infer: true });
  if (!apiKey) {
    logger.warn(`GROQ_API_KEY is not set, so ${use} gets no AI text.`);
    return new UnconfiguredLanguageModel();
  }
  const languageModel = new GroqLanguageModel({
    apiKey,
    model: config.get(model, { infer: true }),
    timeoutMs: config.get(timeout, { infer: true }),
    reservedRequests,
  });
  logger.log(`${use} uses Groq, model ${languageModel.model}`);
  return languageModel;
}

@Module({
  providers: [
    {
      provide: COMMENTARY_MODEL,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) =>
        createModel(config, 'Commentary', 'GROQ_COMMENTARY_MODEL', 'GROQ_COMMENTARY_TIMEOUT_MS'),
    },
    {
      provide: ASK_MODEL,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) =>
        createModel(config, 'Ask the Match', 'GROQ_ASK_MODEL', 'GROQ_ASK_TIMEOUT_MS'),
    },
    {
      provide: SUMMARY_MODEL,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) =>
        createModel(
          config,
          'Innings summaries',
          'GROQ_SUMMARY_MODEL',
          'GROQ_SUMMARY_TIMEOUT_MS',
          config.get('AI_SUMMARY_RESERVED_REQUESTS', { infer: true }),
        ),
    },
  ],
  exports: [COMMENTARY_MODEL, ASK_MODEL, SUMMARY_MODEL],
})
export class AiModule {}

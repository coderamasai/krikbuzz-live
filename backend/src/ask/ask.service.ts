import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import {
  ASK_ANSWER_MAX_LENGTH,
  ASK_CANNOT_VERIFY,
  ASK_RATE_LIMIT,
  type AskResponse,
} from '@krikbuzz/shared';
import { DataSource } from 'typeorm';
import { ASK_MODEL, LanguageModel, LanguageModelUnavailableError } from '../ai/language-model.js';
import { Limiter } from '../common/limiter.js';
import { consumeSlidingWindow } from '../common/sliding-window.js';
import type { User } from '../users/user.entity.js';
import { AskRateLimitedException, AssistantUnavailableException } from './ask-errors.js';
import { answerDirectly } from './ask-intents.js';
import { askRequest, checkAnswer } from './ask-prompt.js';
import { MatchContextService } from './match-context.service.js';

/**
 * Questions that this process puts to the model at the same time. More wait their turn, and
 * none of them holds a database connection while it waits: the context is read before.
 */
const MODEL_QUESTIONS_AT_ONCE = 4;
/** A rejected answer is asked for again only if the first one came quickly. */
const RETRY_BUDGET_MS = 4_000;

/**
 * Answers questions about a match from its verified data.
 *
 * The data comes from PostgreSQL through the MatchContextService, with every number worked out
 * in application code. Questions that have an exact answer get it from code, without the model:
 * the score, the top scorer, run rates, extras and the like. The rest go to the model together
 * with the context, and its answer is given to the fan only if every number and name in it can
 * be found in that context. The model explains the data. It is never its source.
 */
@Injectable()
export class AskService {
  private readonly logger = new Logger('AskTheMatch');
  private readonly questions = new Limiter(MODEL_QUESTIONS_AT_ONCE);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly contexts: MatchContextService,
    @Inject(ASK_MODEL) private readonly model: LanguageModel,
  ) {}

  /**
   * @param question validated and tidied up by askQuestionSchema
   * @throws {AskRateLimitedException} after too many questions
   * @throws {AssistantUnavailableException} if the model was needed and could not answer
   */
  async ask(user: User, matchId: string, question: string): Promise<AskResponse> {
    const started = Date.now();
    const wait = await consumeSlidingWindow(
      this.dataSource,
      'ask_rate_limits',
      user.id,
      ASK_RATE_LIMIT.questions,
      ASK_RATE_LIMIT.seconds,
    );
    if (wait !== null) throw new AskRateLimitedException(wait);

    const context = await this.contexts.build(matchId);
    const { intent, answer } = answerDirectly(question, context);
    // Never the question: it is the fan's own text, and the logs are not the place for it.
    if (answer !== null) {
      this.logger.debug(`Answered (${intent}) from the data in ${Date.now() - started} ms`);
      return { answer: fit(answer) };
    }
    const explained = await this.explain(context, question, started);
    this.logger.debug(`Answered (${intent}) with the model in ${Date.now() - started} ms`);
    return { answer: fit(explained) };
  }

  private async explain(
    context: Awaited<ReturnType<MatchContextService['build']>>,
    question: string,
    started: number,
  ): Promise<string> {
    // Out of quota: the provider has said so, and asking again would only be refused.
    if (this.model.pausedUntil() > Date.now()) throw new AssistantUnavailableException();
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      let text: string;
      try {
        ({ text } = await this.questions.run(() =>
          this.model.complete(askRequest(context, question)),
        ));
      } catch (error) {
        if (!(error instanceof LanguageModelUnavailableError)) throw error;
        this.logger.warn(`The Ask the Match model failed (${error.reason})`);
        throw new AssistantUnavailableException();
      }
      const check = checkAnswer(text, context);
      if (check.ok) return check.answer;
      this.logger.warn(`Rejected an answer of the model (${check.reason})`);
      if (Date.now() - started > RETRY_BUDGET_MS) break;
    }
    // Nothing that could be verified: saying so is the only honest answer.
    return ASK_CANNOT_VERIFY;
  }
}

/** Ends at a sentence, within the length that the API promises. */
function fit(answer: string): string {
  if (answer.length <= ASK_ANSWER_MAX_LENGTH) return answer;
  const cut = answer.slice(0, ASK_ANSWER_MAX_LENGTH);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
  return end > 0 ? cut.slice(0, end + 1) : `${cut.slice(0, ASK_ANSWER_MAX_LENGTH - 1)}…`;
}

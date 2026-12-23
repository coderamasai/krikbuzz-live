import { Inject, Injectable } from '@nestjs/common';
import { LanguageModel, SUMMARY_MODEL } from '../ai/language-model.js';
import { checkInningsSummary, type SummaryCheck } from './innings-summary-check.js';
import type { SummaryContext } from './innings-summary-context.service.js';
import { summaryRequest } from './innings-summary-prompt.js';

/**
 * Writes the three highlights of an innings with the AI model, from the verified facts alone,
 * and checks them before anybody may store them. Nothing is ever made up in their place: an
 * answer that fails the check is reported as such, for the worker to try again or give up.
 */
@Injectable()
export class InningsSummaryService {
  constructor(@Inject(SUMMARY_MODEL) private readonly model: LanguageModel) {}

  /** Stored with every summary. */
  get provider(): string {
    return this.model.provider;
  }

  get modelName(): string {
    return this.model.model;
  }

  /** Until when the provider's quota is used up, or 0. */
  pausedUntil(): number {
    return this.model.pausedUntil();
  }

  /**
   * One request to the model, outside of any transaction.
   * @throws {LanguageModelUnavailableError} if the model gave no answer, whatever the cause
   */
  async write(context: SummaryContext, signal?: AbortSignal): Promise<SummaryCheck> {
    const completion = await this.model.complete({ ...summaryRequest(context.facts), signal });
    return checkInningsSummary(completion.text, context);
  }
}

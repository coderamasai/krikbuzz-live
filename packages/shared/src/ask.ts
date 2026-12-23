import { z } from 'zod';
import { singleLineTextSchema } from './chat.js';

export const ASK_QUESTION_MAX_LENGTH = 300;

/** Long enough for a few sentences about a match, and no essay. */
export const ASK_ANSWER_MAX_LENGTH = 600;

/** For each user, across all matches. Each answer may cost a request to the AI provider. */
export const ASK_RATE_LIMIT = { questions: 10, seconds: 60 } as const;

/**
 * The answer when the stored match data does not hold what was asked. The assistant says
 * this instead of guessing.
 */
export const ASK_CANNOT_VERIFY = "I can't verify that from the available match data.";

export const askQuestionSchema = singleLineTextSchema(ASK_QUESTION_MAX_LENGTH);

/** Request body of `POST /api/matches/:id/ask`. Strict: the question is all there is to send. */
export const askRequestSchema = z.strictObject({ question: askQuestionSchema });
export type AskRequest = z.infer<typeof askRequestSchema>;

/** Response body of `POST /api/matches/:id/ask`. Nothing but the answer. */
export const askResponseSchema = z.strictObject({
  answer: z.string().min(1).max(ASK_ANSWER_MAX_LENGTH),
});
export type AskResponse = z.infer<typeof askResponseSchema>;

/** The `code` of Ask the Match errors, next to the usual `statusCode` and `message`. */
export const ASK_ERROR_CODES = {
  /** 429: the user has asked too many questions. The Retry-After header says for how long. */
  rateLimited: 'RATE_LIMITED',
  /** 503: the AI provider could not be asked or did not answer in time. Trying again may work. */
  unavailable: 'ASSISTANT_UNAVAILABLE',
} as const;
export type AskErrorCode = (typeof ASK_ERROR_CODES)[keyof typeof ASK_ERROR_CODES];

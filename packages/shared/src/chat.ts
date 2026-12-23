import { z } from 'zod';
import { MAX_SEQUENCE, matchIdSchema } from './matches.js';

/** Counted in characters as JavaScript counts them, so an emoji may count twice. */
export const CHAT_MESSAGE_MAX_LENGTH = 280;

/** The rule that the server enforces for each user, across all matches. */
export const CHAT_RATE_LIMIT = { messages: 5, seconds: 10 } as const;

export const CHAT_PAGE_SIZE = 50;
export const CHAT_LARGEST_PAGE = 100;

/** Characters that would hide or rearrange text: controls, and overrides of its direction. */
// eslint-disable-next-line no-control-regex
const HIDDEN_CHARACTERS = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/;
/** Something that can be seen: neither space nor an invisible formatting character. */
const VISIBLE_CHARACTER = /[^\s\p{Cf}]/u;

/**
 * Text that a person types, such as a chat message or a question. Runs of spaces and line
 * breaks become one space, so it is always a single line. The limit before that only keeps
 * huge strings from being worked on.
 */
export const singleLineTextSchema = (maxLength: number) =>
  z
    .string()
    .max(maxLength * 4)
    .transform((text) => text.normalize('NFC').replace(/\s+/g, ' ').trim())
    .pipe(
      z
        .string()
        // Stops here, so that an empty text is not told twice that it is empty.
        .min(1, { error: 'must not be empty', abort: true })
        .max(maxLength, `must be at most ${maxLength} characters`)
        .refine((text) => VISIBLE_CHARACTER.test(text), 'must not be empty')
        .refine((text) => !HIDDEN_CHARACTERS.test(text), 'must not contain control characters'),
    );

/** The text of a message. */
export const chatTextSchema = singleLineTextSchema(CHAT_MESSAGE_MAX_LENGTH);

/**
 * Request body of `POST /api/matches/:id/chat`. Strict, so a client that tries to choose the
 * sender or the time is told so instead of being silently ignored.
 */
export const chatMessageRequestSchema = z.strictObject({ text: chatTextSchema });
export type ChatMessageRequest = z.infer<typeof chatMessageRequestSchema>;

/**
 * Optional header of `POST /api/matches/:id/chat`. A request that is sent again with the same
 * key gets the first answer, so a retry after a lost response never posts a message twice.
 */
export const IDEMPOTENCY_KEY_HEADER = 'Idempotency-Key';
export const idempotencyKeySchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{8,64}$/, 'must be 8 to 64 letters, digits, dashes or underscores');

const chatSequenceSchema = z.number().int().min(1).max(MAX_SEQUENCE);

/** A message that everybody may see. Only messages that passed moderation exist in this form. */
export const chatMessageSchema = z.object({
  id: z.uuid(),
  /**
   * Counts the messages of a match from 1, in the order in which they were stored. It has
   * nothing to do with the sequence numbers of balls.
   */
  sequence: chatSequenceSchema,
  matchId: matchIdSchema,
  /** The sender is given by an ID and the name they chose, and by nothing else. */
  user: z.strictObject({ id: z.uuid(), name: z.string() }),
  text: z.string(),
  /** Set by the server when the message was stored. */
  createdAt: z.iso.datetime(),
});
export type ChatMessage = z.infer<typeof chatMessageSchema>;

const cursorSchema = z
  .string()
  .regex(/^\d{1,10}$/, 'must be a whole number')
  .transform(Number)
  .pipe(z.number().max(MAX_SEQUENCE));

/**
 * Query string of `GET /api/matches/:id/chat`. Without a cursor it gives the latest messages.
 * `before` pages back to earlier ones, and `after` catches up from a message that is known.
 */
export const chatQuerySchema = z
  .strictObject({
    limit: z.coerce.number().int().min(1).max(CHAT_LARGEST_PAGE).default(CHAT_PAGE_SIZE),
    before: cursorSchema.optional(),
    after: cursorSchema.optional(),
  })
  .refine(({ before, after }) => before === undefined || after === undefined, {
    error: 'before and after cannot be used together',
    path: ['before'],
  });
export type ChatQuery = z.infer<typeof chatQuerySchema>;

/** Response body of `GET /api/matches/:id/chat`. Messages are always oldest first. */
export const chatPageSchema = z.object({
  matchId: matchIdSchema,
  messages: z.array(chatMessageSchema),
  /** Whether there are messages before the first one of this page. */
  hasEarlier: z.boolean(),
  /** Whether there are messages after the last one of this page. */
  hasLater: z.boolean(),
  /**
   * The sequence number of the newest message of the match, 0 if there is none. A live
   * connection that starts from it misses nothing that was stored after this answer.
   */
  lastSequence: z.number().int().min(0).max(MAX_SEQUENCE),
});
export type ChatPage = z.infer<typeof chatPageSchema>;

/** The `code` of chat errors, next to the usual `statusCode` and `message`. */
export const CHAT_ERROR_CODES = {
  /** 422: the moderator found that the message breaks the rules. It was not posted. */
  rejected: 'MESSAGE_REJECTED',
  /** 429: the user has sent too many messages. The Retry-After header says for how long. */
  rateLimited: 'RATE_LIMITED',
  /** 503: the message could not be checked, so it was not posted. Trying again later may work. */
  moderationUnavailable: 'MODERATION_UNAVAILABLE',
  /** 409: the Idempotency-Key was used before, for another message. */
  keyReused: 'IDEMPOTENCY_KEY_REUSED',
} as const;
export type ChatErrorCode = (typeof CHAT_ERROR_CODES)[keyof typeof CHAT_ERROR_CODES];

export const chatErrorSchema = z.object({
  statusCode: z.number().int(),
  code: z.enum(Object.values(CHAT_ERROR_CODES) as [ChatErrorCode, ...ChatErrorCode[]]),
  message: z.string(),
});
export type ChatError = z.infer<typeof chatErrorSchema>;

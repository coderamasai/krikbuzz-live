/** One question to the match, and what became of it. */
export interface Exchange {
  id: string;
  question: string;
  state:
    | { status: 'asking' }
    /** `answeredAt` is an ISO 8601 time. */
    | { status: 'answered'; text: string; answeredAt: string }
    | { status: 'failed'; message: string };
}

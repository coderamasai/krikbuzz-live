import { ASK_CANNOT_VERIFY } from '@krikbuzz/shared';
import {
  LanguageModel,
  LanguageModelUnavailableError,
  type Completion,
  type CompletionRequest,
} from '../../src/ai/language-model.js';
import type { BallFacts } from '../../src/commentary/ball-facts.js';
import type { SentDelivery } from '../../src/commentary/commentary-prompt.js';
import type { InningsFacts } from '../../src/summaries/innings-summary-context.service.js';

/** The deliveries of a commentary request, as the worker sent them. */
export function deliveriesOf(request: CompletionRequest): SentDelivery[] {
  const json = request.input.slice(request.input.indexOf('\n') + 1);
  return (JSON.parse(json) as { deliveries: SentDelivery[] }).deliveries;
}

/** A line that keeps to every rule: names and numbers from the ball, nothing else. */
export function plainLine(
  facts: Pick<BallFacts, 'bowler' | 'striker' | 'totalRuns' | 'wicket'>,
): string {
  const runs = `${facts.totalRuns} run${facts.totalRuns === 1 ? '' : 's'}`;
  return `${facts.bowler} to ${facts.striker}, ${runs}${facts.wicket ? ' and a wicket' : ''}.`;
}

/** Writes a plain line for every delivery that it is given. */
export function answerEveryBall(request: CompletionRequest): string {
  const lines = deliveriesOf(request).map((facts) => ({
    ball: facts.ball,
    text: plainLine(facts),
  }));
  return JSON.stringify({ lines });
}

/** The facts of an innings, as the summary request sent them. */
export function factsOf(request: CompletionRequest): InningsFacts {
  return JSON.parse(request.input.slice(request.input.indexOf('\n') + 1)) as InningsFacts;
}

const counted = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

/** Three highlights that keep to every rule: names and numbers from the facts, nothing else. */
export function plainHighlights(facts: InningsFacts): { title: string; description: string }[] {
  const { battingTeam, total, topScorers, topWicketTakers, boundaries } = facts;
  const [batter] = topScorers;
  const [bowler] = topWicketTakers;
  return [
    {
      title: `${battingTeam} make ${total.score}`,
      description: `${battingTeam} made ${total.score} in ${total.overs} overs.`,
    },
    batter
      ? {
          title: `${batter.name} top-scores with ${batter.runs}`,
          description: `${batter.name} made ${batter.runs} from ${counted(batter.balls, 'ball')}.`,
        }
      : { title: 'Extras', description: `The innings had ${facts.extras.total} extras.` },
    bowler
      ? {
          title: `${bowler.name} takes ${bowler.figures}`,
          description: `${bowler.name} took ${counted(bowler.wickets, 'wicket')} for ${bowler.runsConceded} runs in ${bowler.overs} overs.`,
        }
      : {
          title: 'Boundaries',
          description: `The innings had ${counted(boundaries.fours, 'four')} and ${counted(boundaries.sixes, 'six')}.`,
        },
  ];
}

/** Writes a plain summary of the innings that it is given. */
export const answerSummary = (request: CompletionRequest): string =>
  JSON.stringify({ highlights: plainHighlights(factsOf(request)) });

/**
 * Takes the place of Groq in every integration test, so that no test calls a paid service or
 * depends on its answers. The real adapter is tested against recorded answers in
 * groq-language-model.spec.ts, and against Groq itself by scripts/verify-ai.js.
 */
export class FakeLanguageModel extends LanguageModel {
  readonly provider = 'fake';
  readonly model = 'fake-model';
  /** Every request, in order. */
  readonly requests: CompletionRequest[] = [];
  /** Replace to make it fail, hang or answer otherwise. */
  respond: (request: CompletionRequest) => Promise<string> | string = (request) =>
    request.schemaName === 'ball_commentary'
      ? answerEveryBall(request)
      : request.schemaName === 'innings_summary'
        ? answerSummary(request)
        : JSON.stringify({ answer: ASK_CANNOT_VERIFY });
  /** Set to act as a provider whose quota is used up. */
  pausedTill = 0;
  /** Set with `pausedTill` to act as a provider that said how many requests come back then. */
  requestsBack: number | null = null;

  pausedUntil(): number {
    return this.pausedTill > Date.now() ? this.pausedTill : 0;
  }

  override requestsAtPauseEnd(): number | null {
    return this.pausedUntil() > 0 ? this.requestsBack : null;
  }

  async complete(request: CompletionRequest): Promise<Completion> {
    this.requests.push(request);
    const started = Date.now();
    const { signal } = request;
    // Like the real adapter, it gives up when the server shuts down.
    const aborted = new Promise<never>((_resolve, reject) => {
      const stop = () => reject(new LanguageModelUnavailableError('took too long', true));
      if (signal?.aborted) stop();
      signal?.addEventListener('abort', stop, { once: true });
    });
    const text = await Promise.race([this.respond(request), aborted]);
    return { text, durationMs: Date.now() - started };
  }

  /** As the real adapter reports an outage. */
  static unavailable(reason = 'HTTP 503', isTemporary = true): Promise<never> {
    return Promise.reject(new LanguageModelUnavailableError(reason, isTemporary));
  }
}

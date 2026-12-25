/**
 * The API as the browser tests run it: the production build in dist, with Groq and Web Push
 * replaced. A moderator that decides by marker words, language models that answer from the
 * data they are sent, and a push sender that sends nothing take their place, so that the tests
 * never call an outside service and know what each request will meet. `npm start` runs
 * dist/main.js, which always uses the real providers; this file is never deployed.
 *
 * Run `npm run build` first. Settings come from the environment, as for dist/main.js.
 */
import 'reflect-metadata';
import { ConsoleLogger, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { API_PREFIX } from '@krikbuzz/shared';
import { AppModule } from '../../dist/app.module.js';
import { configureApp } from '../../dist/configure-app.js';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  ASK_MODEL,
  COMMENTARY_MODEL,
  LanguageModel,
  LanguageModelUnavailableError,
  SUMMARY_MODEL,
} from '../../dist/ai/language-model.js';
import {
  ContentModerator,
  ModerationUnavailableError,
} from '../../dist/moderation/content-moderator.js';
import { PushSender } from '../../dist/push/push-sender.js';
import webpush from 'web-push';

/** A message with this word is turned down, as an abusive one would be. */
const BLOCKED_WORD = 'BLOCKME';
/** A message with this word meets a moderator that cannot be reached. */
const OUTAGE_WORD = 'OUTAGE';

class MarkerModerator extends ContentModerator {
  description = 'marker-word moderator for browser tests';

  moderate(text) {
    if (text.includes(OUTAGE_WORD)) {
      return Promise.reject(new ModerationUnavailableError('test outage'));
    }
    return Promise.resolve(
      text.includes(BLOCKED_WORD)
        ? { allowed: false, category: 'harassment' }
        : { allowed: true, category: null },
    );
  }
}

/** How long the summary of an innings takes, so that the browser tests see it being written. */
const SUMMARY_DELAY_MS = 4_000;

const counted = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

/**
 * Writes a plain line for every ball, from the ball's own facts, and answers a question with
 * the score of the current innings. A question with the outage word meets a model that
 * cannot be reached. The summary of an innings is three highlights from its own facts, after
 * a few seconds.
 */
class ScriptedLanguageModel extends LanguageModel {
  provider = 'scripted';
  model = 'scripted-model-for-browser-tests';

  pausedUntil() {
    return 0;
  }

  async complete(request) {
    if (request.schemaName === 'innings_summary') {
      await sleep(SUMMARY_DELAY_MS, undefined, { signal: request.signal }).catch(() => {
        throw new LanguageModelUnavailableError('took too long', true);
      });
      return { text: this.summary(request), durationMs: SUMMARY_DELAY_MS };
    }
    const text =
      request.schemaName === 'ball_commentary' ? this.commentary(request) : this.answer(request);
    return text === null
      ? Promise.reject(new LanguageModelUnavailableError('test outage', true))
      : Promise.resolve({ text, durationMs: 0 });
  }

  commentary({ input }) {
    const { deliveries } = JSON.parse(input.slice(input.indexOf('\n') + 1));
    const lines = deliveries.map(({ ball, bowler, striker, totalRuns, wicket }) => ({
      ball,
      text: `${bowler} to ${striker}, ${totalRuns} run${totalRuns === 1 ? '' : 's'}${wicket ? ' and a wicket' : ''}.`,
    }));
    return JSON.stringify({ lines });
  }

  summary({ input }) {
    const facts = JSON.parse(input.slice(input.indexOf('\n') + 1));
    const { battingTeam, total, topScorers, topWicketTakers, boundaries } = facts;
    const [batter] = topScorers;
    const [bowler] = topWicketTakers;
    const highlights = [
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
    return JSON.stringify({ highlights });
  }

  answer({ input }) {
    if (input.includes(OUTAGE_WORD)) return null;
    const data = input.slice(input.indexOf('\n') + 1, input.indexOf('\n\nQUESTION'));
    const { innings } = JSON.parse(data);
    const current = innings.find((each) => !each.closed) ?? innings.at(-1);
    const answer = current
      ? `${current.battingTeam} are ${current.runs}/${current.wickets} after ${current.overs} overs.`
      : "I can't verify that from the available match data.";
    return JSON.stringify({ answer });
  }
}

/**
 * Takes the place of Web Push: browsers in tests subscribe through a stand-in, so there is no
 * push service to reach. It has a public key of its own, made at start and never written down,
 * and takes every message without sending it anywhere. Only test/load/push-crash-test.ts plays
 * the push service itself: it gives its address in TEST_PUSH_SERVICE_URL, and answers there.
 */
class DiscardingPushSender extends PushSender {
  publicKey = webpush.generateVAPIDKeys().publicKey;
  logger = new Logger('WicketAlerts');

  async send(target, payload, notificationId) {
    const service = process.env.TEST_PUSH_SERVICE_URL;
    if (service) {
      const response = await fetch(service, {
        method: 'POST',
        body: JSON.stringify({ endpoint: target.endpoint, payload, notificationId }),
      });
      return response.ok
        ? { status: 'delivered' }
        : { status: 'failed', reason: `HTTP ${response.status}` };
    }
    const { matchId, sequence } = JSON.parse(payload);
    this.logger.log(
      `Wicket alert for ${matchId}, ball ${sequence}: kept, not sent (browser tests)`,
    );
    return { status: 'delivered' };
  }
}

const testingModule = await Test.createTestingModule({ imports: [AppModule] })
  // Logs as dist/main.js does. The logger of @nestjs/testing would keep only errors, and the
  // multi-instance test reads more than that, such as `Works again` when Redis is back.
  .setLogger(new ConsoleLogger())
  .overrideProvider(ContentModerator)
  .useValue(new MarkerModerator())
  .overrideProvider(COMMENTARY_MODEL)
  .useValue(new ScriptedLanguageModel())
  .overrideProvider(ASK_MODEL)
  .useValue(new ScriptedLanguageModel())
  .overrideProvider(SUMMARY_MODEL)
  .useValue(new ScriptedLanguageModel())
  .overrideProvider(PushSender)
  .useValue(new DiscardingPushSender())
  .compile();
const app = testingModule.createNestApplication();
const config = app.get(ConfigService);
const port = config.get('PORT', { infer: true });

configureApp(app, {
  CORS_ORIGINS: config.get('CORS_ORIGINS', { infer: true }),
  TRUST_PROXY_HOPS: config.get('TRUST_PROXY_HOPS', { infer: true }),
});
await app.listen(port);

new Logger('Bootstrap').warn(
  `Test API listening on http://localhost:${port}/${API_PREFIX}. Chat messages are checked by ` +
    `marker words, AI commentary, answers and summaries are scripted, not from Groq, and ` +
    `wicket alerts are not sent: for browser tests only.`,
);

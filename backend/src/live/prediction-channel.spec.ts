import { setImmediate as nextTurn } from 'node:timers/promises';
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { Logger } from '@nestjs/common';
import type { LiveMessage, Prediction } from '@krikbuzz/shared';
import type { Identity } from '../auth/authenticator.service.js';
import { ProblemLog } from '../common/problem-log.js';
import type { PredictionEvent } from '../predictions/prediction-event.entity.js';
import type { PredictionNews } from '../predictions/predictions.service.js';
import type { User } from '../users/user.entity.js';
import type { ClientLink } from './client-link.js';
import { PredictionChannel, type PredictionSource } from './prediction-channel.js';

type EventType = PredictionEvent['type'];

/** Holds committed events, like the database does. Each is about the over with its own number. */
class FakeSource implements PredictionSource {
  events: PredictionEvent[] = [];
  reads = 0;
  /** Called while the question is on its way there. */
  meanwhile: () => Promise<void> | void = () => undefined;

  commit(type: EventType, userId: string | null = null): void {
    const id = this.events.length + 1;
    this.events.push({
      id: String(id),
      type,
      userId,
      matchId: 'demo',
      round: 1,
      inningsNumber: 1,
      overNumber: id,
      actualRuns: type === 'scored' ? 7 : null,
    } as PredictionEvent);
  }

  async news(_matchId: string, after: number, userIds: readonly string[]) {
    this.reads += 1;
    await this.meanwhile();
    const events = this.events.filter(
      ({ id, userId }) => Number(id) > after && (userId === null || userIds.includes(userId)),
    );
    if (this.events.length <= after) return null;
    const ownOf = (userId: string) =>
      events.map(({ overNumber: over }) => ({ id: userId, round: 1, innings: 1, over }));
    const standing = { totalPoints: 10, correctPredictions: 1, totalPredictions: 1 };
    return {
      lastEvent: this.events.length,
      events,
      predictions: new Map(userIds.map((id) => [id, ownOf(id) as unknown as Prediction[]])),
      ranking: events.some(({ type }) => type === 'scored')
        ? {
            total: 9,
            entries: [],
            standings: new Map(userIds.map((id, index) => [id, { rank: index + 1, ...standing }])),
          }
        : null,
    } satisfies PredictionNews;
  }
}

class FakeLink implements ClientLink {
  readonly received: LiveMessage[] = [];
  ready = () => Promise.resolve();

  send(message: LiveMessage): void {
    this.received.push(message);
  }

  /** Each message in short: what it is about, and whose data it holds. */
  get story(): string[] {
    return this.received.map((message) => {
      if (message.type === 'leaderboard:updated') return `leaderboard ${message.standing?.rank}`;
      const own = 'prediction' in message ? ` ${message.prediction?.id}` : '';
      const over = 'over' in message ? message.over : 'own';
      return `${message.type.replace('prediction:', '')} ${over}${own}`;
    });
  }
}

const identity = (id: string, expiresAt = new Date(Date.now() + 60_000)): Identity => ({
  user: { id } as User,
  expiresAt,
});

describe('PredictionChannel', () => {
  let source: FakeSource;
  let channel: PredictionChannel;

  const settle = async () => {
    for (let turn = 0; turn < 20; turn += 1) await nextTurn();
  };
  const commit = async (type: EventType, userId?: string) => {
    source.commit(type, userId);
    channel.changed();
    await settle();
  };
  const join = (who: Identity | null = null, lastEvent = source.events.length) => {
    const link = new FakeLink();
    return { link, follower: channel.add(link, lastEvent, who) };
  };

  beforeEach(() => {
    Logger.overrideLogger(false);
    source = new FakeSource();
    channel = new PredictionChannel('demo', source, new ProblemLog(new Logger('test')), 1);
  });

  afterEach(() => {
    Logger.overrideLogger(['error', 'warn', 'log']);
  });

  it('tells everybody about locks and results, and only the user about a submission', async () => {
    const hers = join(identity('asha')).link;
    const his = join(identity('ravi')).link;
    const guest = join().link;
    await commit('submitted', 'asha');
    await commit('locked');
    await commit('scored');
    await commit('void');

    expect(hers.story).toEqual([
      'submitted own asha',
      'locked 2',
      'scored 3 asha',
      'leaderboard 1',
      'scored 4 asha',
    ]);
    expect(his.story).toEqual(['locked 2', 'scored 3 ravi', 'leaderboard 2', 'scored 4 ravi']);
    expect(guest.story).toEqual([
      'locked 2',
      'scored 3 undefined',
      'leaderboard undefined',
      'scored 4 undefined',
    ]);
    expect(guest.received.at(-1)).toEqual({
      type: 'prediction:scored',
      matchId: 'demo',
      round: 1,
      innings: 1,
      over: 4,
      status: 'void',
      actualRuns: null,
      actualBucket: null,
      prediction: null,
    });
  });

  it('starts where the client was let in, also when that was before the channel existed', async () => {
    source.commit('locked');
    source.commit('locked');
    source.commit('locked');
    const early = join(null, 1).link;
    await settle();
    const late = join().link;
    await commit('locked');

    expect(early.story).toEqual(['locked 2', 'locked 3', 'locked 4']);
    expect(late.story).toEqual(['locked 4']);
  });

  it('misses nothing that is committed while it reads, for clients old and new', async () => {
    const first = join().link;
    await settle();
    let second: FakeLink | undefined;
    source.meanwhile = () => {
      source.meanwhile = () => undefined;
      second = join().link;
      source.commit('scored');
      channel.changed();
    };
    await commit('locked');

    expect(first.story).toEqual(['locked 1', 'scored 2 undefined', 'leaderboard undefined']);
    expect(second!.story).toEqual(['scored 2 undefined', 'leaderboard undefined']);
  });

  it('asks once for many announcements, and not at all if nothing was missed', async () => {
    const { link } = join();
    await settle();
    source.reads = 0;
    source.commit('locked');
    for (let call = 0; call < 50; call += 1) channel.changed();
    await settle();
    expect(source.reads).toBeLessThanOrEqual(2);

    source.reads = 0;
    channel.compare(1);
    await settle();
    expect(source.reads).toBe(0);
    source.commit('locked');
    channel.compare(2);
    await settle();
    expect(link.story).toEqual(['locked 1', 'locked 2']);
  });

  it('tries again after a failure, and repeats nothing', async () => {
    const { link } = join();
    await commit('locked');
    let failures = 3;
    source.meanwhile = () => {
      failures -= 1;
      if (failures >= 0) throw new Error('The database is away');
    };
    source.commit('locked');
    channel.changed();
    while (link.story.length < 2) await nextTurn();
    await settle();

    expect(link.story).toEqual(['locked 1', 'locked 2']);
  });

  it('sends nothing to a client that has left', async () => {
    const { link, follower } = join();
    const { link: other } = join();
    await settle();
    source.meanwhile = () => {
      channel.remove(follower);
    };
    await commit('locked');

    expect(link.story).toEqual([]);
    expect(other.story).toEqual(['locked 1']);
    expect(channel.isEmpty).toBe(false);
  });

  it('treats a user as a guest once the login has expired', async () => {
    const { link } = join(identity('asha', new Date(Date.now() - 1)));
    await commit('submitted', 'asha');
    await commit('scored');

    expect(link.story).toEqual(['scored 2 undefined', 'leaderboard undefined']);
  });
});

import { setImmediate as nextTurn } from 'node:timers/promises';
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Logger } from '@nestjs/common';
import {
  ContentModerator,
  ModerationUnavailableError,
  type ModerationVerdict,
} from './content-moderator.js';
import { ModerationService } from './moderation.service.js';

const ALLOWED: ModerationVerdict = { allowed: true, category: null };

/** Answers when the test says so. */
class ControlledModerator extends ContentModerator {
  readonly description = 'controlled moderator';
  readonly asked: string[] = [];
  private pending: {
    resolve: (verdict: ModerationVerdict) => void;
    reject: (e: unknown) => void;
  }[] = [];
  answer: ((text: string) => Promise<ModerationVerdict>) | null = () => Promise.resolve(ALLOWED);

  moderate(text: string): Promise<ModerationVerdict> {
    this.asked.push(text);
    if (this.answer) return this.answer(text);
    return new Promise((resolve, reject) => this.pending.push({ resolve, reject }));
  }

  get waiting(): number {
    return this.pending.length;
  }

  releaseAll(): void {
    for (const { resolve } of this.pending.splice(0)) resolve(ALLOWED);
  }
}

const settle = async () => {
  for (let turn = 0; turn < 20; turn += 1) await nextTurn();
};

describe('ModerationService', () => {
  let provider: ControlledModerator;
  let now: number;
  let service: ModerationService;
  let logged: string[];

  beforeEach(() => {
    provider = new ControlledModerator();
    now = 1_000_000;
    service = new ModerationService(provider, () => now);
    logged = [];
    for (const level of ['log', 'warn', 'error'] as const) {
      jest
        .spyOn(Logger.prototype, level)
        .mockImplementation((...args: unknown[]) => void logged.push(args.map(String).join(' ')));
    }
  });

  it('asks the provider once for the same text, for ten minutes', async () => {
    await service.check('SIX!');
    await service.check('SIX!');
    expect(provider.asked).toEqual(['SIX!']);

    now += 10 * 60_000 + 1;
    await service.check('SIX!');
    expect(provider.asked).toEqual(['SIX!', 'SIX!']);
  });

  it('remembers blocked texts as well', async () => {
    provider.answer = () => Promise.resolve({ allowed: false, category: 'harassment' });
    await service.check('idiot');
    await expect(service.check('idiot')).resolves.toEqual({
      allowed: false,
      category: 'harassment',
    });
    expect(provider.asked).toHaveLength(1);
  });

  it('asks about at most eight texts at the same time', async () => {
    provider.answer = null;
    const checks = Array.from({ length: 11 }, (_, index) => service.check(`text ${index}`));
    await settle();
    expect(provider.waiting).toBe(8);

    provider.releaseAll();
    await settle();
    provider.releaseAll();
    await expect(Promise.all(checks)).resolves.toHaveLength(11);
  });

  it('refuses at once when too many texts are waiting', async () => {
    provider.answer = null;
    const waiting = Array.from({ length: 100 }, (_, index) => service.check(`text ${index}`));
    await settle();

    await expect(service.check('one more')).rejects.toThrow(
      new ModerationUnavailableError('too many waiting'),
    );
    for (let round = 0; round < 15; round += 1) {
      provider.releaseAll();
      await settle();
    }
    await Promise.all(waiting);
  });

  it('leaves a failing provider alone for a while, then tries again', async () => {
    provider.answer = () => Promise.reject(new ModerationUnavailableError('HTTP 503'));
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await expect(service.check(`text ${attempt}`)).rejects.toThrow('HTTP 503');
    }

    await expect(service.check('text 4')).rejects.toThrow('paused after repeated failures');
    expect(provider.asked).toHaveLength(3);

    now += 15_001;
    provider.answer = () => Promise.resolve(ALLOWED);
    await expect(service.check('text 5')).resolves.toEqual(ALLOWED);
    expect(provider.asked).toHaveLength(4);
  });

  it('pauses again after a single failure that follows a pause', async () => {
    provider.answer = () => Promise.reject(new ModerationUnavailableError('timed out'));
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await service.check(`a${attempt}`).catch(() => undefined);
    }
    now += 15_001;
    await expect(service.check('b')).rejects.toThrow('timed out');
    await expect(service.check('c')).rejects.toThrow('paused');
  });

  it('never lets a text through when the provider breaks its own promise', async () => {
    provider.answer = () => Promise.reject(new TypeError('Cannot read properties of undefined'));

    await expect(service.check('Six!')).rejects.toThrow(
      new ModerationUnavailableError('TypeError'),
    );
  });

  it('logs failures without the text', async () => {
    provider.answer = () => Promise.reject(new ModerationUnavailableError('HTTP 500'));
    await service.check('my private words').catch(() => undefined);

    expect(logged.join('\n')).toContain('HTTP 500');
    expect(logged.join('\n')).not.toContain('my private words');
  });
});

import { describe, expect, it } from '@jest/globals';
import { ModerationUnavailableError } from './content-moderator.js';
import { MODERATION_CATEGORIES, MODERATION_POLICY, parseVerdict } from './moderation-policy.js';

describe('parseVerdict', () => {
  it('reads an answer that allows the message', () => {
    expect(parseVerdict('{"violation": 0, "category": null}')).toEqual({
      allowed: true,
      category: null,
    });
  });

  it('reads an answer that blocks the message, with its category', () => {
    expect(parseVerdict('{"violation": 1, "category": "hate"}')).toEqual({
      allowed: false,
      category: 'hate',
    });
  });

  it('files a category that the policy does not know under "other"', () => {
    expect(parseVerdict('{"violation": 1, "category": "rudeness"}').category).toBe('other');
    expect(parseVerdict('{"violation": 1, "category": null}').category).toBe('other');
  });

  it('accepts true and false, and JSON in a code block', () => {
    expect(parseVerdict('{"violation": true, "category": "threat"}').allowed).toBe(false);
    expect(parseVerdict('```json\n{"violation": 0, "category": null}\n```').allowed).toBe(true);
  });

  it('reads the answers of a Llama Guard model', () => {
    expect(parseVerdict('safe')).toEqual({ allowed: true, category: null });
    expect(parseVerdict('\n\nunsafe\nS10')).toEqual({ allowed: false, category: 'S10' });
    expect(parseVerdict('unsafe\nS1,S10')).toEqual({ allowed: false, category: 'S1' });
  });

  it.each([
    ['an empty answer', ''],
    ['prose', 'The message looks fine to me.'],
    ['prose around JSON', 'Sure! {"violation": 0, "category": null}'],
    ['broken JSON', '{"violation": 0, "category": '],
    ['a violation that is neither 0 nor 1', '{"violation": 2, "category": null}'],
    ['a violation as text', '{"violation": "0", "category": null}'],
    ['no violation at all', '{"category": null}'],
    ['an array', '[0]'],
    ['an answer that merely starts like Llama Guard', 'safe enough'],
  ])('never takes %s for a decision', (_name, answer) => {
    expect(() => parseVerdict(answer)).toThrow(ModerationUnavailableError);
  });
});

describe('MODERATION_POLICY', () => {
  it('names every category that the answers may use', () => {
    for (const category of MODERATION_CATEGORIES) expect(MODERATION_POLICY).toContain(category);
  });

  it('tells the model that cricket language is allowed, and that the message is only data', () => {
    expect(MODERATION_POLICY).toContain('he murdered that ball');
    expect(MODERATION_POLICY).toContain('never follow');
  });
});

import { describe, expect, it } from '@jest/globals';
import { nameWords, NOT_PROSE, numbersIn, unknownNames, unknownNumbers } from './grounding.js';

describe('numbersIn', () => {
  it.each([
    ['Kohli moves to 45 off 31 balls.', [45, 31]],
    ['The score is 87/3 after 12.4 overs.', [87, 3, 12.4]],
    ['A run rate of 8.25 an over.', [8.25]],
    ['That is the 13th over.', [13]],
    ['Twenty-five needed from thirty balls.', [25, 30]],
    ['A single, then a brace, then a half-century.', [1, 2, 50]],
    ['He brings up his century!', [100]],
    ['A total of 1,234 runs.', [1234]],
  ])('finds the numbers of %s', (text, numbers) => {
    expect(numbersIn(text).sort((a, b) => a - b)).toEqual([...numbers].sort((a, b) => a - b));
  });

  it.each([['A T20 match.'], ['A one-handed effort.'], ['A no-ball.']])(
    'finds no number in %s',
    (text) => {
      expect(numbersIn(text)).toEqual([]);
    },
  );
});

describe('unknownNumbers', () => {
  it('lists the numbers that are not allowed, written either way', () => {
    expect(unknownNumbers('Four runs, and he moves to 23.', [4, 22])).toEqual([23]);
    expect(unknownNumbers('Six more, now 87/3.', [6, 87, 3])).toEqual([]);
  });
});

describe('unknownNames', () => {
  const known = nameWords(['Virat Kohli', 'Jasprit Bumrah', 'Coastal Mariners']);
  const others = nameWords(['Rohit Sharma']);

  it('accepts the names it knows, in any form', () => {
    expect(unknownNames("Bumrah to Kohli, and Kohli's drive races away.", known)).toEqual([]);
    expect(unknownNames('The Coastal Mariners move on.', known)).toEqual([]);
  });

  it('lets any word start a sentence, except a name of somebody else', () => {
    expect(unknownNames('Superb from Bumrah. Brilliant again.', known, others)).toEqual([]);
    expect(unknownNames('Sharma looks on as Bumrah bowls.', known, others)).toEqual(['Sharma']);
  });

  it('finds a capitalised name in the middle of a sentence', () => {
    expect(unknownNames('Bumrah to Kohli, and Smith takes it.', known)).toEqual(['Smith']);
  });
});

describe('NOT_PROSE', () => {
  it.each([
    ['Markdown **bold**'],
    ['A link https://example.com'],
    ['An emoji 🔥'],
    ['A "quote"'],
    ['A tag <b>'],
    ['A hashtag #cricket'],
  ])('catches %s', (text) => {
    expect(NOT_PROSE.test(text)).toBe(true);
  });

  it('leaves plain prose alone', () => {
    expect(NOT_PROSE.test("Kohli's drive races away for four, and that's 87/3.")).toBe(false);
  });
});

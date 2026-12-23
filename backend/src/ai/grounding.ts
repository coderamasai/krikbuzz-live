/**
 * Checks that text written by a language model says nothing that its data does not. The model
 * is never trusted to have kept to its instructions: whatever it writes is read again here,
 * and a number or a name that the data does not hold is reason enough to throw the text away.
 */

const UNITS = [
  'zero',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
  'thirteen',
  'fourteen',
  'fifteen',
  'sixteen',
  'seventeen',
  'eighteen',
  'nineteen',
];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const ORDINALS = [
  '',
  'first',
  'second',
  'third',
  'fourth',
  'fifth',
  'sixth',
  'seventh',
  'eighth',
  'ninth',
  'tenth',
  'eleventh',
  'twelfth',
  'thirteenth',
  'fourteenth',
  'fifteenth',
  'sixteenth',
  'seventeenth',
  'eighteenth',
  'nineteenth',
  'twentieth',
];

/** Words that stand for a number in cricket writing. */
const NUMBER_WORDS = new Map<string, number>([
  ...UNITS.map((word, value) => [word, value] as const),
  ...TENS.flatMap((word, tens) => (word ? [[word, tens * 10] as const] : [])),
  ...ORDINALS.flatMap((word, value) => (word ? [[word, value] as const] : [])),
  ['hundred', 100],
  ['century', 100],
  ['half-century', 50],
  ['single', 1],
  ['brace', 2],
  ['double', 2],
  ['treble', 3],
  ['hat-trick', 3],
]);

/** Leaves out letters next to digits, so that `T20` is not the number 20. */
const DIGITS = /(?<![\p{L}\d.,])\d+(?:[.,]\d+)*(?:st|nd|rd|th)?(?![\p{L}\d])/gu;
const WORDS = /\p{L}[\p{L}\p{N}'’-]*/gu;

/** Every number in the text, written in digits or in words. `87/3` is 87 and 3. */
export function numbersIn(text: string): number[] {
  const numbers: number[] = [];
  for (const [match] of text.matchAll(DIGITS)) {
    const plain = match.replace(/(st|nd|rd|th)$/, '');
    // A comma between groups of three digits is a thousands separator, as in 1,234.
    const value = Number(/^\d{1,3}(,\d{3})+$/.test(plain) ? plain.replaceAll(',', '') : plain);
    if (Number.isFinite(value)) numbers.push(value);
    else numbers.push(...plain.split(',').map(Number));
  }
  for (const [word] of text.toLowerCase().matchAll(WORDS)) {
    const value = NUMBER_WORDS.get(word);
    if (value !== undefined) {
      numbers.push(value);
      continue;
    }
    // Twenty-five, and the like.
    const [tens, unit] = word.split('-');
    const tensValue = tens === undefined ? undefined : TENS.indexOf(tens);
    const unitValue = unit === undefined ? undefined : UNITS.indexOf(unit);
    if (tensValue !== undefined && tensValue >= 2 && unitValue !== undefined && unitValue > 0) {
      numbers.push(tensValue * 10 + unitValue);
    }
  }
  return numbers;
}

/** The numbers of the text that are not allowed. Decimals are compared as they are written. */
export function unknownNumbers(text: string, allowed: Iterable<number>): number[] {
  const known = new Set<number>();
  for (const value of allowed) known.add(Number(value.toFixed(2)));
  return numbersIn(text).filter((value) => !known.has(Number(value.toFixed(2))));
}

/** The words of a name, in lower case, for comparing: `Virat Kohli` is `virat` and `kohli`. */
export function nameWords(names: Iterable<string>): Set<string> {
  const words = new Set<string>();
  for (const name of names) {
    for (const [word] of name.toLowerCase().matchAll(WORDS)) {
      words.add(word);
      for (const part of word.split('-')) if (part) words.add(part);
    }
  }
  return words;
}

/** Abbreviations and shouts that are no names. */
const PLAIN_CAPITALS = new Set(['i', 'out', 'four', 'six', 'wide', 'no-ball', 'lbw', 't20', 'odi']);

/**
 * Capitalised words that are neither known names nor the first word of a sentence. A first
 * word may be anything, unless it is the name of somebody who is not in the data.
 * @param known words of names that the text may use
 * @param others words of names that it must not use, such as the rest of the squad
 */
export function unknownNames(
  text: string,
  known: ReadonlySet<string>,
  others: ReadonlySet<string> = new Set(),
): string[] {
  const unknown: string[] = [];
  for (const sentence of text.split(/(?<=[.!?:;])\s+/)) {
    let isFirst = true;
    for (const [word] of sentence.matchAll(WORDS)) {
      const base = word.toLowerCase().replace(/['’]s?$/, '');
      const first = isFirst;
      isFirst = false;
      if (word[0] === word[0]!.toLowerCase()) continue;
      const isKnown =
        known.has(base) || base.split('-').every((part) => part === '' || known.has(part));
      if (isKnown || PLAIN_CAPITALS.has(base)) continue;
      if (first && !others.has(base)) continue;
      unknown.push(word);
    }
  }
  return unknown;
}

/** Lower case, with hyphens as spaces, so that `mid-off` and `mid off` are the same. */
export function normalise(text: string): string {
  // Models write the non-breaking hyphen too: long‑on is long-on.
  return text
    .toLowerCase()
    .replace(/[-‐‑‒–—]/g, ' ')
    .replace(/\s+/g, ' ');
}

/** Characters that have no place in a line of plain prose. */
export const NOT_PROSE =
  /[*_#`<>[\]{}|~^\\@"“”]|https?:|www\.|\p{Extended_Pictographic}|[\p{Cc}\p{Cf}]/u;

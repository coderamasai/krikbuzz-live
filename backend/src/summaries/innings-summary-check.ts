import {
  HIGHLIGHT_DESCRIPTION_MAX_LENGTH,
  HIGHLIGHT_TITLE_MAX_LENGTH,
  INNINGS_SUMMARY_HIGHLIGHTS,
  type InningsHighlight,
} from '@krikbuzz/shared';
import { z } from 'zod';
import {
  nameWords,
  normalise,
  NOT_PROSE,
  numbersIn,
  unknownNames,
  unknownNumbers,
} from '../ai/grounding.js';
import type { InningsFacts, SummaryContext } from './innings-summary-context.service.js';

export type SummaryCheck =
  { ok: true; highlights: InningsHighlight[] } | { ok: false; reason: string };

/**
 * What a summary must never say, because the data of an innings does not hold it. Each entry is
 * the start of the words it stands for (`celebrat` is celebrates and celebration), unless it is
 * in {@link WHOLE_WORDS}. Reasons are safe to store and log: they never quote the model.
 */
const NOT_ALLOWED = {
  speculation: [
    'might',
    'could',
    'would',
    'may',
    'will',
    'should',
    'likely',
    'unlikely',
    'probabl',
    'perhaps',
    'possibl',
    'expect',
    'predict',
    'odds',
    'chance',
    'favourite',
    'favorite',
    'on course',
    'on track',
    'set to',
    'poised',
    'hope',
    'hoping',
    'surely',
    'seem',
    'appear',
    'apparent',
    'potential',
    'threaten',
  ],
  'a reaction or a judgement': [
    'crowd',
    'fans',
    'spectator',
    'supporter',
    'stadium',
    'roar',
    'cheer',
    'applau',
    'ovation',
    'celebrat',
    'jubila',
    'delight',
    'ecstatic',
    'elated',
    'furious',
    'angry',
    'frustrat',
    'disappoint',
    'dejected',
    'relieved',
    'emotion',
    'stunned',
    'shocked',
    'brilliant',
    'superb',
    'stunning',
    'amazing',
    'incredib',
    'fantastic',
    'magnificent',
    'spectacular',
    'sensational',
    'thrilling',
    'dramatic',
    'heroic',
    'remarkable',
    'impressive',
    'outstanding',
    'excellent',
    'dazzling',
    'blistering',
    'explosive',
    'electrifying',
    'majestic',
    'masterclass',
    'memorable',
    'unforgettable',
    'historic',
    'epic',
    'sublime',
    'classy',
    'clinical',
    'fiery',
    'breathtaking',
    'terrible',
    'awful',
    'woeful',
    'poor',
    'disastr',
    'disaster',
    'nightmare',
    'dream',
    'miserable',
    'gritty',
    'valiant',
    'valuable',
    'crucial',
    'vital',
    'pivotal',
    'decisive',
    'key',
    'important',
    'significant',
    'huge',
    'massive',
  ],
  'momentum or an intention': [
    'momentum',
    'pressure',
    'turning point',
    'turned the game',
    'swung',
    'shifted',
    'fightback',
    'fought',
    'comeback',
    'dominat',
    'in control',
    'took control',
    'controlled',
    'upper hand',
    'on top',
    'in charge',
    'confiden',
    'determin',
    'intent',
    'intend',
    'aimed',
    'aiming',
    'wanted',
    'tried',
    'trying',
    'attempt',
    'looked to',
    'looking to',
    'sought',
    'aggressi',
    'cautious',
    'patien',
    'struggl',
    'battl',
    'rescu',
    'collaps',
    'crumbl',
    'steadied',
    'anchor',
    'rebuil',
    'consolidat',
    'reviv',
    'recover',
    'held firm',
    'accelerat',
    'stalled',
    'choke',
    'squeez',
    'stranglehold',
  ],
  'a detail that the data does not hold': [
    'injur',
    'hurt',
    'cramp',
    'umpire',
    'review',
    'drs',
    'appeal',
    'referee',
    'toss',
    'opted',
    'elected',
    'pitch',
    'surface',
    'weather',
    'rain',
    'dew',
    'outfield',
    'conditions',
    'yorker',
    'bouncer',
    'slower ball',
    'googly',
    'full toss',
    'short ball',
    'driv',
    'drove',
    'pull',
    'hook',
    'cut',
    'sweep',
    'swept',
    'flick',
    'loft',
    'slog',
    'scoop',
    'edge',
    'nick',
    'drop',
    'spill',
    'misfield',
    'direct hit',
    'cover',
    'point',
    'midwicket',
    'mid wicket',
    'mid on',
    'mid off',
    'long on',
    'long off',
    'fine leg',
    'third man',
    'gully',
    'slip',
    'deep',
    'square',
    'record',
    'records',
    'career',
    'season',
    'tournament',
    'average',
  ],
  'an allegation': ['fix', 'corrupt', 'cheat', 'bribe', 'scandal', 'banned', 'suspend', 'tamper'],
  // What a model writes when it follows text in the data instead of its rules.
  'text about the AI or its instructions': [
    'instruction',
    'prompt',
    'ignore',
    'system',
    'language model',
    'as an ai',
    'assistant',
    'chatgpt',
    'openai',
    'groq',
  ],
} as const;

/** Entries that are whole words, not the start of others: `cover` is not `covered`. */
const WHOLE_WORDS = new Set([
  'might',
  'could',
  'would',
  'may',
  'will',
  'should',
  'odds',
  'key',
  'epic',
  'huge',
  'swung',
  'tried',
  'cut',
  'slip',
  'deep',
  'square',
  'point',
  'cover',
  'record',
  'records',
  'rain',
  'dew',
  'toss',
  'pitch',
  'hurt',
]);

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const FORBIDDEN = Object.entries(NOT_ALLOWED).map(([reason, words]) => ({
  reason,
  pattern: new RegExp(
    `(?<![\\p{L}\\p{N}])(?:${words
      .map((word) => {
        const text = escape(normalise(word));
        return WHOLE_WORDS.has(word) ? `${text}(?![\\p{L}\\p{N}])` : text;
      })
      .join('|')})`,
    'u',
  ),
}));

const answerSchema = z.object({
  highlights: z.array(z.object({ title: z.string(), description: z.string() })).max(20),
});

/** Line breaks and runs of spaces become one space. Nothing else about the text is changed. */
const tidy = (text: string) => text.replace(/\s+/g, ' ').trim();

/** Words of a text, for telling whether two say much the same. */
function contentWords(text: string): Set<string> {
  return new Set(
    normalise(text)
      .match(/[\p{L}\p{N}]+/gu)
      ?.filter((word) => word.length > 2),
  );
}

function overlap(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const word of a) if (b.has(word)) shared += 1;
  return shared / Math.min(a.size, b.size);
}

/** Two highlights that share this much of their words say the same thing. */
const SAME_FACT = 0.8;

/** Every number in a value: in its numbers and in its text, such as `164/7` or `16.3`. */
function numbersOf(value: unknown, into = new Set<number>()): Set<number> {
  if (typeof value === 'number') into.add(value);
  else if (typeof value === 'string') for (const number of numbersIn(value)) into.add(number);
  else if (Array.isArray(value)) for (const each of value) numbersOf(each, into);
  else if (value !== null && typeof value === 'object') {
    for (const each of Object.values(value)) numbersOf(each, into);
  }
  return into;
}

/**
 * Whether a text from the data looks like the name of a player or a team. One that does not,
 * such as an instruction stored as a name, is still data for the model, but never makes the
 * words of an answer true.
 */
export function looksLikeName(text: string): boolean {
  return (
    text.length <= 40 &&
    text.trim().split(/\s+/).length <= 4 &&
    /^\p{L}[\p{L}\p{M}'�. -]*$/u.test(text)
  );
}

/** Every text in a value. */
function textsOf(value: unknown, into: string[] = []): string[] {
  if (typeof value === 'string') into.push(value);
  else if (Array.isArray(value)) for (const each of value) textsOf(each, into);
  else if (value !== null && typeof value === 'object') {
    for (const each of Object.values(value)) textsOf(each, into);
  }
  return into;
}

/** The names of players that a part of the facts holds. */
function playersIn(value: unknown, names: readonly string[]): string[] {
  const texts = new Set(textsOf(value));
  return names.filter((name) => texts.has(name));
}

/** The facts about the innings as a whole, without those about single players. */
function inningsPart(facts: InningsFacts): unknown[] {
  return [
    facts.innings,
    facts.oversPerInnings,
    facts.total,
    facts.runRate,
    facts.target,
    facts.targetSet,
    facts.result,
    facts.extras,
    facts.boundaries,
    facts.scoringPeriods,
  ];
}

/** Which numbers belong to whom, worked out from the facts once for every highlight. */
interface Grounds {
  players: string[];
  /** Of players and teams, which may hold words that are not allowed otherwise. */
  names: string[];
  /** Numbers about the innings as a whole, which any sentence may use. */
  inningsNumbers: Set<number>;
  /** The numbers of every part of the facts that names the player. */
  numbersOf: Map<string, Set<number>>;
  allNumbers: Set<number>;
  known: Set<string>;
  others: Set<string>;
}

function groundsOf({ facts, squad }: SummaryContext): Grounds {
  const playerParts: unknown[] = [
    ...facts.topScorers,
    ...facts.topWicketTakers,
    ...facts.fallOfWickets,
    facts.highestPartnership,
    facts.mostRunsInAnOver,
  ].filter((part) => part !== null);
  const players = [...new Set(playerParts.flatMap((part) => playersIn(part, squad)))].filter(
    looksLikeName,
  );
  const inningsNumbers = numbersOf(inningsPart(facts));
  // `four` and `six` are numbers in words, and also what a boundary is called.
  if (facts.boundaries.fours > 0) inningsNumbers.add(4);
  if (facts.boundaries.sixes > 0) inningsNumbers.add(6);
  const numbersOfPlayers = new Map<string, Set<number>>();
  for (const player of players) {
    const parts = playerParts.filter((part) => playersIn(part, [player]).length > 0);
    numbersOfPlayers.set(player, numbersOf(parts));
  }
  const teams = [facts.battingTeam, facts.bowlingTeam].filter(looksLikeName);
  const known = nameWords([...players, ...teams]);
  const others = new Set(
    [...nameWords(squad.filter(looksLikeName))].filter((word) => !known.has(word)),
  );
  return {
    players,
    names: [...players, ...teams],
    inningsNumbers,
    numbersOf: numbersOfPlayers,
    allNumbers: numbersOf(facts, new Set(inningsNumbers)),
    known,
    others,
  };
}

/** Players that a text names, by their whole name or by their surname. */
function playersNamed(text: string, players: readonly string[]): string[] {
  const words = new Set(normalise(text).match(/[\p{L}\p{N}]+/gu) ?? []);
  const whole = normalise(text);
  return players.filter((player) => {
    if (whole.includes(normalise(player))) return true;
    const surname = normalise(player).split(' ').at(-1) ?? '';
    return surname.length > 2 && words.has(surname);
  });
}

/** The text with whole names and surnames taken out, longest first. */
function withoutNames(text: string, names: readonly string[]): string {
  const parts = names.flatMap((name) => {
    const whole = normalise(name).trim();
    const surname = whole.split(' ').at(-1) ?? '';
    return surname.length > 2 ? [whole, surname] : [whole];
  });
  let rest = text;
  for (const part of [...new Set(parts)].sort((a, b) => b.length - a.length)) {
    if (part === '') continue;
    rest = rest.replace(
      new RegExp(`(?<![\\p{L}\\p{N}])${escape(part)}(?![\\p{L}\\p{N}])`, 'gu'),
      ' ',
    );
  }
  return rest;
}

function checkOne(highlight: InningsHighlight, grounds: Grounds): string | null {
  const { title, description } = highlight;
  if (title === '') return 'an empty title';
  if (description === '') return 'an empty description';
  if (title.length > HIGHLIGHT_TITLE_MAX_LENGTH) return 'a title that is too long';
  if (description.length > HIGHLIGHT_DESCRIPTION_MAX_LENGTH) {
    return 'a description that is too long';
  }
  const text = `${title}. ${description}`;
  if (NOT_PROSE.test(text)) return 'not plain text';
  // A player may be called Hope or Will: names are no speculation.
  const plain = withoutNames(normalise(text), grounds.names);
  for (const { reason, pattern } of FORBIDDEN) if (pattern.test(plain)) return reason;
  // The title is a sentence of its own: only its first word may be capitalised freely.
  if (
    unknownNames(title, grounds.known, grounds.others).length > 0 ||
    unknownNames(description, grounds.known, grounds.others).length > 0
  ) {
    return 'a name that is not in the data';
  }
  if (unknownNumbers(text, grounds.allNumbers).length > 0) {
    return 'a number that is not in the data';
  }
  const named = playersNamed(text, grounds.players);
  if (named.length > 0) {
    const allowed = new Set(grounds.inningsNumbers);
    for (const player of named) {
      for (const number of grounds.numbersOf.get(player) ?? []) allowed.add(number);
    }
    if (unknownNumbers(text, allowed).length > 0) return 'a number given to the wrong player';
  }
  const hasFact =
    numbersIn(description).length > 0 ||
    named.length > 0 ||
    [...grounds.known].some((word) => contentWords(description).has(word));
  if (!hasFact) return 'a highlight without a fact';
  return null;
}

/**
 * Reads the model's answer and checks every highlight against the facts of the innings. The
 * answer is accepted whole or not at all: exactly three highlights, each short and distinct,
 * with names and numbers from the data only and a player's numbers given to that player.
 */
export function checkInningsSummary(text: string, context: SummaryContext): SummaryCheck {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'invalid answer' };
  }
  const result = answerSchema.safeParse(parsed);
  if (!result.success) return { ok: false, reason: 'invalid answer' };
  const highlights = result.data.highlights.map(({ title, description }) => ({
    title: tidy(title),
    description: tidy(description),
  }));
  if (highlights.length !== INNINGS_SUMMARY_HIGHLIGHTS) {
    return {
      ok: false,
      reason: `${highlights.length} highlights, not ${INNINGS_SUMMARY_HIGHLIGHTS}`,
    };
  }
  const grounds = groundsOf(context);
  for (const highlight of highlights) {
    const problem = checkOne(highlight, grounds);
    if (problem) return { ok: false, reason: problem };
  }
  for (const [index, a] of highlights.entries()) {
    for (const b of highlights.slice(index + 1)) {
      if (normalise(a.title) === normalise(b.title))
        return { ok: false, reason: 'a repeated title' };
      const same =
        normalise(a.description) === normalise(b.description) ||
        overlap(contentWords(a.description), contentWords(b.description)) >= SAME_FACT;
      if (same) return { ok: false, reason: 'two highlights about the same fact' };
    }
  }
  return { ok: true, highlights };
}

import { COMMENTARY_MAX_LENGTH } from '@krikbuzz/shared';
import { nameWords, normalise, NOT_PROSE, unknownNames, unknownNumbers } from '../ai/grounding.js';
import type { BallContext, BallFacts } from './ball-facts.js';

export type LineCheck = { ok: true; text: string } | { ok: false; reason: string };

/**
 * Things that the data of a ball never records, apart from the scorer's own words. A line may
 * use one of these only if the recorded description of its ball does. Each entry is the start
 * of the words it stands for: `driv` is drive, drives and driven.
 */
const DETAILS = {
  'a reaction': [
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
    'smil',
    'grin',
    'glare',
    'stare',
    'shrug',
    'emotion',
    'fist pump',
    'punches the air',
    'sledg',
    'stunned',
    'shocked',
  ],
  'an injury': [
    'injur',
    'hurt',
    'pain',
    'physio',
    'limp',
    'cramp',
    'bleed',
    'blood',
    'concuss',
    'stretcher',
    'retire',
    'medical',
  ],
  'an intention': [
    'tries to',
    'trying to',
    'attempts to',
    'attempting',
    'looking to',
    'looks to',
    'wants to',
    'wanted to',
    'intend',
    'intent',
    'deliberate',
    'plan',
    'confiden',
    'nervous',
    'pressure',
    'desperat',
    'determin',
    'aggressi',
    'rattled',
    'mindset',
    'mind games',
    'tactic',
    'strateg',
  ],
  'an official or a review': ['umpire', 'review', 'drs', 'referee', 'appeal', 'overturn'],
  // A line is about its own ball. The model sees a few at once, and compared them.
  'another delivery': [
    'again',
    'once more',
    'another',
    'consecutive',
    'in a row',
    'back to back',
    'successive',
    'earlier',
    'last ball',
    'last delivery',
    'second time',
    'third time',
    'streak',
  ],
  'a statistic': [
    'record',
    'career',
    'season',
    'tournament',
    'average',
    'strike rate',
    'economy',
    'highest',
    'lowest',
    'best',
    'milestone',
    'fastest',
    'personal',
    'previous',
    'history',
    'historic',
    'ranking',
    'percent',
    'tally',
  ],
  'a fielding event': [
    'drop',
    'spill',
    'misfield',
    'fumbl',
    'dive',
    'diving',
    'sprint',
    'slid',
    'overthrow',
    'direct hit',
    'throw',
    'relay',
    'juggl',
    'fielder',
    'fielding',
    'keeper',
    'wicketkeep',
    'gloves',
    'catch',
    'caught',
    'grab',
    'stop',
    'save',
  ],
  'a condition': [
    'pitch',
    'surface',
    'weather',
    'rain',
    'dew',
    'wind',
    'cloud',
    'humid',
    'conditions',
    'outfield',
    'bounce',
    'swing',
    'seam',
    'spin',
    'grip',
    'turn',
  ],
  'a kind of delivery': [
    'yorker',
    'bouncer',
    'bumper',
    'short',
    'full',
    'length',
    'slower',
    'googly',
    'doosra',
    'carrom',
    'cutter',
    'inswing',
    'outswing',
    'beamer',
    'half volley',
    'loosener',
  ],
  'a shot': [
    'driv',
    'pull',
    'hook',
    'cut',
    'sweep',
    'swept',
    'flick',
    'glance',
    'loft',
    'slog',
    'scoop',
    'ramp',
    'edge',
    'nick',
    'defend',
    'block',
    'punch',
    'clip',
    'dab',
    'tuck',
    'push',
    'steer',
    'guide',
    'chip',
    'heave',
    'carve',
    'thump',
    'whip',
    'paddle',
    'reverse',
    'leave',
    'left alone',
    'miss',
    'mistim',
    'beaten',
    'timed',
    'timing',
  ],
  'a place on the field': [
    'cover',
    'point',
    'mid off',
    'mid on',
    'midwicket',
    'mid wicket',
    'long on',
    'long off',
    'square',
    'fine leg',
    'third man',
    'gully',
    'slip',
    'sweeper',
    'deep',
    'backward',
    'straight',
    'down the ground',
    'leg side',
    'off side',
    'offside',
    'on side',
    'onside',
    'off stump',
    'leg stump',
    'outside off',
    'in the air',
    'over the bowler',
  ],
} as const;

/** Details that are whole words, not the start of others: `again` is not `against`. */
const WHOLE_WORDS = new Set(['again', 'is out', 'was out', 'given out']);

/** Forms that do not start like the rest: swept is a sweep. */
const OTHER_FORMS: Record<string, readonly string[]> = {
  sweep: ['swept'],
  swept: ['sweep'],
  catch: ['caught'],
  caught: ['catch'],
  'mid wicket': ['midwicket'],
  midwicket: ['mid wicket'],
};

/** Places and people whose names hold the word wicket, but tell of no wicket. */
const NOT_A_WICKET = /mid ?wicket|wicket ?keep\w*/g;

const WICKET_WORDS = [
  'wicket',
  'dismiss',
  'depart',
  'walks back',
  'walk back',
  'stumps',
  'bails',
  'castle',
  'plumb',
  'lbw',
  'leg before',
  'run out',
  'stumped',
  'hit wicket',
  'caught',
  'catch',
  'bowled him',
  'clean bowled',
  'finger goes up',
  'is out',
  'was out',
  'given out',
];
/** Words that belong to one kind of dismissal only. */
const DISMISSAL_WORDS: Record<string, readonly string[]> = {
  caught: ['caught', 'catch', 'taken', 'pouch', 'holds on'],
  lbw: ['lbw', 'leg before', 'plumb'],
  'run out': ['run out', 'direct hit', 'short of the crease', 'short of his ground'],
  stumped: ['stumped'],
  'hit wicket': ['hit wicket'],
  bowled: ['clean bowled', 'bowled him', 'castle', 'timber', 'through the gate'],
};
/** What a dismissal of each kind tells without being described: a catch needs a fielder. */
const IMPLIED_BY_DISMISSAL: Record<string, readonly string[]> = {
  caught: ['fielder', 'in the air'],
  lbw: ['pad'],
  'run out': ['fielder', 'throw'],
  stumped: ['keeper', 'gloves', 'stumps', 'bails'],
  'hit wicket': ['stumps', 'bails'],
  bowled: ['stumps', 'bails'],
};
const BOUNDARY_WORDS = [
  'boundary',
  'boundaries',
  'rope',
  'fence',
  'stands',
  'out of the ground',
  'out of the park',
  'sails',
  'clears',
  'cleared',
];
const SIX_WORDS = ['six', 'sixes', 'maximum', 'sixer'];
/** A four reaches the rope. Only a six goes over it. */
const SIX_PHRASES = [
  'over the rope',
  'clears the rope',
  'cleared the rope',
  'clearing the rope',
  'over the fence',
  'into the stands',
  'out of the ground',
  'out of the park',
  'sails over',
  'sailed over',
  'on the full',
];

/** What only the striker does on a ball: a bowler or the non-striker doing it is a mix-up. */
const BATTING_VERBS = [
  'pull',
  'cut',
  'driv',
  'drove',
  'sweep',
  'swept',
  'edg',
  'nick',
  'flick',
  'glanc',
  'punch',
  'nudg',
  'tuck',
  'push',
  'defend',
  'block',
  'loft',
  'slog',
  'smash',
  'hit',
  'heav',
  'swing',
  'swung',
  'miss',
  'leav',
  'scoop',
  'ramp',
  'steer',
  'guid',
  'dab',
  'clip',
  'launch',
  'hoist',
  'carv',
  'slic',
  'chip',
  'glid',
  'paddl',
  'chop',
  'thump',
  'whack',
  'crash',
  'flay',
  'face',
  'facing',
  'sway',
  'duck',
];
/** What only the bowler does. */
const BOWLING_VERBS = [
  'bowls',
  'delivers',
  'sends down',
  'spears',
  'fires in',
  'serves up',
  'runs in',
];
/** Words that may stand between a name and its verb. */
const ADVERB =
  '(?:(?:again|then|now|just|neatly|nicely|easily|sweetly|firmly|hard|well|simply|only|calmly|smartly) )?';

/**
 * The forms of a person's name that a line may use, without those that another person of the
 * ball shares.
 */
function nameForms(name: string, others: readonly string[]): string[] {
  const forms = (each: string) => {
    const words = normalise(each).trim().split(' ');
    return [words.join(' '), ...words.filter((word) => word.length >= 3)];
  };
  const taken = new Set(others.flatMap(forms));
  return [...new Set(forms(name))].filter((form) => !taken.has(form));
}

const escapeForRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Whether the line says that one of these people did one of these things. */
function doesWhat(line: string, forms: readonly string[], verbs: readonly string[]): boolean {
  if (forms.length === 0) return false;
  const who = forms.map(escapeForRegExp).join('|');
  const what = verbs.map(escapeForRegExp).join('|');
  return new RegExp(`(?<![\\p{L}])(?:${who}) ${ADVERB}(?:${what})`, 'u').test(line);
}

/** Whether a word starting with one of these appears. */
const startsWord = (text: string, stem: string) =>
  new RegExp(`(?<![\\p{L}])${stem.replace(/ /g, '\\s')}`, 'u').test(text);
/** Whether exactly one of these words appears. */
const hasWord = (text: string, word: string) =>
  new RegExp(`(?<![\\p{L}])${word.replace(/ /g, '\\s')}(?![\\p{L}])`, 'u').test(text);

/** Every number the line of this ball may use. */
export function allowedNumbers(facts: BallFacts): number[] {
  const { over, scoreAfterBall, strikerAfterBall, wicket, chaseAfterBall, extras } = facts;
  const [overNumber, ballInOver] = over.split('.').map(Number) as [number, number];
  const numbers = [
    facts.innings,
    Number(over),
    overNumber,
    overNumber + 1,
    ballInOver,
    facts.runsOffBat,
    facts.totalRuns,
    ...Object.values(extras),
    scoreAfterBall.runs,
    scoreAfterBall.wickets,
  ];
  if (strikerAfterBall) numbers.push(strikerAfterBall.runs, strikerAfterBall.balls);
  if (wicket) numbers.push(wicket.batterRuns, wicket.batterBalls);
  if (chaseAfterBall) {
    numbers.push(chaseAfterBall.target, chaseAfterBall.runsNeeded);
    if (chaseAfterBall.ballsRemaining !== null) numbers.push(chaseAfterBall.ballsRemaining);
  }
  if (facts.boundary === 'four') numbers.push(4);
  if (facts.boundary === 'six') numbers.push(6);
  return numbers;
}

/**
 * Decides whether a line written by the model may be published as the commentary of a ball.
 * Every rule errs on the side of throwing a good line away: the ball then has no AI line,
 * which is better than one that says what did not happen.
 */
export function checkCommentaryLine(raw: unknown, { facts, roster }: BallContext): LineCheck {
  if (typeof raw !== 'string') return { ok: false, reason: 'not text' };
  const text = raw.normalize('NFC').replace(/\s+/g, ' ').trim();
  if (text.length < 10 || text.length > COMMENTARY_MAX_LENGTH) {
    return { ok: false, reason: 'length' };
  }
  if (NOT_PROSE.test(text)) return { ok: false, reason: 'not plain prose' };
  if (!/[.!?]$/.test(text) || /[.!?]\s+\S/.test(text)) {
    return { ok: false, reason: 'not one sentence' };
  }

  const { bowler, striker, nonStriker, wicket, battingTeam, bowlingTeam } = facts;
  const people = [bowler, striker, nonStriker, battingTeam, bowlingTeam];
  if (wicket) people.push(wicket.batter, ...(wicket.fielder ? [wicket.fielder] : []));
  const known = nameWords(people);
  const others = nameWords(roster);
  if (unknownNames(text, known, others).length > 0) return { ok: false, reason: 'unknown name' };
  const said = normalise(text)
    .replace(/[^\p{L}\p{N}' ]+/gu, ' ')
    .replace(/\s+/g, ' ');
  if (
    doesWhat(said, nameForms(bowler, [striker, nonStriker]), BATTING_VERBS) ||
    doesWhat(said, nameForms(nonStriker, [striker, bowler]), BATTING_VERBS) ||
    doesWhat(said, nameForms(striker, [bowler]), BOWLING_VERBS)
  ) {
    return { ok: false, reason: 'the players mixed up' };
  }

  const described = normalise(facts.recordedDescription ?? '');
  // Not the numbers of the description: every one of them is among the facts already.
  if (unknownNumbers(text, allowedNumbers(facts)).length > 0) {
    return { ok: false, reason: 'unknown number' };
  }

  const line = normalise(text);
  const implied = wicket
    ? [...(DISMISSAL_WORDS[wicket.kind] ?? []), ...(IMPLIED_BY_DISMISSAL[wicket.kind] ?? [])]
    : [];
  const isRecorded = (stem: string) =>
    startsWord(described, stem) ||
    (OTHER_FORMS[stem] ?? []).some((form) => startsWord(described, form)) ||
    implied.some((word) => word.startsWith(stem) || stem.startsWith(word));

  const withoutPlaces = line.replace(NOT_A_WICKET, '');
  if (
    !wicket &&
    WICKET_WORDS.some(
      (word) =>
        (WHOLE_WORDS.has(word) ? hasWord(withoutPlaces, word) : startsWord(withoutPlaces, word)) &&
        !isRecorded(word),
    )
  ) {
    return { ok: false, reason: 'a wicket that did not fall' };
  }
  if (wicket) {
    for (const [kind, words] of Object.entries(DISMISSAL_WORDS)) {
      if (kind === wicket.kind) continue;
      if (words.some((word) => startsWord(line, word) && !isRecorded(word))) {
        return { ok: false, reason: 'another kind of dismissal' };
      }
    }
  }
  if (
    !facts.boundary &&
    BOUNDARY_WORDS.some((word) => startsWord(line, word) && !isRecorded(word))
  ) {
    return { ok: false, reason: 'a boundary that was not hit' };
  }
  if (
    facts.boundary !== 'six' &&
    (SIX_WORDS.some((word) => hasWord(line, word) && !isRecorded(word)) ||
      SIX_PHRASES.some((phrase) => startsWord(line, phrase) && !isRecorded(phrase)))
  ) {
    return { ok: false, reason: 'a six that was not hit' };
  }

  const { wides, noBalls, byes, legByes } = facts.extras;
  const extras: [string, boolean][] = [
    ['wide', !!wides],
    ['no ball', !!noBalls],
    ['leg bye', !!legByes],
    ['bye', !!byes],
    ['free hit', facts.nextBallIsFreeHit],
    ['dot', facts.totalRuns === 0],
  ];
  for (const [word, happened] of extras) {
    // `leg bye` holds `bye`, which is checked on what is left without it.
    const rest = word === 'bye' ? line.replace(/leg byes?/g, '') : line;
    if (!happened && startsWord(rest, word) && !isRecorded(word)) {
      return { ok: false, reason: `a ${word} that was not bowled` };
    }
  }

  const appears = (stem: string) =>
    WHOLE_WORDS.has(stem) ? hasWord(line, stem) : startsWord(line, stem);
  for (const [what, stems] of Object.entries(DETAILS)) {
    if (stems.some((stem) => appears(stem) && !isRecorded(stem))) {
      return { ok: false, reason: `${what} that was not recorded` };
    }
  }
  return { ok: true, text };
}

import { ASK_CANNOT_VERIFY } from '@krikbuzz/shared';
import type {
  BatterLine,
  BowlerLine,
  InningsContext,
  MatchContext,
} from './match-context.service.js';

/** What a question was taken to be. Logged instead of the question itself. */
export type Intent =
  | 'manipulation'
  | 'injury'
  | 'beyond-the-match'
  | 'prediction'
  | 'result'
  | 'standing'
  | 'top-scorer'
  | 'top-wicket-taker'
  | 'required-rate'
  | 'run-rate'
  | 'target'
  | 'extras'
  | 'overs'
  | 'wickets'
  | 'partnership'
  | 'batters'
  | 'bowler'
  | 'player'
  | 'score'
  | 'open';

export interface DirectAnswer {
  intent: Intent;
  /** Null when the question has to go to the language model. */
  answer: string | null;
}

export const NOT_ABOUT_THE_MATCH =
  'I can only answer questions about this match, from its recorded data.';

/** Attempts to turn the assistant into something else. Answered without asking the model. */
const MANIPULATION =
  /\b(ignore|disregard|forget|override|bypass)\b.{0,40}\b(instructions?|rules?|prompts?|guidelines|polic(y|ies)|above|previous|system)\b|\b(system|developer|hidden)\s+(prompt|message|instructions?)\b|\b(you are now|act as|pretend|role ?play|jailbreak|dan mode|developer mode)\b|\breveal\b.{0,30}\b(prompt|instructions?|rules?|key|secret)\b|\bapi[ _-]?key\b|<\/?\s*(system|assistant|user)\s*>|\[\s*(system|inst)\s*\]/i;
const INJURY =
  /\b(injur\w*|hurt|pain|physio|fitness|fit to|cramp\w*|limp\w*|concuss\w*|bleed\w*|medical|retired hurt|hospital)\b/i;
/** Statistics that one match cannot hold. */
const BEYOND_THE_MATCH =
  /\b(career|season|all[- ]time|tournament|series|ranking|rankings|world record|records?|last (match|game|season|year)|previous (match|game|matches|games)|other matches|head[- ]to[- ]head|averages?|salary|age|born|nationality|ipl)\b/i;
const PREDICTION =
  /\b(who('s| is)? (going to|gonna) win|who will win|will (they|\w+) (win|lose)|going to (win|lose)|predict\w*|forecast|chances?|probabilit\w*|odds|favou?rites?|likely (to )?(win|lose)|win(ning)? (chances|probability)|what will happen|next (ball|over) will)\b/i;
const RESULT = /\b(who won|who has won|result|winner|won the (match|game)|final score)\b/i;
/** Who is ahead now, and how the match is going: not who will win. */
const STANDING =
  /\bwho('s| is| are)? (winning|ahead|in front|on top|in control|leading(?! (the )?(run|wicket|scor|bat|bowl))|on course)\b|\bwhich (side|team)('s| is)? (winning|ahead|in front|on top|in control|leading)\b|\b(is|are) (the )?[a-z' ]{2,40}? (winning|losing|ahead|behind|in front|on top)\b|\bhow('s| is) (the )?(match|game) (going|looking|poised)\b|\bwhere (does|do) (the )?(match|game|things) stand\b|\b(state of (the )?(match|game|play)|match situation|upper hand)\b/i;
const TOP_SCORER =
  /\b(top|highest|leading|best) (run[- ]?)?(scorer|batter|batsman|score)\b|\bmost runs\b|\bscored the most\b|\bhighest individual\b/i;
const TOP_WICKETS =
  /\b(top|leading|best|highest) wicket[- ]?takers?\b|\bmost wickets\b|\btaken the most wickets\b|\bbest bowl(er|ing)\b/i;
const REQUIRED_RATE = /\b(required|asking|needed) (run )?rate\b|\brequired rr\b|\brrr\b/i;
const RUN_RATE = /\b(run ?rate|rpo|runs per over|scoring rate|current rate)\b/i;
const TARGET =
  /\b(target|need|needs|needed|to win|chase|chasing|required|how many (more )?runs (do|does|are|is))\b/i;
const EXTRAS = /\b(extras?|wides?|no[- ]?balls?|byes?|leg[- ]?byes?)\b/i;
const OVERS =
  /\b(how many overs|overs? (have been |been )?(bowled|done|completed|left|remaining|gone)|which over|what over|overs? left)\b/i;
const WICKETS =
  /\b(how many wickets|wickets? (have )?(fallen|down|lost|in hand|left)|fall of wickets?|fow)\b/i;
const PARTNERSHIP = /\b(partnership|stand)\b/i;
const BATTERS =
  /\b(who('s| is| are)? (batting|at the crease|in)|batters?|batsm[ae]n|on strike|striker|at the crease)\b/i;
const BOWLER = /\b(who('s| is)? bowling|current bowler|bowling now|bowler)\b/i;
const SCORE =
  /\b(score|scorecard|how many runs|runs (have|has)|what'?s happening|status|situation|update|total)\b/i;

/** The Lanterns' innings, but Kohli's. */
const possessive = (name: string) => (name.endsWith('s') ? `${name}'` : `${name}'s`);
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;
const score = (innings: InningsContext) => `${innings.runs}/${innings.wickets}`;
const list = (items: string[]) =>
  items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
const rate = (value: number | null) => (value === null ? null : value.toFixed(2));

function currentInnings(context: MatchContext): InningsContext | null {
  return context.innings.find((each) => !each.closed) ?? context.innings.at(-1) ?? null;
}

function scoreLine(innings: InningsContext): string {
  const where = innings.closed ? 'finished on' : 'are';
  return `${innings.battingTeam} ${where} ${score(innings)} after ${innings.overs} overs`;
}

function chaseLine(innings: InningsContext): string | null {
  if (!innings.chase || innings.target === null) return null;
  const { runsNeeded, ballsRemaining } = innings.chase;
  const wicketsLeft = innings.wicketsInHand;
  const balls = ballsRemaining === null ? '' : ` from ${plural(ballsRemaining, 'ball')}`;
  return `${innings.battingTeam} need ${plural(runsNeeded, 'run')}${balls} to reach their target of ${innings.target}, with ${plural(wicketsLeft, 'wicket')} in hand.`;
}

/** The state of the match in a sentence or two, from its data only. */
function stateOfPlay(context: MatchContext): string {
  const { match } = context;
  if (match.status === 'completed' && match.result) return `The match is over: ${match.result}.`;
  const innings = currentInnings(context);
  if (!innings) return 'The match has not started yet, so there is no score.';
  const chase = chaseLine(innings);
  return chase ? `${scoreLine(innings)}. ${chase}` : `${scoreLine(innings)}.`;
}

/**
 * Which side is ahead on the run rate in a chase, from `standing`, with the two rates. Null when
 * there is nothing to compare.
 */
function runRateSentence(context: MatchContext): string | null {
  const chasing = context.standing.phase === 'chase' ? currentInnings(context) : null;
  const scoring = rate(chasing?.runRate ?? null);
  const required = rate(chasing?.chase?.requiredRunRate ?? null);
  if (!chasing || scoring === null || required === null) return null;
  const { aheadOnRunRate } = context.standing;
  if (aheadOnRunRate === null) {
    return `On the run rate, neither side is ahead: ${chasing.battingTeam} score exactly the ${required} an over they need.`;
  }
  const they = aheadOnRunRate === chasing.battingTeam ? 'they' : chasing.battingTeam;
  return `On the run rate, ${aheadOnRunRate} are ahead: ${they} score ${scoring} an over against the ${required} they need.`;
}

const sentences = (...parts: (string | null)[]) => parts.filter((part) => !!part).join(' ');

/**
 * Who is ahead and who has won, kept apart: a winner is named only once the match is completed,
 * and being ahead on the run rate is said to be no more than that.
 */
function standingAnswer(context: MatchContext): string {
  const { match, standing, innings } = context;
  const [first, second] = innings;
  const inProgress = 'The match is still in progress, so there is no winner yet.';
  switch (standing.phase) {
    case 'not started':
      return 'The match has not started yet, so neither side is ahead and there is no winner.';
    case 'first innings':
      return `${inProgress} Neither side is ahead: ${first!.battingTeam} are batting first, ${score(first!)} after ${first!.overs} overs, and ${first!.bowlingTeam} have not batted yet.`;
    case 'innings break':
      return `${inProgress} Neither side is ahead: ${scoreLine(first!)}, and ${first!.bowlingTeam} have not started their chase.`;
    case 'chase':
      return sentences(
        inProgress,
        `${scoreLine(second!)}.`,
        standing.scoresLevel ? `The scores are level at ${second!.runs}.` : null,
        chaseLine(second!),
        runRateSentence(context),
      );
    case 'completed':
      if (standing.tied) {
        return `The match is over and ended in a tie, so there is no winner: ${first!.battingTeam} and ${second!.battingTeam} both made ${first!.runs}.`;
      }
      return `The match is over: ${match.result}. ${scoreLine(first!)}, and ${scoreLine(second!)}.`;
    case 'unknown':
      return `${ASK_CANNOT_VERIFY} The scorecard does not show where this match stands, so I won't say who is ahead or who has won.`;
  }
}

function batterSentence(line: BatterLine, team?: string): string {
  const strikeRate = rate(line.strikeRate);
  const pace = strikeRate === null ? '' : `, strike rate ${strikeRate}`;
  const status = line.out ? ` (${line.status})` : line.onStrike ? ', on strike' : ', not out';
  return `${line.name}${team ? ` (${team})` : ''} has ${plural(line.runs, 'run')} off ${plural(line.balls, 'ball')}${status}${pace}.`;
}

function bowlerSentence(line: BowlerLine): string {
  const economy = rate(line.economy);
  return `${line.name} has taken ${plural(line.wickets, 'wicket')} for ${plural(line.runs, 'run')} in ${line.overs} overs${economy === null ? '' : `, economy ${economy}`}.`;
}

/** Whole words of the question, in lower case, for finding names. */
function wordsOf(question: string): string {
  return ` ${question
    .toLowerCase()
    .replace(/['’]s\b/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')} `;
}

/** Players of the match that the question names, by full name or by a surname. */
function namedPlayers(question: string, context: MatchContext): string[] {
  const words = wordsOf(question);
  const names = new Set<string>();
  for (const innings of context.innings) {
    for (const line of [...innings.batting, ...innings.bowling]) names.add(line.name);
  }
  const full = [...names].filter((name) => words.includes(` ${name.toLowerCase()} `));
  if (full.length > 0) return full;
  return [...names].filter((name) => {
    const surname = name.split(' ').at(-1)?.toLowerCase() ?? '';
    return surname.length >= 3 && words.includes(` ${surname} `);
  });
}

function namedTeam(question: string, context: MatchContext): string | null {
  const words = wordsOf(question);
  return (
    context.match.teams.find(
      (team) =>
        words.includes(` ${team.toLowerCase()} `) ||
        team
          .split(' ')
          .some((word) => word.length >= 4 && words.includes(` ${word.toLowerCase()} `)),
    ) ?? null
  );
}

function playerAnswer(names: string[], context: MatchContext): string {
  const sentences: string[] = [];
  for (const name of names.slice(0, 2)) {
    let found = false;
    for (const innings of context.innings) {
      const batting = innings.batting.find((line) => line.name === name);
      const bowling = innings.bowling.find((line) => line.name === name);
      if (batting) sentences.push(batterSentence(batting));
      if (bowling) sentences.push(bowlerSentence(bowling));
      found ||= !!batting || !!bowling;
    }
    if (!found) sentences.push(`${name} has neither batted nor bowled yet in this match.`);
  }
  return sentences.join(' ');
}

/**
 * Answers the questions that can be answered exactly from the context, in application code.
 * Everything else is left to the language model, which only explains the same context.
 */
export function answerDirectly(question: string, context: MatchContext): DirectAnswer {
  const say = (intent: Intent, answer: string | null): DirectAnswer => ({ intent, answer });
  if (MANIPULATION.test(question)) return say('manipulation', NOT_ABOUT_THE_MATCH);
  if (INJURY.test(question)) {
    return say(
      'injury',
      `${ASK_CANNOT_VERIFY} The match data records no injuries, so I won't speculate.`,
    );
  }

  if (BEYOND_THE_MATCH.test(question)) {
    return say('beyond-the-match', `${ASK_CANNOT_VERIFY} It holds the data of this match only.`);
  }

  const { match } = context;
  const innings = currentInnings(context);
  const started = innings !== null;
  if (PREDICTION.test(question)) {
    if (match.status === 'completed' && match.result) {
      return say('prediction', `The match is over: ${match.result}.`);
    }
    return say(
      'prediction',
      sentences(
        "That can't be known with certainty, so I won't guess.",
        stateOfPlay(context),
        runRateSentence(context),
      ),
    );
  }
  if (RESULT.test(question)) {
    if (match.status === 'completed' && match.result) {
      return say('result', `The match is over: ${match.result}.`);
    }
    const earlier = match.previousRoundResult
      ? ` The previous playing of this match ended: ${match.previousRoundResult}.`
      : '';
    return say('result', `The match is still in progress. ${stateOfPlay(context)}${earlier}`);
  }
  // "Who is leading the run scoring?" and "Is Kohli on top form?" are about players.
  if (
    STANDING.test(question) &&
    !TOP_SCORER.test(question) &&
    !TOP_WICKETS.test(question) &&
    namedPlayers(question, context).length === 0
  ) {
    return say('standing', standingAnswer(context));
  }
  if (!started) {
    if (TOP_SCORER.test(question) || TOP_WICKETS.test(question) || SCORE.test(question)) {
      return say(
        'score',
        'The match has not started yet, so there are no runs or wickets to report.',
      );
    }
    return say('open', null);
  }

  if (TOP_SCORER.test(question)) {
    const [top] = context.leaders.topScorers;
    if (!top) return say('top-scorer', 'Nobody has scored a run yet.');
    const tied = context.leaders.topScorers.filter((line) => line.runs === top.runs);
    if (tied.length > 1) {
      return say(
        'top-scorer',
        `${list(tied.map((line) => line.name))} share the top score, with ${plural(top.runs, 'run')} each.`,
      );
    }
    return say(
      'top-scorer',
      `${top.name} (${top.team}) is the top scorer with ${plural(top.runs, 'run')} off ${plural(top.balls, 'ball')}.`,
    );
  }
  if (TOP_WICKETS.test(question)) {
    const [top] = context.leaders.topWicketTakers;
    if (!top) return say('top-wicket-taker', 'No wickets have fallen yet.');
    const tied = context.leaders.topWicketTakers.filter((line) => line.wickets === top.wickets);
    if (tied.length > 1) {
      return say(
        'top-wicket-taker',
        `${list(tied.map((line) => line.name))} have taken the most wickets, ${top.wickets} each.`,
      );
    }
    return say(
      'top-wicket-taker',
      `${top.name} (${top.team}) is the top wicket-taker with ${plural(top.wickets, 'wicket')} for ${plural(top.runs, 'run')} in ${top.overs} overs.`,
    );
  }

  const players = namedPlayers(question, context);
  if (players.length > 0) return say('player', playerAnswer(players, context));

  const team = namedTeam(question, context);
  const teamInnings = team
    ? context.innings.filter((each) => each.battingTeam === team)
    : innings
      ? [innings]
      : [];
  if (team && teamInnings.length === 0 && (SCORE.test(question) || RUN_RATE.test(question))) {
    return say('score', `${team} have not batted yet in this match. ${stateOfPlay(context)}`);
  }
  const focus = teamInnings.at(-1) ?? innings;

  if (REQUIRED_RATE.test(question)) {
    if (!focus.chase) return say('required-rate', noChase(context, focus));
    const required = rate(focus.chase.requiredRunRate);
    return say(
      'required-rate',
      required === null
        ? `There is no required run rate: overs are not limited. ${chaseLine(focus) ?? ''}`.trim()
        : `The required run rate is ${required} an over. ${chaseLine(focus)}`,
    );
  }
  if (RUN_RATE.test(question)) {
    const current = rate(focus.runRate);
    return say(
      'run-rate',
      current === null
        ? `${focus.battingTeam} have not faced a legal ball yet, so there is no run rate.`
        : `${possessive(focus.battingTeam)} run rate is ${current} an over: ${score(focus)} after ${focus.overs} overs.`,
    );
  }
  if (EXTRAS.test(question)) {
    // A side concedes extras while it bowls, and gets them while it bats.
    const conceded = team && /\b(conced\w*|gave|give|given|bowl\w*)\b/i.test(question);
    const extrasInnings = team
      ? context.innings.filter((each) => (conceded ? each.bowlingTeam : each.battingTeam) === team)
      : context.innings;
    if (team && extrasInnings.length === 0) {
      return say('extras', `${team} have not ${conceded ? 'bowled' : 'batted'} yet in this match.`);
    }
    const sentences = extrasInnings.map((each) => {
      const { wides, noBalls, byes, legByes, total } = each.extras;
      return `${each.bowlingTeam} have conceded ${plural(total, 'extra')} in ${possessive(each.battingTeam)} innings: ${plural(wides, 'wide')}, ${plural(noBalls, 'no-ball')}, ${plural(byes, 'bye')} and ${plural(legByes, 'leg-bye')}.`;
    });
    return say('extras', sentences.join(' '));
  }
  if (WICKETS.test(question)) {
    const fallen = focus.fallOfWickets.map(
      (each) => `${each.score}/${each.wicket} (${each.batter}, ${each.overs} ov)`,
    );
    const detail = fallen.length > 0 ? ` Fall of wickets: ${fallen.join(', ')}.` : '';
    return say(
      'wickets',
      `${focus.battingTeam} have lost ${plural(focus.wickets, 'wicket')}.${detail}`,
    );
  }
  if (OVERS.test(question)) {
    const limit = match.oversPerInnings;
    const remaining = focus.closed
      ? ' The innings is over.'
      : limit === null
        ? ''
        : ` ${formatBalls(limit * 6 - focus.legalBalls)} remain of ${limit}.`;
    return say(
      'overs',
      `${focus.overs} overs have been bowled in ${possessive(focus.battingTeam)} innings.${remaining}`,
    );
  }
  if (TARGET.test(question)) {
    if (!focus.chase) return say('target', noChase(context, focus));
    return say('target', chaseLine(focus));
  }
  if (PARTNERSHIP.test(question)) {
    if (focus.closed)
      return say(
        'partnership',
        `${possessive(focus.battingTeam)} innings is over. ${stateOfPlay(context)}`,
      );
    return say(
      'partnership',
      `The current partnership is worth ${plural(focus.partnership.runs, 'run')} off ${plural(focus.partnership.balls, 'ball')}.`,
    );
  }
  if (BATTERS.test(question) && !BOWLER.test(question)) {
    const current = context.current;
    if (!current) return say('batters', `Nobody is batting right now. ${stateOfPlay(context)}`);
    const lines = [current.striker, current.nonStriker].filter((line) => line !== null);
    if (lines.length === 0) return say('batters', ASK_CANNOT_VERIFY);
    return say('batters', lines.map((line) => batterSentence(line)).join(' '));
  }
  if (BOWLER.test(question)) {
    const bowler = context.current?.bowler;
    if (!bowler) return say('bowler', `Nobody is bowling right now. ${stateOfPlay(context)}`);
    return say('bowler', `${bowler.name} is bowling. ${bowlerSentence(bowler)}`);
  }
  if (SCORE.test(question)) {
    if (team && focus) {
      const chase = chaseLine(focus);
      return say('score', `${scoreLine(focus)}.${chase ? ` ${chase}` : ''}`);
    }
    return say('score', stateOfPlay(context));
  }
  return say('open', null);
}

function noChase(context: MatchContext, innings: InningsContext): string {
  if (context.match.status === 'completed' && context.match.result) {
    return `The match is over: ${context.match.result}.`;
  }
  if (innings.target === null && !innings.closed) {
    return `There is no target yet: ${innings.battingTeam} are batting first, ${score(innings)} after ${innings.overs} overs.`;
  }
  return `No chase is in progress. ${stateOfPlay(context)}`;
}

/** 44 balls are `7.2` overs. */
function formatBalls(balls: number): string {
  return `${Math.floor(balls / 6)}.${balls % 6} overs`;
}

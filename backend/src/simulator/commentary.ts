import type { Delivery, Wicket } from '../scoring/delivery.js';
import type { InningsState } from '../scoring/innings.js';
import { pick, type Random } from './random.js';

/** Says nothing about the score or the match, so every line is true whenever it is used. */
const LINES = {
  dot: [
    'Defended back down the pitch.',
    'Good length outside off, left alone.',
    'Driven hard, straight to mid-off.',
    'Beaten outside off stump.',
    'Pushed to cover, no run.',
    'A yorker, dug out.',
    'Too straight to cut, and played back to the bowler.',
    'Slower ball, and the batter is early on the shot.',
    'Short, and the batter sways out of the way.',
    'Hit firmly, but the fielder at point gets down to stop it.',
    'Swing and a miss.',
    'On the pads, and picked out at short midwicket.',
  ],
  one: [
    'Worked off the pads for a single.',
    'Pushed to long-on for one.',
    'Dabbed to third for a single.',
    'Dropped at the feet, and they take a quick single.',
    'Driven to deep cover for one.',
    'Turned to deep square leg for a single.',
    'Punched off the back foot to the sweeper for one.',
    'Mistimed, but it lands safely, and they get one.',
    'Tucked behind square for one.',
    'Swept along the ground to deep backward square. One run.',
  ],
  two: [
    'Clipped into the gap at midwicket, and they come back for two.',
    'Driven wide of long-off for two.',
    'Cut in front of point, and good running makes it two.',
  ],
  three: [
    'Timed into the gap, and pulled back just inside the rope. Three.',
    'Lofted over cover, and they run three before the throw comes in.',
  ],
  four: [
    'Driven through extra cover for four.',
    'Short and wide, cut away for four.',
    'Pulled in front of square for four.',
    'Edged past slip, and it runs away for four.',
    'Swept fine, and it beats the fielder to the rope. Four.',
  ],
  six: [
    'Picked up over long-on for six.',
    'Down the pitch and lofted straight for six.',
    'Pulled high over deep midwicket for six.',
    'Slog-swept into the crowd for six.',
  ],
} as const;

const RUNS = ['dot', 'one', 'two', 'three', 'four', 'five', 'six'] as const;
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

function describeWicket(
  { kind, dismissedId, fielderId }: Wicket,
  state: InningsState,
  ball: Delivery,
  nameOf: (id: string) => string,
): string {
  const batter = nameOf(dismissedId);
  const fielder = fielderId === null ? 'the fielder' : nameOf(fielderId);
  const scored =
    (state.batters.find((each) => each.playerId === dismissedId)?.runs ?? 0) +
    (dismissedId === ball.strikerId ? ball.runsOffBat : 0);
  const how = {
    bowled: 'Through the gate and into the stumps.',
    caught:
      fielderId === ball.bowlerId
        ? 'Hit straight back and caught by the bowler.'
        : `Up in the air, and ${fielder} takes the catch.`,
    lbw: 'Hit on the pad in front of the stumps, and the finger goes up.',
    stumped: `Out of the crease and beaten, and ${fielder} whips off the bails.`,
    hit_wicket: 'Too far back in the crease, and the bat hits the stumps.',
    run_out:
      ball.runsOffBat > 0
        ? `They want a second, but the throw from ${fielder} is quicker.`
        : `There was never a run there, and ${fielder} hits the stumps.`,
  }[kind];
  return `OUT! ${how} ${batter} goes for ${scored}.`;
}

function describeBall(
  state: InningsState,
  ball: Delivery,
  nameOf: (id: string) => string,
  random: Random,
): string {
  const { runsOffBat, wides, noBalls, byes, legByes, boundary, wicket } = ball;
  const wide = wides === 0 ? '' : boundary ? 'Wide, and it runs all the way to the rope.' : 'Wide.';
  if (wicket) {
    return [wide, describeWicket(wicket, state, ball, nameOf)].filter(Boolean).join(' ');
  }
  if (wide) return wides === 2 ? 'Wide, and they take a run as well.' : wide;
  if (byes > 0) return `Past everyone. ${plural(byes, 'bye')}.`;
  if (legByes > 0) return `Off the pads. ${plural(legByes, 'leg-bye')}.`;
  const shot = RUNS[runsOffBat];
  const line =
    shot && shot !== 'five' ? pick(random, LINES[shot]) : `${plural(runsOffBat, 'run')}.`;
  if (noBalls === 0) return line;
  return [
    'No-ball.',
    runsOffBat > 0 && line,
    state.setup.freeHits && 'The next ball is a free hit.',
  ]
    .filter(Boolean)
    .join(' ');
}

/** One line of commentary, such as `Pellow to Ferrow. Driven through extra cover for four.` */
export function writeCommentary(
  state: InningsState,
  ball: Delivery,
  nameOf: (id: string) => string,
  random: Random,
): string {
  const surname = (id: string) => nameOf(id).split(' ').at(-1) ?? nameOf(id);
  return `${surname(ball.bowlerId)} to ${surname(ball.strikerId)}. ${describeBall(state, ball, surname, random)}`;
}

import type { Delivery } from '../scoring/delivery.js';
import type { Ball } from './ball.entity.js';

/** A stored ball as the scoring engine sees it. */
export function toDelivery(ball: Ball): Delivery {
  const { strikerId, nonStrikerId, bowlerId, runsOffBat, wides, noBalls, byes, legByes } = ball;
  return {
    strikerId,
    nonStrikerId,
    bowlerId,
    runsOffBat,
    wides,
    noBalls,
    byes,
    legByes,
    boundary: ball.boundary,
    wicket:
      ball.wicket === null || ball.dismissedPlayerId === null
        ? null
        : {
            kind: ball.wicket,
            dismissedId: ball.dismissedPlayerId,
            fielderId: ball.fielderId,
          },
  };
}

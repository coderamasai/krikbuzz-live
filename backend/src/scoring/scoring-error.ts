/** The delivery breaks a rule of the game, so it was not scored. */
export class ScoringError extends Error {
  override readonly name = 'ScoringError';
}

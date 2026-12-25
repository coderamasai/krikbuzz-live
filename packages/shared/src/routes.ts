/** Path segment that every REST endpoint is served under. */
export const API_PREFIX = 'api';

/** Endpoint paths, relative to {@link API_PREFIX}. */
export const API_ROUTES = {
  health: 'health',
  signup: 'auth/signup',
  login: 'auth/login',
  currentUser: 'auth/me',
  adminUsers: 'admin/users',
  matches: 'matches',
  pushKey: 'push/key',
} as const;

/** Paths of one match, relative to {@link API_PREFIX}. */
export const matchPath = (matchId: string): string =>
  `${API_ROUTES.matches}/${encodeURIComponent(matchId)}`;
export const matchBallsPath = (matchId: string): string => `${matchPath(matchId)}/balls`;
export const matchPredictionsPath = (matchId: string): string =>
  `${matchPath(matchId)}/predictions`;
export const ownPredictionsPath = (matchId: string): string =>
  `${matchPredictionsPath(matchId)}/me`;
export const leaderboardPath = (matchId: string): string => `${matchPath(matchId)}/leaderboard`;
export const matchSimulatePath = (matchId: string): string => `${matchPath(matchId)}/simulate`;
export const matchChatPath = (matchId: string): string => `${matchPath(matchId)}/chat`;
export const matchCommentaryPath = (matchId: string): string => `${matchPath(matchId)}/commentary`;
export const matchAskPath = (matchId: string): string => `${matchPath(matchId)}/ask`;
export const matchPushSubscriptionsPath = (matchId: string): string =>
  `${matchPath(matchId)}/push-subscriptions`;
export const inningsSummaryPath = (matchId: string, inningsId: string): string =>
  `${matchPath(matchId)}/innings/${encodeURIComponent(inningsId)}/summary`;

import { describe, expect, it } from '@jest/globals';
import { wicketAlertMessage, type WicketFacts } from './wicket-alert-message.js';

const facts: WicketFacts = {
  matchId: 'demo',
  sequence: 58,
  kind: 'caught',
  dismissed: { id: 'p1', name: 'Ari Thessel' },
  bowler: { id: 'p2', name: 'Dev Pellow' },
  fielder: { id: 'p3', name: 'Jon Marr' },
  battingTeam: { name: 'Harbour City', code: 'HCH' },
  runs: 87,
  wickets: 3,
  legalBalls: 58,
};

describe('wicketAlertMessage', () => {
  it('says who was out, how, and the score, as a scorecard would', () => {
    expect(wicketAlertMessage(facts)).toEqual({
      type: 'wicket',
      matchId: 'demo',
      sequence: 58,
      title: 'Wicket! HCH 87/3',
      body: 'Ari Thessel c Marr b Pellow. Harbour City are 87/3 after 9.4 overs.',
    });
  });

  it.each([
    ['bowled', null, 'Ari Thessel b Pellow.'],
    ['lbw', null, 'Ari Thessel lbw b Pellow.'],
    ['stumped', { id: 'p3', name: 'Jon Marr' }, 'Ari Thessel st Marr b Pellow.'],
    ['run_out', { id: 'p3', name: 'Jon Marr' }, 'Ari Thessel run out (Marr).'],
    ['run_out', null, 'Ari Thessel run out.'],
    ['hit_wicket', null, 'Ari Thessel hit wicket b Pellow.'],
    ['caught', { id: 'p2', name: 'Dev Pellow' }, 'Ari Thessel c & b Pellow.'],
  ] as const)('describes %s', (kind, fielder, start) => {
    expect(wicketAlertMessage({ ...facts, kind, fielder }).body.startsWith(start)).toBe(true);
  });

  it('keeps to the lengths that the service worker accepts', () => {
    const long = 'X'.repeat(300);
    const alert = wicketAlertMessage({
      ...facts,
      dismissed: { id: 'p1', name: long },
      battingTeam: { name: long, code: long },
    });

    expect(alert.title.length).toBeLessThanOrEqual(120);
    expect(alert.body.length).toBeLessThanOrEqual(240);
  });
});

import { describe, expect, it } from '@jest/globals';
import { clickTarget, matchUrl, toWicketNotification, UNREADABLE_PUSH } from './wicketAlert';

const ORIGIN = 'https://krikbuzz.example';
const alert = {
  type: 'wicket',
  matchId: 'demo',
  sequence: 58,
  title: 'Wicket! HCH 87/3',
  body: 'Ari Thessel c Marr b Pellow. Harbour City are 87/3 after 9.4 overs.',
};

describe('toWicketNotification', () => {
  it('shows a wicket alert once, and leads to its match', () => {
    expect(toWicketNotification(alert)).toEqual({
      title: 'Wicket! HCH 87/3',
      options: {
        body: alert.body,
        tag: 'wicket-demo-58',
        icon: '/icons/icon-192.png',
        badge: '/icons/badge-96.png',
        data: { url: '/matches/demo' },
      },
    });
  });

  it.each([
    ['nothing', null],
    ['another type', { ...alert, type: 'result' }],
    ['a match ID that is not one', { ...alert, matchId: '../account' }],
    ['no ball', { ...alert, sequence: 0 }],
    ['an empty title', { ...alert, title: ' ' }],
    ['a very long body', { ...alert, body: 'x'.repeat(241) }],
  ])('refuses %s', (_case, data) => {
    expect(toWicketNotification(data)).toBeNull();
  });

  it('has a plain message for a push it cannot read, which makes up nothing', () => {
    expect(UNREADABLE_PUSH.options.body).toBe('Open Krikbuzz Live for the latest score.');
    expect(UNREADABLE_PUSH.options.data.url).toBe('/');
  });
});

describe('clickTarget', () => {
  it('opens the match of the notification on this site', () => {
    expect(clickTarget({ url: matchUrl('demo') }, ORIGIN)).toBe(`${ORIGIN}/matches/demo`);
  });

  it.each([
    ['another site', { url: 'https://attacker.example/' }],
    ['a protocol-relative address', { url: '//attacker.example/' }],
    ['a script', { url: 'javascript:alert(1)' }],
    ['nothing', null],
  ])('opens the home page instead of %s', (_case, data) => {
    expect(clickTarget(data, ORIGIN)).toBe(`${ORIGIN}/`);
  });
});

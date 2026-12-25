import { describe, expect, it } from '@jest/globals';
import { databaseHint, wicketNotificationId } from './wicket-alerts.js';

describe('wicketNotificationId', () => {
  it('is the tag under which the service worker shows the wicket', () => {
    // frontend/src/sw/wicketAlert.test.ts expects the same.
    expect(wicketNotificationId({ matchId: 'demo', sequence: 58 })).toBe('wicket-demo-58');
  });
});

describe('databaseHint', () => {
  it.each(['42P01', '42703'])('names the migration for %s', (code) => {
    expect(databaseHint(Object.assign(new Error('missing'), { code }))).toContain('migration:run');
  });

  it('has nothing to say about other errors', () => {
    expect(databaseHint(new Error('connection lost'))).toBeUndefined();
    expect(databaseHint(null)).toBeUndefined();
  });
});

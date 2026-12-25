import { describe, expect, it } from '@jest/globals';
import { cacheName, isNeverCached, isOwnCache, strategyFor } from './routes';

const ORIGIN = 'https://krikbuzz.example';
const PRECACHED = new Set(['/index.html', '/assets/index-abc.js', '/icons/icon-192.png']);
const request = (url: string, mode = 'no-cors', method = 'GET') => ({ url, mode, method });

describe('strategyFor', () => {
  it('answers pages from the network, with the cached shell as the fallback', () => {
    expect(strategyFor(request(`${ORIGIN}/matches/demo`, 'navigate'), ORIGIN, PRECACHED)).toBe(
      'navigation',
    );
  });

  it('answers built files from the cache', () => {
    expect(strategyFor(request(`${ORIGIN}/assets/index-abc.js`), ORIGIN, PRECACHED)).toBe(
      'precached',
    );
  });

  it.each([
    ['the API', `${ORIGIN}/api/matches/demo`],
    ['the API of an account', `${ORIGIN}/api/auth/me`],
    ['the live connection', `${ORIGIN}/ws/live?matchId=demo`],
    ['the API on its own origin', 'https://krikbuzz-api.example/api/matches/demo'],
    ['the service worker itself', `${ORIGIN}/sw.js`],
    ['a file that is not part of the build', `${ORIGIN}/assets/other.js`],
    ['a built file asked for with a query', `${ORIGIN}/assets/index-abc.js?v=2`],
  ])('leaves %s to the browser', (_case, url) => {
    expect(strategyFor(request(url), ORIGIN, PRECACHED)).toBe('network');
  });

  it('never handles a request that changes something, nor a page of the API', () => {
    expect(strategyFor(request(`${ORIGIN}/api/chat`, 'cors', 'POST'), ORIGIN, PRECACHED)).toBe(
      'network',
    );
    expect(
      strategyFor(request(`${ORIGIN}/index.html`, 'navigate', 'POST'), ORIGIN, PRECACHED),
    ).toBe('network');
    expect(strategyFor(request(`${ORIGIN}/api/health`, 'navigate'), ORIGIN, PRECACHED)).toBe(
      'network',
    );
  });
});

describe('caches', () => {
  it('names a cache after its build, and knows its own', () => {
    expect(cacheName('abc123')).toBe('krikbuzz-live-abc123');
    expect(isOwnCache('krikbuzz-live-old')).toBe(true);
    expect(isOwnCache('another-app')).toBe(false);
    expect(isNeverCached('/apiary')).toBe(false);
  });
});

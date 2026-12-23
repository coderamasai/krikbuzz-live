import { TestEnvironment } from 'jest-environment-jsdom';

/**
 * jsdom plus the web APIs that browsers provide and jsdom lacks. React Router
 * uses them for navigation. AbortController comes from Node too, because Node's
 * Request rejects jsdom's version of an abort signal.
 */
export default class BrowserLikeEnvironment extends TestEnvironment {
  async setup() {
    await super.setup();
    Object.assign(this.global, {
      AbortController,
      AbortSignal,
      Headers,
      Request,
      Response,
      TextDecoder,
      TextEncoder,
    });
  }
}

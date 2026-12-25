import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { APP_UPDATED_EVENT, registerServiceWorker } from './registerServiceWorker';

class FakeContainer extends EventTarget {
  controller: object | null;
  readonly register = jest.fn<
    (url: string, options: RegistrationOptions) => Promise<{ update: () => Promise<void> }>
  >(() => Promise.resolve({ update: () => Promise.resolve() }));

  constructor(controller: object | null) {
    super();
    this.controller = controller;
  }
}

const updates = jest.fn();

afterEach(() => {
  window.removeEventListener(APP_UPDATED_EVENT, updates);
  updates.mockReset();
});

describe('registerServiceWorker', () => {
  it('registers /sw.js for the whole site, past the HTTP cache', () => {
    const container = new FakeContainer(null);

    registerServiceWorker(container as unknown as ServiceWorkerContainer);

    expect(container.register).toHaveBeenCalledWith('/sw.js', {
      scope: '/',
      updateViaCache: 'none',
    });
  });

  it('announces a new version, but not the first install', () => {
    window.addEventListener(APP_UPDATED_EVENT, updates);
    const container = new FakeContainer(null);
    registerServiceWorker(container as unknown as ServiceWorkerContainer);

    container.dispatchEvent(new Event('controllerchange'));
    expect(updates).not.toHaveBeenCalled();

    container.dispatchEvent(new Event('controllerchange'));
    expect(updates).toHaveBeenCalledTimes(1);
  });

  it('announces a new version that replaces the one in control', () => {
    window.addEventListener(APP_UPDATED_EVENT, updates);
    const container = new FakeContainer({});
    registerServiceWorker(container as unknown as ServiceWorkerContainer);

    container.dispatchEvent(new Event('controllerchange'));

    expect(updates).toHaveBeenCalledTimes(1);
  });
});

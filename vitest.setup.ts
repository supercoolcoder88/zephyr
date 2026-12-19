import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

afterEach(cleanup);

// jsdom has no ResizeObserver, which react-resizable-panels needs.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

// jsdom has no requestIdleCallback, which loads likely threads after launch.
globalThis.requestIdleCallback ??= (callback) =>
  window.setTimeout(() =>
    callback({ didTimeout: false, timeRemaining: () => 0 }),
  );
globalThis.cancelIdleCallback ??= (id) => clearTimeout(id);

import '@testing-library/jest-dom/jest-globals';

// jsdom has no layout, so it cannot scroll. The router restores scroll positions.
// A test that runs in plain Node has no window.
if (typeof window !== 'undefined') window.scrollTo = () => undefined;

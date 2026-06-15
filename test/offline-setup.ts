import { beforeAll } from 'vitest';

beforeAll(() => {
  const realFetch = globalThis.fetch;
  // Offline guarantee: every fetch throws unless a later group registers a fixture URL.
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString();
    throw new Error(`offline: blocked fetch to unregistered URL: ${url}`);
    // realFetch intentionally unused in Phase 0; kept for future fixture registration.
    void realFetch;
  }) as typeof fetch;
});

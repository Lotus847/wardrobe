import { withColdStartRetry } from '@wardrobe/db/cold-start.js';

/** Run a connect/first-query through the shared cold-start one-retry. */
export async function connectWithRetry<T>(fn: () => Promise<T>): Promise<T> {
  return withColdStartRetry(fn);
}

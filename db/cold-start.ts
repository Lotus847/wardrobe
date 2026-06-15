/** A Neon scale-to-zero cold start surfaces as one of these connect-shaped messages. */
const COLD_START_RE = /connection terminated|connect ETIMEDOUT|connection timeout|terminated unexpectedly/i;

function isColdStart(err: unknown): boolean {
  return err instanceof Error && COLD_START_RE.test(err.message);
}

/**
 * Run `fn`; on a connect-shaped failure retry EXACTLY once. A second connect-shaped
 * failure propagates; a non-connect error is never retried (propagates immediately).
 */
export async function withColdStartRetry<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (!isColdStart(err)) throw err; // real error — do not retry
    return await fn();                // exactly one retry; a second failure propagates
  }
}

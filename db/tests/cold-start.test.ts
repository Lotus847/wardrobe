import { describe, it, expect, vi } from 'vitest';
import { withColdStartRetry } from '../cold-start.js';

describe('withColdStartRetry', () => {
  it('retries exactly once on a connect-shaped error then returns the second result', async () => {
    const fn = vi.fn()
      .mockRejectedValueOnce(new Error('Connection terminated due to connection timeout'))
      .mockResolvedValueOnce('ok');
    await expect(withColdStartRetry(fn)).resolves.toBe('ok');
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('propagates a second consecutive connect-shaped failure (no infinite retry)', async () => {
    const fn = vi.fn()
      .mockRejectedValueOnce(new Error('connect ETIMEDOUT'))
      .mockRejectedValueOnce(new Error('Connection terminated unexpectedly'));
    await expect(withColdStartRetry(fn)).rejects.toThrow(/terminated unexpectedly/);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('does NOT retry a non-connect error (propagates immediately)', async () => {
    const fn = vi.fn().mockRejectedValueOnce(new Error('relation "jobs" does not exist'));
    await expect(withColdStartRetry(fn)).rejects.toThrow(/relation "jobs" does not exist/);
    expect(fn).toHaveBeenCalledTimes(1); // tried once, not retried
  });
});

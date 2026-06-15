import { describe, it, expect, vi } from 'vitest';
import { connectWithRetry } from '../src/connect.js';

describe('connectWithRetry (cold-start one-retry)', () => {
  it('retries exactly once then succeeds', async () => {
    const fn = vi.fn()
      .mockRejectedValueOnce(new Error('Connection terminated due to connection timeout'))
      .mockResolvedValueOnce({ ok: true });
    const res = await connectWithRetry(fn);
    expect(res).toEqual({ ok: true });
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('propagates a second consecutive failure (no infinite retry)', async () => {
    const fn = vi.fn()
      .mockRejectedValueOnce(new Error('connect ETIMEDOUT 10.0.0.1:5432'))
      .mockRejectedValueOnce(new Error('Connection terminated unexpectedly'));
    await expect(connectWithRetry(fn)).rejects.toThrow('Connection terminated unexpectedly');
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('does NOT retry a non-connect error (propagates immediately)', async () => {
    const fn = vi.fn().mockRejectedValueOnce(new Error('syntax error at or near "SELCT"'));
    await expect(connectWithRetry(fn)).rejects.toThrow(/syntax error/);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});

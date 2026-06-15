import { describe, it, expect } from 'vitest';
import { getContainerPool } from '@wardrobe/db/tests/helpers/container.js';
import { acquireSessionLock, releaseSessionLock } from '../src/lock.js';

describe('advisory session lock (real Postgres)', () => {
  it('a second client cannot acquire while the first holds it; can after release', async () => {
    const pool = await getContainerPool();
    const a = await pool.connect();
    const b = await pool.connect();
    try {
      expect(await acquireSessionLock(a)).toBe(true);
      expect(await acquireSessionLock(b)).toBe(false); // held by a
      await releaseSessionLock(a);
      expect(await acquireSessionLock(b)).toBe(true);  // now free
      await releaseSessionLock(b);
    } finally {
      a.release();
      b.release();
    }
  });
});

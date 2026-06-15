import { describe, it, expect, afterEach } from 'vitest';
import { Pool } from 'pg';
import { getWorkerPool } from '../client.js';

const saved = process.env.DATABASE_URL_UNPOOLED;
afterEach(() => {
  if (saved === undefined) delete process.env.DATABASE_URL_UNPOOLED;
  else process.env.DATABASE_URL_UNPOOLED = saved;
});

describe('getWorkerPool', () => {
  it('throws when DATABASE_URL_UNPOOLED is unset', () => {
    delete process.env.DATABASE_URL_UNPOOLED;
    expect(() => getWorkerPool()).toThrow(/DATABASE_URL_UNPOOLED/);
  });

  it('returns a singleton pg.Pool built from DATABASE_URL_UNPOOLED', () => {
    process.env.DATABASE_URL_UNPOOLED = 'postgres://u:p@localhost:5432/wardrobe';
    const a = getWorkerPool();
    const b = getWorkerPool();
    expect(a).toBeInstanceOf(Pool);
    expect(b).toBe(a); // same instance on the second call
  });
});

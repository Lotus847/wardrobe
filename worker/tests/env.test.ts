import { describe, it, expect, afterEach } from 'vitest';
import { assertSecrets } from '../src/env.js';

const saved = process.env.DATABASE_URL_UNPOOLED;
afterEach(() => {
  if (saved === undefined) delete process.env.DATABASE_URL_UNPOOLED;
  else process.env.DATABASE_URL_UNPOOLED = saved;
});

describe('assertSecrets', () => {
  it('throws when DATABASE_URL_UNPOOLED is missing', () => {
    delete process.env.DATABASE_URL_UNPOOLED;
    expect(() => assertSecrets()).toThrow(/DATABASE_URL_UNPOOLED/);
  });
  it('passes when DATABASE_URL_UNPOOLED is present', () => {
    process.env.DATABASE_URL_UNPOOLED = 'postgres://x';
    expect(() => assertSecrets()).not.toThrow();
  });
});

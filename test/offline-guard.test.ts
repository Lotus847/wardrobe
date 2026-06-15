import { describe, it, expect } from 'vitest';

describe('offline guarantee', () => {
  it('throws on any real network fetch', async () => {
    await expect(fetch('https://example.com')).rejects.toThrow(/offline|unregistered URL/i);
  });
});

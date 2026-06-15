import { describe, expect, it } from 'vitest';
import { sep } from 'node:path';
import { imageUrlFor, resolveStoredPath, UPLOAD_DIR } from './storage';

describe('lib/storage', () => {
  it('imageUrlFor maps a stored name to the /api/images URL', () => {
    expect(imageUrlFor('abc.png')).toBe('/api/images/abc.png');
  });

  it('resolveStoredPath returns an absolute path inside data/uploads', () => {
    const p = resolveStoredPath('abc.png');
    // Absolute, anchored at the uploads dir, ending in the requested name.
    expect(p.startsWith(UPLOAD_DIR + sep)).toBe(true);
    expect(p.endsWith(`uploads${sep}abc.png`)).toBe(true);
  });

  it('resolveStoredPath rejects path traversal', () => {
    expect(() => resolveStoredPath('../secret')).toThrow();
    expect(() => resolveStoredPath('..')).toThrow();
    expect(() => resolveStoredPath('foo/bar')).toThrow();
    expect(() => resolveStoredPath('foo\\bar')).toThrow();
  });
});

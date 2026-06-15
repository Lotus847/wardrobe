// Local image storage: saves uploaded/scraped bytes under ./data/uploads and
// serves them back via /api/images/<name>. Replaces Vercel Blob for the
// fully-local, no-accounts runtime. Node runtime only (fs/promises + crypto).
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

/** Absolute directory where image bytes live. Mirrors $LOCAL_DATA_DIR/uploads. */
export const UPLOAD_DIR = resolve(process.env.LOCAL_DATA_DIR ?? './data', 'uploads');

/** Public URL for a stored image name. */
export function imageUrlFor(name: string): string {
  return `/api/images/${name}`;
}

/**
 * Resolve a stored image NAME (not a path) to its absolute on-disk location,
 * rejecting anything that could escape UPLOAD_DIR. The name is a flat filename
 * like `ab12cd34.png` — it must not contain a path separator or `..`.
 */
export function resolveStoredPath(name: string): string {
  if (!name || name.includes('/') || name.includes('\\') || name.includes('..')) {
    throw new Error(`Illegal image name (path traversal rejected): ${name}`);
  }
  return resolve(UPLOAD_DIR, name);
}

/**
 * Persist image bytes to disk and return the public URL. The filename is the
 * first 16 hex chars of the sha256 of the bytes plus the given extension, so
 * identical bytes dedupe to the same name (content-addressed).
 */
export async function saveImageBytes(buf: Buffer, ext: string): Promise<string> {
  const hash = createHash('sha256').update(buf).digest('hex').slice(0, 16);
  const cleanExt = ext.replace(/^\./, '');
  const name = `${hash}.${cleanExt}`;
  await mkdir(UPLOAD_DIR, { recursive: true });
  await writeFile(resolveStoredPath(name), buf);
  return imageUrlFor(name);
}

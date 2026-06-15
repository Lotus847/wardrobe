// Serves locally-stored image bytes saved by lib/storage.ts. URL scheme:
//   /api/images/<sha-or-name>.<ext>
// Reachable behind the unlock gate because middleware.ts excludes /api.
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { NextResponse } from 'next/server';
import { resolveStoredPath } from '@/lib/storage';

export const runtime = 'nodejs';

const CONTENT_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
};

export async function GET(
  _req: Request,
  ctx: { params: Promise<{ path: string[] }> },
): Promise<Response> {
  const { path } = await ctx.params;

  // Image names are flat (a single segment); a nested path is never legitimate.
  if (!Array.isArray(path) || path.length !== 1) {
    return new NextResponse('Not found', { status: 404 });
  }
  const name = path[0]!;

  let filePath: string;
  try {
    filePath = resolveStoredPath(name); // throws on traversal
  } catch {
    return new NextResponse('Not found', { status: 404 });
  }

  let bytes: Buffer;
  try {
    bytes = await readFile(filePath);
  } catch {
    return new NextResponse('Not found', { status: 404 });
  }

  const contentType = CONTENT_TYPES[extname(name).toLowerCase()] ?? 'application/octet-stream';
  return new NextResponse(bytes as unknown as BodyInit, {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Cache-Control': 'public, max-age=31536000, immutable',
    },
  });
}

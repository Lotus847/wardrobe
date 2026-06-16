// Bulk catalog endpoint — the upload page POSTs garment photos here.
//
// WHY a route handler (and not a server action imported by the page): the local
// vision stack is Node-only (@huggingface/transformers → onnxruntime-node, plus
// sharp — native .node addons). If the client upload page imported the upload
// SERVER ACTION directly, Next would walk that action's module graph to register a
// client action reference and try to compile the native vision deps for the browser
// target, failing `next dev` with "Module not found: Can't resolve
// '@huggingface/transformers'". A route handler is never part of a client bundle,
// so the vision code stays entirely server-side. The page reaches it via fetch.
import { NextResponse } from 'next/server';
import { uploadItems } from '@/lib/actions/upload';

// Cataloging loads the CLIP model + pg + sharp (native addons): Node runtime only.
export const runtime = 'nodejs';
// Per-request work; never cache the response.
export const dynamic = 'force-dynamic';

/**
 * POST FormData with one or more `image` files. Returns `{ results }` — one
 * UploadResult per provided image, in submission order (fail-soft per file). The
 * wardrobe cache tag is revalidated inside uploadItems when anything succeeds.
 */
export async function POST(req: Request): Promise<Response> {
  const formData = await req.formData();
  const results = await uploadItems(formData);
  return NextResponse.json({ results });
}

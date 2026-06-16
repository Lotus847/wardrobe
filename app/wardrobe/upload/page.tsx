'use client';

// Upload page (Screen 1 add-item flow). Client-side: pick ONE OR MANY photos,
// downsample each to <=1568px long edge via canvas (so full-res phone photos never
// hit storage), then POST the bytes to the /api/catalog route handler. That handler
// runs the local AI vision pipeline server-side (dev has no worker loop) and
// classifies CATEGORY / pattern / style on-device via CLIP — so there is NO manual
// category dropdown anymore. We POST one file at a time, updating a per-file status
// list (queued -> cataloging -> done/failed) as each completes.
//
// We deliberately call the route handler over fetch instead of importing the upload
// SERVER ACTION here: the action's module graph reaches the Node-only vision stack
// (onnxruntime-node / sharp native addons), which cannot be compiled for the browser
// and would break this client page's build.
import * as React from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';

const MAX_EDGE = 1568;

/** Result shape returned per image by the /api/catalog route handler. */
interface UploadResult {
  ok: boolean;
  itemId?: string;
  error?: string;
}

type FileStatus = 'queued' | 'cataloging' | 'done' | 'failed';

interface FileEntry {
  id: string;
  file: File;
  previewUrl: string;
  status: FileStatus;
  itemId?: string;
  error?: string;
}

/**
 * Downsample an image File to a JPEG Blob whose long edge is <= MAX_EDGE.
 * Already-small images keep their dimensions (never upscaled).
 */
async function downsampleToBlob(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const { width, height } = bitmap;
  const longEdge = Math.max(width, height);
  const scale = longEdge > MAX_EDGE ? MAX_EDGE / longEdge : 1;
  const w = Math.round(width * scale);
  const h = Math.round(height * scale);

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/jpeg', 0.9),
  );
  if (!blob) throw new Error('Failed to encode downsampled image');
  return blob;
}

const STATUS_LABEL: Record<FileStatus, string> = {
  queued: 'Queued',
  cataloging: 'Cataloging…',
  done: 'Done',
  failed: 'Failed',
};

const STATUS_CLASS: Record<FileStatus, string> = {
  queued: 'text-muted-foreground',
  cataloging: 'text-primary',
  done: 'text-olive',
  failed: 'text-destructive',
};

export default function UploadPage() {
  const [entries, setEntries] = React.useState<FileEntry[]>([]);
  const [pending, setPending] = React.useState(false);
  const entriesRef = React.useRef<FileEntry[]>([]);
  entriesRef.current = entries;

  // Revoke any object URLs on unmount so previews do not leak.
  React.useEffect(() => {
    return () => {
      for (const e of entriesRef.current) URL.revokeObjectURL(e.previewUrl);
    };
  }, []);

  const onPick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    // Revoke previous previews before replacing the selection.
    for (const prev of entriesRef.current) URL.revokeObjectURL(prev.previewUrl);
    setEntries(
      files.map((file, i) => ({
        id: `${Date.now()}-${i}-${file.name}`,
        file,
        previewUrl: URL.createObjectURL(file),
        status: 'queued' as const,
      })),
    );
  };

  const patch = (id: string, p: Partial<FileEntry>) =>
    setEntries((cur) => cur.map((e) => (e.id === id ? { ...e, ...p } : e)));

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (entries.length === 0) {
      toast.error('Pick at least one photo first.');
      return;
    }
    setPending(true);
    let okCount = 0;
    let failCount = 0;

    // Catalog one file at a time so the per-file status reflects real progress and
    // the CLIP pipeline is not asked to run many inferences concurrently.
    for (const entry of entries) {
      patch(entry.id, { status: 'cataloging' });
      try {
        const blob = await downsampleToBlob(entry.file);
        const fd = new FormData();
        fd.append('image', blob, 'upload.jpg');
        const resp = await fetch('/api/catalog', { method: 'POST', body: fd });
        const json = (await resp.json().catch(() => null)) as
          | { results?: UploadResult[] }
          | null;
        const res = json?.results?.[0];
        if (!resp.ok || !res || !res.ok || !res.itemId) {
          throw new Error(res?.error ?? `Upload failed (${resp.status})`);
        }
        patch(entry.id, { status: 'done', itemId: res.itemId });
        okCount++;
      } catch (err) {
        patch(entry.id, {
          status: 'failed',
          error: err instanceof Error ? err.message : 'Upload failed',
        });
        failCount++;
      }
    }

    setPending(false);
    if (okCount > 0 && failCount === 0) {
      toast.success(okCount === 1 ? 'Cataloged!' : `Cataloged ${okCount} items!`);
    } else if (okCount > 0) {
      toast.success(`Cataloged ${okCount}, ${failCount} failed.`);
    } else {
      toast.error('All uploads failed.');
    }
  };

  const allDone = entries.length > 0 && entries.every((e) => e.status === 'done');

  return (
    <main className="mx-auto max-w-md animate-fade-up space-y-6 p-4 sm:p-6">
      <div className="flex items-center justify-between">
        <h1 className="text-3xl font-bold">Add items</h1>
        <Link
          href="/wardrobe"
          className="text-sm font-medium text-muted-foreground transition-colors hover:text-primary"
        >
          ← Wardrobe
        </Link>
      </div>
      <p className="text-sm text-muted-foreground">
        Photograph one or more garments. On-device AI reads category, color, pattern
        and style locally — fit comes back as a quick confirm chip. (Brand and size
        only from a tag scan — never guessed.)
      </p>

      <form onSubmit={onSubmit} className="space-y-4">
        <div className="space-y-2">
          <label htmlFor="image" className="block text-sm font-medium">
            Photos
          </label>
          <input
            id="image"
            name="image"
            type="file"
            accept="image/*"
            multiple
            capture="environment"
            disabled={pending}
            onChange={onPick}
            className="block w-full text-sm text-muted-foreground file:mr-3 file:cursor-pointer file:rounded-full file:border-0 file:bg-primary file:px-4 file:py-1.5 file:text-sm file:font-medium file:text-primary-foreground hover:file:bg-primary/90"
          />
        </div>

        {entries.length === 0 ? (
          <div className="flex aspect-square w-full items-center justify-center rounded-xl border border-dashed bg-muted text-sm text-muted-foreground">
            No photos selected
          </div>
        ) : (
          <ul className="space-y-2">
            {entries.map((entry) => (
              <li
                key={entry.id}
                className="flex items-center gap-3 rounded-xl border bg-card p-2 shadow-card"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={entry.previewUrl}
                  alt={`Garment ${entry.file.name}`}
                  className="size-14 shrink-0 rounded-lg border object-cover bg-muted"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{entry.file.name}</p>
                  <p className={`text-xs ${STATUS_CLASS[entry.status]}`}>
                    {STATUS_LABEL[entry.status]}
                    {entry.status === 'failed' && entry.error ? ` — ${entry.error}` : ''}
                  </p>
                </div>
                {entry.status === 'done' && entry.itemId ? (
                  <Link
                    href={`/wardrobe/${entry.itemId}`}
                    className="shrink-0 text-xs font-medium text-primary hover:underline"
                  >
                    View
                  </Link>
                ) : null}
              </li>
            ))}
          </ul>
        )}

        {allDone ? (
          <Button asChild className="w-full" variant="olive">
            <Link href="/wardrobe">Go to wardrobe →</Link>
          </Button>
        ) : (
          <Button
            type="submit"
            disabled={pending || entries.length === 0}
            className="w-full"
          >
            {pending
              ? 'Cataloging…'
              : entries.length > 1
                ? `Catalog ${entries.length} items`
                : 'Catalog item'}
          </Button>
        )}
      </form>
    </main>
  );
}

'use client';

// Upload page (Screen 1 add-item flow). Client-side: pick a photo + category,
// downsample to <=1568px long edge via canvas (so full-res phone photos never
// hit storage), then POST the bytes to the uploadItem Server Action. The local
// vision handler runs INLINE inside that action (dev has no worker loop), so
// cataloging is effectively instant — on success we redirect to the item detail
// where the inferred color swatch + confirm chips render.
import * as React from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { toast } from 'sonner';
import { uploadItem } from '@/lib/actions/upload';
import { Button } from '@/components/ui/button';

const MAX_EDGE = 1568;

const CATEGORIES = [
  'tops',
  'bottoms',
  'outerwear',
  'shoes',
  'hats',
  'accessories',
] as const;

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

export default function UploadPage() {
  const router = useRouter();
  const [file, setFile] = React.useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = React.useState<string | null>(null);
  const [category, setCategory] = React.useState<(typeof CATEGORIES)[number]>('tops');
  const [pending, setPending] = React.useState(false);

  React.useEffect(() => {
    if (!file) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) {
      toast.error('Pick a photo first.');
      return;
    }
    setPending(true);
    try {
      const blob = await downsampleToBlob(file);
      const fd = new FormData();
      fd.append('image', blob, 'upload.jpg');
      fd.append('category', category);
      const res = await uploadItem(fd);
      if (!res.ok || !res.itemId) {
        throw new Error(res.error ?? 'Upload failed');
      }
      toast.success('Cataloged!');
      router.push(`/wardrobe/${res.itemId}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Upload failed');
      setPending(false);
    }
  };

  return (
    <main className="mx-auto max-w-md animate-fade-up space-y-6 p-4 sm:p-6">
      <div className="flex items-center justify-between">
        <h1 className="text-3xl font-bold">Add item</h1>
        <Link
          href="/wardrobe"
          className="text-sm font-medium text-muted-foreground transition-colors hover:text-primary"
        >
          ← Wardrobe
        </Link>
      </div>
      <p className="text-sm text-muted-foreground">
        Photograph a garment. We extract its dominant color locally; type, style,
        fit and material come back as quick confirm chips. (Brand and size only
        from a tag scan — never guessed.)
      </p>

      <form onSubmit={onSubmit} className="space-y-4">
        <div className="space-y-2">
          <label htmlFor="image" className="block text-sm font-medium">
            Photo
          </label>
          <input
            id="image"
            name="image"
            type="file"
            accept="image/*"
            capture="environment"
            disabled={pending}
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            className="block w-full text-sm text-muted-foreground file:mr-3 file:cursor-pointer file:rounded-full file:border-0 file:bg-primary file:px-4 file:py-1.5 file:text-sm file:font-medium file:text-primary-foreground hover:file:bg-primary/90"
          />
        </div>

        {previewUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={previewUrl}
            alt="Selected garment preview"
            className="aspect-square w-full rounded-xl border object-cover bg-muted"
          />
        ) : (
          <div className="flex aspect-square w-full items-center justify-center rounded-xl border border-dashed bg-muted text-sm text-muted-foreground">
            No photo selected
          </div>
        )}

        <div className="space-y-2">
          <label htmlFor="category" className="block text-sm font-medium">
            Category
          </label>
          <select
            id="category"
            name="category"
            value={category}
            disabled={pending}
            onChange={(e) =>
              setCategory(e.target.value as (typeof CATEGORIES)[number])
            }
            className="w-full rounded-lg border border-input bg-card px-3 py-2 text-sm capitalize shadow-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {CATEGORIES.map((c) => (
              <option key={c} value={c} className="capitalize">
                {c}
              </option>
            ))}
          </select>
        </div>

        <Button type="submit" disabled={pending || !file} className="w-full">
          {pending ? 'Cataloging…' : 'Catalog item'}
        </Button>
      </form>
    </main>
  );
}

// Local image analysis — the no-Claude vision fallback's extractor. Pure(ish)
// functions over a Buffer using the already-installed `sharp`. NO network: all
// work is local pixel math, so the offline test guard is satisfied. Node runtime
// only (sharp is a native addon; see next.config.ts serverExternalPackages).
//
// The worker's local handler (worker/src/handlers/vision-catalog-local.ts) imports
// `dominantColorHex` from here via a relative `.js` specifier; this module has no
// relative imports of its own (only the `sharp` bare specifier), so it resolves
// cleanly under BOTH the app's bundler resolution and the worker's NodeNext.
import sharp from 'sharp';

/** Strict #RRGGBB validator (lowercase). Mirrors the spec's post-parse color check. */
export const HEX_RE = /^#[0-9a-f]{6}$/;

const clampByte = (n: number): number => Math.max(0, Math.min(255, Math.round(n)));

const toHex2 = (n: number): string => clampByte(n).toString(16).padStart(2, '0');

/** Compose a validated lowercase #RRGGBB from 0..255 channels. Throws on a bad shape. */
export function rgbToHex(r: number, g: number, b: number): string {
  const hex = `#${toHex2(r)}${toHex2(g)}${toHex2(b)}`;
  if (!HEX_RE.test(hex)) {
    throw new Error(`Computed an invalid color hex: ${hex}`);
  }
  return hex;
}

/**
 * Extract the dominant color of an image as a validated lowercase `#RRGGBB`.
 *
 * Strategy: downscale to a tiny 16x16 raw RGBA grid (cheap, smooths noise), then
 * average every sufficiently-opaque pixel. For a solid swatch this returns that
 * color (within rounding); for a multi-tone garment it returns the area-weighted
 * average, which the spec treats as a single inferred dominant value (a confirm
 * chip is never raised for dominant_color — it auto-settles).
 *
 * Fully transparent images (no opaque pixels) fall back to neutral mid-grey so
 * the caller always gets a regex-valid hex rather than NaN.
 */
export async function dominantColorHex(buf: Buffer): Promise<string> {
  const { data, info } = await sharp(buf)
    .resize(16, 16, { fit: 'inside' })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const channels = info.channels; // 4 after ensureAlpha
  let rSum = 0;
  let gSum = 0;
  let bSum = 0;
  let count = 0;
  for (let i = 0; i + channels - 1 < data.length; i += channels) {
    const alpha = channels >= 4 ? data[i + 3]! : 255;
    if (alpha < 16) continue; // skip near-transparent pixels
    rSum += data[i]!;
    gSum += data[i + 1]!;
    bSum += data[i + 2]!;
    count++;
  }

  if (count === 0) return '#808080'; // all-transparent fallback (neutral grey)
  return rgbToHex(rSum / count, gSum / count, bSum / count);
}

/**
 * Safety-net resizer: ensure the long edge is <= maxEdge (default 1568px, the
 * spec's vision long-edge ceiling). Already-small images pass through unchanged
 * (`withoutEnlargement` — never upscale). Output keeps the input's encoding.
 * Pure over the input Buffer.
 */
export async function downscale(buf: Buffer, maxEdge = 1568): Promise<Buffer> {
  return sharp(buf)
    .resize(maxEdge, maxEdge, { fit: 'inside', withoutEnlargement: true })
    .toBuffer();
}

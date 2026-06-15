import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { dominantColorHex, downscale } from './images';

const fixture = (name: string): Buffer =>
  readFileSync(fileURLToPath(new URL(`../test/fixtures/swatches/${name}`, import.meta.url)));

/** Channel-wise distance between two #RRGGBB hex strings (max over R/G/B). */
function hexMaxDelta(a: string, b: string): number {
  const pa = a.replace('#', '');
  const pb = b.replace('#', '');
  let max = 0;
  for (let i = 0; i < 3; i++) {
    const ca = parseInt(pa.slice(i * 2, i * 2 + 2), 16);
    const cb = parseInt(pb.slice(i * 2, i * 2 + 2), 16);
    max = Math.max(max, Math.abs(ca - cb));
  }
  return max;
}

const HEX_RE = /^#[0-9a-f]{6}$/;

describe('dominantColorHex', () => {
  it('reads a solid navy swatch back to within a small delta', async () => {
    const hex = await dominantColorHex(fixture('navy.png'));
    expect(hex).toMatch(HEX_RE);
    expect(hexMaxDelta(hex, '#2E3138')).toBeLessThanOrEqual(6);
  });

  it('reads a solid olive swatch back to within a small delta', async () => {
    const hex = await dominantColorHex(fixture('olive.png'));
    expect(hex).toMatch(HEX_RE);
    expect(hexMaxDelta(hex, '#5A5A3C')).toBeLessThanOrEqual(6);
  });

  it('returns a reasonable dominant for a two-tone (mostly-navy) image', async () => {
    // 3/4 navy + 1/4 olive: the averaged dominant should sit much closer to navy
    // than to olive, and still be a valid #RRGGBB.
    const hex = await dominantColorHex(fixture('two-tone.png'));
    expect(hex).toMatch(HEX_RE);
    expect(hexMaxDelta(hex, '#2E3138')).toBeLessThan(hexMaxDelta(hex, '#5A5A3C'));
  });

  it('always emits a lowercase, regex-valid #RRGGBB string', async () => {
    for (const f of ['navy.png', 'olive.png', 'two-tone.png']) {
      const hex = await dominantColorHex(fixture(f));
      expect(hex).toMatch(HEX_RE);
    }
  });
});

describe('downscale', () => {
  it('shrinks an image whose long edge exceeds maxEdge', async () => {
    const big = await sharp({
      create: { width: 2200, height: 1100, channels: 3, background: { r: 46, g: 49, b: 56 } },
    })
      .png()
      .toBuffer();
    const out = await downscale(big, 1568);
    const meta = await sharp(out).metadata();
    expect(Math.max(meta.width ?? 0, meta.height ?? 0)).toBeLessThanOrEqual(1568);
    expect(meta.width).toBe(1568); // 2200 long edge -> 1568
  });

  it('leaves an already-small image untouched (no upscaling)', async () => {
    const small = await sharp({
      create: { width: 300, height: 200, channels: 3, background: { r: 90, g: 90, b: 60 } },
    })
      .png()
      .toBuffer();
    const out = await downscale(small, 1568);
    const meta = await sharp(out).metadata();
    expect(meta.width).toBe(300);
    expect(meta.height).toBe(200);
  });
});
